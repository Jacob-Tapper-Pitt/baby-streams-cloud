// Stand-in for throughput (D-135): a rolling rate over the last `seconds`;
// only used by JASSUB's optional debug overlay (off here).
export default function throughput(seconds = 5) {
  const samples = [];
  return (delta) => {
    const now = performance.now();
    if (typeof delta === 'number') samples.push([now, delta]);
    while (samples.length && now - samples[0][0] > seconds * 1000) samples.shift();
    return samples.reduce((n, s) => n + s[1], 0) / seconds;
  };
}
