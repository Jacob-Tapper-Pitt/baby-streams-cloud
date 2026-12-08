// lib/aws/local-stubs.js — the services the local stack has no stand-in
// container for (LOCAL_STUBS=1 in docker-compose.yml; never in AWS):
//   Cognito     owners kept in memory; the sign-up code is printed in core's log
//   Translate   the text back as it was (our own model translates locally)
//   Polly       not available (Learn uses the device's voice)
//   Transcribe  not available (the job fails, saying so)
//   Step Functions  nothing to answer (the pipeline doesn't run locally)
// ID tokens are dev-signed (lib/jwt-dev.js; AUTH_DEV_SECRET), as lib/identity.js expects.
const crypto = require('crypto');
const { signDev } = require('../jwt-dev');

function localCognito({ devSecret, log = console }) {
  const users = new Map(); const sessions = new Map();
  const issue = (u) => {
    const accessToken = `acc.${crypto.randomBytes(12).toString('hex')}`; const refreshToken = `ref.${crypto.randomBytes(12).toString('hex')}`;
    sessions.set(accessToken, u.email); sessions.set(refreshToken, u.email);
    return { ok: true, idToken: signDev({ sub: u.sub, email: u.email }, devSecret), accessToken, refreshToken, expiresIn: 3600 };
  };
  return {
    async signUp(email, password) {
      if (users.has(email)) return { ok: false, error: 'UsernameExistsException' };
      if (String(password).length < 8 || !/\d/.test(password) || !/[a-z]/i.test(password)) return { ok: false, error: 'InvalidPasswordException' };
      const code = String(crypto.randomInt(100000, 1000000));
      users.set(email, { email, password, sub: crypto.randomUUID(), confirmed: false, code });
      log.log(`[local cognito] The confirmation code for ${email} is ${code}`);
      return { ok: true, confirmed: false };
    },
    async confirm(email, code) { const u = users.get(email); if (!u) return { ok: false, error: 'UserNotFoundException' }; if (u.code !== code) return { ok: false, error: 'CodeMismatchException' }; u.confirmed = true; return { ok: true }; },
    async login(email, password) { const u = users.get(email); if (!u || u.password !== password) return { ok: false, error: 'NotAuthorizedException' }; if (!u.confirmed) return { ok: false, error: 'UserNotConfirmedException' }; return issue(u); },
    async refresh(t) { const e = sessions.get(t); if (!e) return { ok: false, error: 'NotAuthorizedException' }; return { ...issue(users.get(e)), refreshToken: null }; },
    async signOutEverywhere(t) { const e = sessions.get(t); if (!e) return { ok: false, error: 'NotAuthorizedException' }; for (const [k, v] of sessions) if (v === e) sessions.delete(k); return { ok: true }; },
    userPoolId: 'local',
  };
}

const unavailable = (what) => async () => { throw Object.assign(new Error(`${what} isn’t available on the local stack`), { name: 'LocalStub' }); };

function applyLocalStubs(aws, { devSecret, log = console } = {}) {
  return {
    ...aws,
    cognito: localCognito({ devSecret, log }),
    translate: { async translate(text) { return text; } },
    polly: { speak: unavailable('Polly') },
    transcribe: { start: unavailable('Amazon Transcribe'), status: unavailable('Amazon Transcribe') },
    sfn: { async succeed() {}, async fail() {}, async heartbeat() {} },
  };
}

module.exports = { applyLocalStubs, localCognito };
