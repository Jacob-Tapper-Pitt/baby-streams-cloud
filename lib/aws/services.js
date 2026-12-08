// lib/aws/services.js — the smaller services, each a few calls:
// SQS (jobs), Secrets Manager, Cognito (owners' sign-in), Polly (Learn's
// voice), Translate (the fallback translator), Transcribe (subtitles from
// speech), and CloudWatch metrics as Embedded Metric Format log lines.
// The SDK is loaded on first use, so these load without it (the tests).

function makeSqs({ region, client = null }) {
  let c = client; const sdk = () => require('@aws-sdk/client-sqs');
  const get = () => { if (!c) c = new (sdk().SQSClient)({ region }); return c; };
  return {
    async send(queueUrl, body, { delaySeconds = 0 } = {}) {
      const r = await get().send(new (sdk().SendMessageCommand)({ QueueUrl: queueUrl, MessageBody: JSON.stringify(body), DelaySeconds: delaySeconds || undefined }));
      return r.MessageId;
    },
    async receive(queueUrl, { max = 1, waitSeconds = 20, visibilitySeconds = 300 } = {}) {
      const r = await get().send(new (sdk().ReceiveMessageCommand)({ QueueUrl: queueUrl, MaxNumberOfMessages: max, WaitTimeSeconds: waitSeconds, VisibilityTimeout: visibilitySeconds, AttributeNames: ['ApproximateReceiveCount'] }));
      return (r.Messages || []).map((m) => ({ id: m.MessageId, receipt: m.ReceiptHandle, body: JSON.parse(m.Body), receiveCount: Number((m.Attributes || {}).ApproximateReceiveCount) || 1 }));
    },
    async delete(queueUrl, receipt) { await get().send(new (sdk().DeleteMessageCommand)({ QueueUrl: queueUrl, ReceiptHandle: receipt })); },
    async extend(queueUrl, receipt, seconds) { await get().send(new (sdk().ChangeMessageVisibilityCommand)({ QueueUrl: queueUrl, ReceiptHandle: receipt, VisibilityTimeout: seconds })); },
  };
}

function makeSecrets({ region, client = null, ttlMs = 5 * 60 * 1000 }) {
  let c = client; const cache = new Map(); const sdk = () => require('@aws-sdk/client-secrets-manager');
  const get = () => { if (!c) c = new (sdk().SecretsManagerClient)({ region }); return c; };
  return {
    async get(name) {
      const hit = cache.get(name);
      if (hit && Date.now() - hit.at < ttlMs) return hit.value;
      const r = await get().send(new (sdk().GetSecretValueCommand)({ SecretId: name }));
      cache.set(name, { at: Date.now(), value: r.SecretString });
      return r.SecretString;
    },
  };
}

// Owners' accounts (RFC 0001): the start page's password box goes through
// core to Cognito, so the browser never talks to Cognito itself (the CSP
// stays 'self', and nothing new has to be reachable from China).
function makeCognito({ region, clientId, userPoolId, client = null }) {
  let c = client; const sdk = () => require('@aws-sdk/client-cognito-identity-provider');
  const get = () => { if (!c) c = new (sdk().CognitoIdentityProviderClient)({ region }); return c; };
  const tokens = (r) => {
    const a = r.AuthenticationResult || {};
    return { idToken: a.IdToken, accessToken: a.AccessToken, refreshToken: a.RefreshToken || null, expiresIn: a.ExpiresIn || 3600 };
  };
  const fail = (err) => ({ ok: false, error: err.name || 'error', message: err.message || '' });
  return {
    async signUp(email, password) {
      try { const r = await get().send(new (sdk().SignUpCommand)({ ClientId: clientId, Username: email, Password: password, UserAttributes: [{ Name: 'email', Value: email }] })); return { ok: true, sub: r.UserSub, confirmed: !!r.UserConfirmed }; }
      catch (err) { return fail(err); }
    },
    async confirm(email, code) {
      try { await get().send(new (sdk().ConfirmSignUpCommand)({ ClientId: clientId, Username: email, ConfirmationCode: code })); return { ok: true }; }
      catch (err) { return fail(err); }
    },
    async login(email, password) {
      try { return { ok: true, ...tokens(await get().send(new (sdk().InitiateAuthCommand)({ ClientId: clientId, AuthFlow: 'USER_PASSWORD_AUTH', AuthParameters: { USERNAME: email, PASSWORD: password } }))) }; }
      catch (err) { return fail(err); }
    },
    async refresh(refreshToken) {
      try { return { ok: true, ...tokens(await get().send(new (sdk().InitiateAuthCommand)({ ClientId: clientId, AuthFlow: 'REFRESH_TOKEN_AUTH', AuthParameters: { REFRESH_TOKEN: refreshToken } }))) }; }
      catch (err) { return fail(err); }
    },
    async signOutEverywhere(accessToken) {
      try { await get().send(new (sdk().GlobalSignOutCommand)({ AccessToken: accessToken })); return { ok: true }; }
      catch (err) { return fail(err); }
    },
    userPoolId,
  };
}

function makePolly({ region, client = null }) {
  let c = client; const sdk = () => require('@aws-sdk/client-polly');
  const get = () => { if (!c) c = new (sdk().PollyClient)({ region }); return c; };
  const VOICES = { zh: { VoiceId: 'Zhiyu', LanguageCode: 'cmn-CN' }, en: { VoiceId: 'Joanna', LanguageCode: 'en-US' } };
  return {
    async speak(text, lang) {
      const v = VOICES[lang] || VOICES.en;
      const r = await get().send(new (sdk().SynthesizeSpeechCommand)({ Text: text, Engine: 'neural', OutputFormat: 'mp3', ...v }));
      return Buffer.from(await r.AudioStream.transformToByteArray());
    },
  };
}

function makeTranslate({ region, client = null }) {
  let c = client; const sdk = () => require('@aws-sdk/client-translate');
  const get = () => { if (!c) c = new (sdk().TranslateClient)({ region }); return c; };
  const code = (l) => (/^zh/.test(l) ? 'zh' : l);
  return {
    async translate(text, source, target) {
      const r = await get().send(new (sdk().TranslateTextCommand)({ Text: text, SourceLanguageCode: source ? code(source) : 'auto', TargetLanguageCode: code(target) }));
      return r.TranslatedText;
    },
  };
}

function makeTranscribe({ region, client = null }) {
  let c = client; const sdk = () => require('@aws-sdk/client-transcribe');
  const get = () => { if (!c) c = new (sdk().TranscribeClient)({ region }); return c; };
  const LANG = { en: 'en-US', zh: 'zh-CN' };
  return {
    // Subtitles from an upload's original in S3, as WebVTT next to it.
    async start({ name, bucket, key, language = null, outputBucket, outputKey, subtitles = true }) {
      await get().send(new (sdk().StartTranscriptionJobCommand)({
        TranscriptionJobName: name, Media: { MediaFileUri: `s3://${bucket}/${key}` },
        ...(language && LANG[language] ? { LanguageCode: LANG[language] } : { IdentifyLanguage: true, LanguageOptions: ['en-US', 'zh-CN'] }),
        OutputBucketName: outputBucket, OutputKey: outputKey,
        ...(subtitles ? { Subtitles: { Formats: ['vtt'], OutputStartIndex: 1 } } : {}),
      }));
    },
    async status(name) {
      const r = await get().send(new (sdk().GetTranscriptionJobCommand)({ TranscriptionJobName: name }));
      const j = r.TranscriptionJob || {};
      return { state: String(j.TranscriptionJobStatus || '').toLowerCase(), language: j.LanguageCode || null, subtitles: (j.Subtitles && j.Subtitles.SubtitleFileUris) || [], transcript: (j.Transcript && j.Transcript.TranscriptFileUri) || null, error: j.FailureReason || null };
    },
  };
}

// CloudWatch custom metrics without an API call: one JSON log line in
// Embedded Metric Format; CloudWatch Logs turns it into metrics.
function makeMetrics({ namespace = 'BabyStreams', service = 'core', write = (line) => process.stdout.write(`${line}\n`) } = {}) {
  return {
    emit(metrics, dims = {}) {
      const names = Object.keys(metrics);
      if (!names.length) return;
      const dimensions = { Service: service, ...dims };
      write(JSON.stringify({
        _aws: { Timestamp: Date.now(), CloudWatchMetrics: [{ Namespace: namespace, Dimensions: [Object.keys(dimensions)], Metrics: names.map((n) => ({ Name: n, Unit: /Ms$/.test(n) ? 'Milliseconds' : 'Count' })) }] },
        ...dimensions, ...metrics,
      }));
    },
  };
}

// Step Functions: the worker answers the pipeline's waiting Probe step.
function makeSfn({ region, client = null }) {
  let c = client; const sdk = () => require('@aws-sdk/client-sfn');
  const get = () => { if (!c) c = new (sdk().SFNClient)({ region }); return c; };
  return {
    async succeed(taskToken, output) { await get().send(new (sdk().SendTaskSuccessCommand)({ taskToken, output: JSON.stringify(output) })); },
    async fail(taskToken, error, cause) { await get().send(new (sdk().SendTaskFailureCommand)({ taskToken, error: String(error).slice(0, 256), cause: String(cause || '').slice(0, 32000) })); },
    async heartbeat(taskToken) { await get().send(new (sdk().SendTaskHeartbeatCommand)({ taskToken })); },
  };
}

module.exports = { makeSfn, makeSqs, makeSecrets, makeCognito, makePolly, makeTranslate, makeTranscribe, makeMetrics };
