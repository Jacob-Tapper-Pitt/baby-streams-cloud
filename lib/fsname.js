// lib/fsname.js — folder and file names for title ids that stay distinct on a
// case-insensitive drive (the host's data lives on Windows, D-160). YouTube ids
// mix upper and lower case (dQw4w9WgXcQ vs DQW4W9WGXCQ would collide there):
// ids with capitals or underscores are stored as "x-" + hex. Every older id
// is lowercase, so existing folders keep their names.
function diskName(id) {
  const s = String(id);
  return /[A-Z_]/.test(s) ? `x-${Buffer.from(s, 'utf8').toString('hex')}` : s;
}
function fromDisk(name) {
  const m = /^x-((?:[0-9a-f]{2})+)$/.exec(String(name));
  return m ? Buffer.from(m[1], 'hex').toString('utf8') : String(name);
}
module.exports = { diskName, fromDisk };
