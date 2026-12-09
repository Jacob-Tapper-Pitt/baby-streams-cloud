// lambda/pipeline/index.js — the upload pipeline's small steps (RFC 0001;
// pipeline/state-machine.asl.json): parse the S3 event; register the
// worker's result (or the failure) in bs-app (core notices within 15 s; it
// is told directly too when CORE_INTERNAL_URL is set). One package, one
// handler per step (handler names in Terraform).
//
// Environment: TABLE_APP, and optionally CORE_INTERNAL_URL,
// INTERNAL_SECRET_ARN (Secrets Manager) or INTERNAL_SECRET.
const { failed, parseEvent } = require('./register');

let doc = null; let secret = null;
function getDoc() {
  if (!doc) {
    const { DynamoDBClient } = require('@aws-sdk/client-dynamodb');
    const { DynamoDBDocumentClient } = require('@aws-sdk/lib-dynamodb');
    doc = DynamoDBDocumentClient.from(new DynamoDBClient({}), { marshallOptions: { removeUndefinedValues: true } });
  }
  return doc;
}
async function internalSecret() {
  if (secret !== null) return secret;
  if (process.env.INTERNAL_SECRET_ARN) {
    const { SecretsManagerClient, GetSecretValueCommand } = require('@aws-sdk/client-secrets-manager');
    secret = (await new SecretsManagerClient({}).send(new GetSecretValueCommand({ SecretId: process.env.INTERNAL_SECRET_ARN }))).SecretString;
  } else secret = process.env.INTERNAL_SECRET || '';
  return secret;
}
async function writeTitle(id, fields) {
  const { UpdateCommand } = require('@aws-sdk/lib-dynamodb');
  const names = {}; const values = {}; const sets = [];
  Object.entries(fields).forEach(([k, v], i) => { names[`#f${i}`] = k; values[`:v${i}`] = v; sets.push(`#f${i} = :v${i}`); });
  await getDoc().send(new UpdateCommand({ TableName: process.env.TABLE_APP, Key: { PK: `TITLE#${id}`, SK: 'META' }, UpdateExpression: `SET ${sets.join(', ')}`, ConditionExpression: 'attribute_exists(PK)', ExpressionAttributeNames: names, ExpressionAttributeValues: values }));
}
async function tellCore(id) {
  const url = process.env.CORE_INTERNAL_URL;
  if (!url) return;
  try {
    const r = await fetch(`${url.replace(/\/+$/, '')}/internal/titles/${encodeURIComponent(id)}/changed`, { method: 'POST', headers: { 'X-BS-Internal': await internalSecret() }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) console.warn(`core answered ${r.status} for ${id}`);
  } catch (err) { console.warn(`could not tell core about ${id}: ${err.message}`); } // the title is saved either way; core reads it at its next start
}

exports.parse = async (event) => { const u = parseEvent(event); return u ? { ok: true, upload: u } : { ok: false }; };
// The worker computed the fields (lib/media/convert.js → register.js's registered()).
exports.register = async (input) => { const f = input.fields || {}; await writeTitle(input.upload.id, { ...f, state: 'ready', readyAt: Date.now() }); await tellCore(input.upload.id); return { ok: true }; };
exports.fail = async (input) => { if (input && input.upload) { await writeTitle(input.upload.id, failed({ error: input.error })).catch((err) => console.warn(err.message)); await tellCore(input.upload.id); } return { ok: false }; };
