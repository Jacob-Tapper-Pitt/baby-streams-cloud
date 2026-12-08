// lib/store/catalog-table.js — the owners' uploads, in bs-app (RFC 0001):
//
//   TITLE#<id> / META     { tenantId, title, fileName, folder, state, hls, poster,
//                           sourceKey, runtimeSeconds, sourceHeight, audio, … }
//   TITLE#<id> / UPLOAD   a multipart upload still in progress (lib/uploads.js)
//   TITLE#<id> / SUB#…    its subtitle tracks (lib/subtitles/store.js)
//
// The same interface as MemoryCatalog (lib/catalog.js). Core writes the item
// while the owner uploads; the pipeline's register step (lambda/pipeline)
// writes it when the conversion is done, then asks core to refresh(id).
class TableCatalog {
  constructor({ table, now = Date.now }) {
    this.table = table;
    this.now = now;
    this.version = 0;
    this.online = true;
  }
  _item(it) { const { PK, SK, ...rest } = it; return { id: PK.slice(6), ...rest }; }
  get(id) {
    if (typeof id !== 'string' || !id) return null;
    const it = this.table.get(`TITLE#${id}`, 'META');
    return it ? this._item(it) : null;
  }
  list(tenantId = null) {
    const out = [];
    for (const pk of this.table.partitions('TITLE#')) {
      const it = this.table.get(pk, 'META');
      if (it && (tenantId === null || it.tenantId === tenantId)) out.push(this._item(it));
    }
    return out.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }
  put(item) {
    if (!item || typeof item.id !== 'string') throw new Error('catalog item needs an id');
    const prev = this.get(item.id) || {};
    const next = { state: 'ready', createdAt: this.now(), ...prev, ...item };
    const { id, ...rest } = next;
    this.table.put({ PK: `TITLE#${id}`, SK: 'META', ...rest });
    this.version += 1;
    return next;
  }
  remove(id) {
    const had = !!this.get(id);
    this.table.deletePartition(`TITLE#${id}`);
    if (had) this.version += 1;
    return had;
  }
  // The pipeline wrote it: read it again.
  async refresh(id) { await this.table.reload(`TITLE#${id}`); this.version += 1; return this.get(id); }
}
module.exports = { TableCatalog };
