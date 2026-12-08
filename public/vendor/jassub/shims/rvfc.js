// Stand-in for rvfc-polyfill (D-135): every current browser has
// requestVideoFrameCallback; for one that doesn't, a frame-paced version.
if (typeof HTMLVideoElement !== 'undefined' && !('requestVideoFrameCallback' in HTMLVideoElement.prototype)) {
  let n = 0;
  HTMLVideoElement.prototype.requestVideoFrameCallback = function (cb) {
    const v = this;
    return requestAnimationFrame((now) => cb(now, { mediaTime: v.currentTime, expectedDisplayTime: now, presentationTime: now, width: v.videoWidth, height: v.videoHeight, presentedFrames: ++n }));
  };
  HTMLVideoElement.prototype.cancelVideoFrameCallback = function (id) { cancelAnimationFrame(id); };
}
