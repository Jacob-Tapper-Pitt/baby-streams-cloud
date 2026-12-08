// A stand-in for hls.js in the end-to-end harness (E2E_HLS_STUB=1). The
// sandbox's Chromium can't decode H.264, so this records the stream address
// the player asked for, fetches it (so the server's Jellyfin session really
// starts), and plays the harness's MP4 at the requested start position.
(function () {
  function Hls(cfg) { this.cfg = cfg || {}; this.h = {}; window.__hlsLoads = window.__hlsLoads || []; }
  Hls.isSupported = function () { return true; };
  Hls.Events = { LEVEL_LOADED: 'hlsLevelLoaded', ERROR: 'hlsError', FRAG_LOADED: 'hlsFragLoaded', FRAG_CHANGED: 'hlsFragChanged', MANIFEST_PARSED: 'hlsManifestParsed', FRAG_BUFFERED: 'hlsFragBuffered', AUDIO_TRACK_SWITCHED: 'hlsAudioTrackSwitched', AUDIO_TRACKS_UPDATED: 'hlsAudioTracksUpdated' };
  Hls.ErrorTypes = { NETWORK_ERROR: 'networkError', MEDIA_ERROR: 'mediaError' };
  Hls.prototype.on = function (ev, fn) { (this.h[ev] = this.h[ev] || []).push(fn); };
  Hls.prototype.once = Hls.prototype.on;
  Hls.prototype.off = function () {};
  Hls.prototype.loadSource = function (u) { this.url = u; window.__hlsLoads.push(u); fetch(u).catch(function () {}); };
  Hls.prototype.attachMedia = function (v) {
    var sp = this.cfg.startPosition;
    v.src = '/upstream/movie.mp4' + (sp > 0 ? '#t=' + sp.toFixed(2) : '');
    v.load();
  };
  Hls.prototype.destroy = function () {};
  Hls.prototype.startLoad = function () {};
  Hls.prototype.recoverMediaError = function () {};
  window.Hls = Hls;
}());
