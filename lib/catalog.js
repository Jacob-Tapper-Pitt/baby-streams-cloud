// lib/catalog.js — an owner's uploaded titles (the cloud library, RFC 0001).
//
// A catalog item is one uploaded video after the upload pipeline (S3 →
// Step Functions → MediaConvert) has registered it. The interface:
//
//   get(id)              → item or null
//   list(tenantId)       → that owner's items, newest first (null: all)
//   version              → a number that changes whenever any item changes
//                          (the library rebuilds its series from it)
//   online               → always true (the library is never "starting")
//
// An item:
//   { id, tenantId, title, fileName, folder,       fileName/folder: the
//     state: 'processing' | 'ready' | 'failed',   uploaded name (episodes
//     hls,          the master playlist's path    are found from it)
//     poster,       a poster image's path or null
//     sourceKey,    the original upload's S3 key (Transcribe reads it)
//     runtimeSeconds, sourceHeight, year, overview, genres,
//     audio: [{ index, lang, label }], imageSubs: [...] }
//
// MemoryCatalog keeps items in memory: the tests use it, and the
// DynamoDB-backed catalog (lib/store) extends it with persistence.

class MemoryCatalog {
  constructor(items = []) {
    this.items = new Map();
    this.version = 0;
    this.online = true;
    for (const it of items) this.put(it);
  }

  get(id) { return this.items.get(String(id)) || null; }

  list(tenantId = null) {
    return [...this.items.values()]
      .filter((it) => tenantId === null || it.tenantId === tenantId)
      .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  }

  put(item) {
    if (!item || typeof item.id !== 'string') throw new Error('catalog item needs an id');
    const prev = this.items.get(item.id) || {};
    const next = { state: 'ready', createdAt: Date.now(), ...prev, ...item };
    this.items.set(item.id, next);
    this.version += 1;
    return next;
  }

  remove(id) {
    const had = this.items.delete(String(id));
    if (had) this.version += 1;
    return had;
  }
}

module.exports = { MemoryCatalog };
