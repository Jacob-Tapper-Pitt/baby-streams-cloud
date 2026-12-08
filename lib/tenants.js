// lib/tenants.js — owners' spaces (RFC 0001). A tenant is one owner, its id
// the owner's Cognito `sub`; it has a profile and one permanent room (the
// room its guest bookmarks), made on its first sign-in.
//
//   TENANT#<id> / PROFILE   { email, createdAt, roomId }
const { AppTable } = require('./store/app-table');

class Tenants {
  constructor({ table = null, rooms, now = Date.now, log = console }) {
    this.table = table || new AppTable();
    this.rooms = rooms;
    this.now = now;
    this.log = log;
  }

  get(tenantId) {
    const it = this.table.get(`TENANT#${tenantId}`, 'PROFILE');
    return it ? { tenantId, email: it.email || '', createdAt: it.createdAt, roomId: it.roomId } : null;
  }

  // The profile, made (with the permanent room) the first time an owner is seen.
  ensure(tenantId, email = '') {
    const have = this.get(tenantId);
    const room = this.rooms.ensurePermanent(tenantId);
    if (have && have.roomId === room.id && (!email || have.email === email)) return have;
    const profile = { email: email || (have && have.email) || '', createdAt: (have && have.createdAt) || this.now(), roomId: room.id };
    this.table.put({ PK: `TENANT#${tenantId}`, SK: 'PROFILE', ...profile });
    if (!have) this.log.log(`[tenants] A new owner: room ${room.id}`);
    return { tenantId, ...profile };
  }

  permanentRoom(tenantId) { return this.rooms.ensurePermanent(tenantId); }
}

module.exports = { Tenants };
