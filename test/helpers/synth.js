// Make test audio: a kick on every beat, a hi-hat between, plus noise.
export function makeBeatTrack({ bpm, seconds = 30, sampleRate = 44100, offset = 0.25, seed = 1 }) {
  const n = Math.floor(seconds * sampleRate);
  const left = new Float32Array(n);
  let s = seed;
  const rand = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 - 0.5; };
  const beat = 60 / bpm;
  for (let i = 0; i < n; i++) left[i] = rand() * 0.02;
  for (let t = offset; t < seconds; t += beat) {
    const start = Math.floor(t * sampleRate);
    for (let k = 0; k < sampleRate * 0.12 && start + k < n; k++) {
      const tt = k / sampleRate;
      const f = 50 + 80 * Math.exp(-tt * 40);
      left[start + k] += Math.sin(2 * Math.PI * f * tt) * Math.exp(-tt * 18) * 0.8;
    }
    const hat = Math.floor((t + beat / 2) * sampleRate);
    for (let k = 0; k < sampleRate * 0.03 && hat + k < n; k++) left[hat + k] += rand() * 0.3 * Math.exp(-k / (sampleRate * 0.008));
  }
  return { left, right: left, sampleRate };
}
