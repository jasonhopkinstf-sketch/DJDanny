import { analyzeTrack } from './analyze.js';

self.onmessage = (e) => {
  const { id, left, right, sampleRate } = e.data;
  try {
    const r = analyzeTrack(left, right, sampleRate);
    const w = r.waveform;
    self.postMessage({ id, ok: true, result: r }, [w.low.buffer, w.mid.buffer, w.high.buffer]);
  } catch (err) {
    self.postMessage({ id, ok: false, error: String(err) });
  }
};
