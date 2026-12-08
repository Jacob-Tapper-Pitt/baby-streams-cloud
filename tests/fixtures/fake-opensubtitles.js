// A stand-in for api.opensubtitles.com (REST v1), as documented: API key
// header, sorted lower-case query, hash and name search, login, download
// links. Results: for the hash HASH_MATCH, an exact Chinese match; for a
// query, one English and one machine-translated Chinese result.
const http = require('http');

function createFakeOpenSubtitles({ apiKey = 'test-key', exactHash = null } = {}) {
  const state = { calls: [], downloads: 0 };
  const srt = (lang) => (lang === 'zh'
    ? '1\n00:00:00,500 --> 00:00:02,500\n你好，第一句\n\n2\n00:00:03,000 --> 00:00:05,000\n第二句字幕\n'
    : '1\n00:00:00,500 --> 00:00:02,500\nHello, first line\n\n2\n00:00:03,000 --> 00:00:05,000\nSecond subtitle line\n');
  const server = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x');
    const send = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    let body = '';
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      state.calls.push({ method: req.method, path: u.pathname, query: Object.fromEntries(u.searchParams), headers: req.headers, body });
      if (u.pathname.startsWith('/dl/')) { res.writeHead(200, { 'Content-Type': 'text/plain' }); return res.end(srt(u.pathname.includes('zh') ? 'zh' : 'en')); }
      if (req.headers['api-key'] !== apiKey) return send(401, { message: 'Invalid API key' });
      if (u.pathname === '/api/v1/login') return send(200, { token: 'tok123', user: { allowed_downloads: 20 } });
      if (u.pathname === '/api/v1/subtitles') {
        const langs = (u.searchParams.get('languages') || '').split(',');
        const data = [];
        if (u.searchParams.get('moviehash') && u.searchParams.get('moviehash') === exactHash && langs.includes('zh-cn')) {
          data.push({ id: '1', attributes: { language: 'zh-cn', download_count: 900, moviehash_match: true, release: 'Exact.Release.1080p', files: [{ file_id: 501, file_name: 'exact.zh.srt' }], feature_details: { title: 'Test' } } });
        }
        if (u.searchParams.get('query')) {
          if (langs.includes('en')) data.push({ id: '2', attributes: { language: 'en', download_count: 5000, release: 'Some.Release.WEB', files: [{ file_id: 601, file_name: 'en.srt' }], feature_details: { title: u.searchParams.get('query') } } });
          if (langs.includes('zh-cn')) data.push({ id: '3', attributes: { language: 'zh-cn', download_count: 10, machine_translated: true, release: 'MT.Release', files: [{ file_id: 701, file_name: 'mt.zh.srt' }], feature_details: { title: u.searchParams.get('query') } } });
        }
        return send(200, { total_count: data.length, data });
      }
      if (u.pathname === '/api/v1/download' && req.method === 'POST') {
        const id = JSON.parse(body || '{}').file_id;
        state.downloads++;
        const lang = id === 501 || id === 701 ? 'zh' : 'en';
        return send(200, { link: `http://127.0.0.1:${server.address().port}/dl/${id}-${lang}.srt`, file_name: `${id}.srt`, remaining: 19 });
      }
      send(404, { message: 'not found' });
    });
  });
  return { server, state };
}
module.exports = { createFakeOpenSubtitles };
