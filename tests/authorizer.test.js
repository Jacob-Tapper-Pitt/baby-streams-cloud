// The Lambda authorizer's decisions (lambda/authorizer/decide.js), and that it
// accepts exactly what core accepts (lib/rooms.js) for a room's tokens.
const test = require('node:test');
const assert = require('node:assert/strict');
const { decide, policy } = require('../lambda/authorizer/decide');
const { RoomStore } = require('../lib/rooms');

const quiet = { log() {}, warn() {}, error() {} };

test('authorizer: an owner’s token, a room’s host or guest token; nothing else', async () => {
  const rooms = new RoomStore({ log: quiet });
  const room = rooms.create(null, { tenantId: 'owner-1' });
  const orphan = rooms.create(null);
  const deps = {
    getRoom: async (id) => rooms.get(id) || null,
    verifyIdToken: async (t) => { if (t === 'good-id-token') return { sub: 'owner-1', email: 'o@x' }; throw new Error('bad'); },
  };
  assert.deepEqual(await decide({ headers: { Authorization: 'Bearer good-id-token' } }, deps), { principal: 'owner-1', tenantId: 'owner-1', email: 'o@x', role: 'owner', roomId: '' });
  assert.equal(await decide({ headers: { authorization: 'Bearer forged' } }, deps), null);
  const guest = await decide({ headers: { 'X-Room-Id': room.id, 'X-Role': 'guest', 'X-Token': room.guestToken } }, deps);
  assert.equal(guest.tenantId, 'owner-1'); assert.equal(guest.role, 'guest'); assert.equal(guest.roomId, room.id);
  assert.equal((await decide({ headers: { 'x-room-id': room.id, 'x-role': 'host', 'x-token': room.hostToken } }, deps)).role, 'host');
  for (const h of [
    { 'x-room-id': room.id, 'x-role': 'guest', 'x-token': room.hostToken },     // the other role's token
    { 'x-room-id': room.id, 'x-role': 'owner', 'x-token': room.hostToken },     // not a room role
    { 'x-room-id': 'nope', 'x-role': 'guest', 'x-token': room.guestToken },     // not a room id
    { 'x-room-id': 'ZZZZZZ', 'x-role': 'guest', 'x-token': room.guestToken },   // no such room
    { 'x-room-id': orphan.id, 'x-role': 'guest', 'x-token': orphan.guestToken }, // a room without an owner
    {},
  ]) assert.equal(await decide({ headers: h }, deps), null, JSON.stringify(Object.keys(h)));
  // A replaced invite link stops working here too.
  const old = room.guestToken; rooms.resetGuestToken(room);
  assert.equal(await decide({ headers: { 'x-room-id': room.id, 'x-role': 'guest', 'x-token': old } }, deps), null);
  // Same answers as core's own check.
  for (const [role, token] of [['guest', room.guestToken], ['guest', old], ['host', room.hostToken], ['host', 'x']]) {
    const lambda = !!(await decide({ headers: { 'x-room-id': room.id, 'x-role': role, 'x-token': token } }, deps));
    assert.equal(lambda, rooms.checkToken(room, role, token), `${role} ${token === old ? 'old' : ''}`);
  }
});

test('authorizer: the policy covers the whole API (its answer is per caller), with the identity as context', () => {
  const p = policy({ principal: 'ABC234:guest', tenantId: 't1', email: '', role: 'guest', roomId: 'ABC234' }, 'arn:aws:execute-api:us-east-1:123456789012:abcdef/prod/GET/api/voice/x');
  assert.equal(p.policyDocument.Statement[0].Resource, 'arn:aws:execute-api:us-east-1:123456789012:abcdef/prod/*');
  assert.deepEqual(p.context, { tenantId: 't1', email: '', role: 'guest', roomId: 'ABC234' });
});
