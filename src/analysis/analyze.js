// Track analysis: three-band waveform data and BPM / first-beat detection.
// Plain JavaScript so it runs in a Web Worker and in the tests.

export const WAVEFORM_BINS_PER_SECOND = 150;

// Mix to mono and resample-free downsample helper.
export function toMono(left, right) {
  const n = left.length;
  const mono = new Float32Array(n);
  if (!right || right === left) { mono.set(left); return mono; }
  for (let i = 0; i < n; i++) mono[i] = (left[i] + right[i]) * 0.5;
  return mono;
}

function onePoleCoeff(cutoffHz, sampleRate) {
  return 1 - Math.exp((-2 * Math.PI * cutoffHz) / sampleRate);
}

// Peak level of the low, mid and high bands for each bin.
// Returns { binsPerSecond, low, mid, high } with values 0..1.
export function computeWaveform(mono, sampleRate, binsPerSecond = WAVEFORM_BINS_PER_SECOND) {
  const binSize = Math.max(1, Math.round(sampleRate / binsPerSecond));
  const bins = Math.ceil(mono.length / binSize);
  const low = new Float32Array(bins);
  const mid = new Float32Array(bins);
  const high = new Float32Array(bins);
  const aLow = onePoleCoeff(220, sampleRate);
  const aHigh = onePoleCoeff(2500, sampleRate);
  let lp1 = 0, lp1b = 0, lp2 = 0;
  for (let b = 0; b < bins; b++) {
    let ml = 0, mm = 0, mh = 0;
    const end = Math.min(mono.length, (b + 1) * binSize);
    for (let i = b * binSize; i < end; i++) {
      const x = mono[i];
      lp1 += aLow * (x - lp1);
      lp1b += aLow * (lp1 - lp1b); // second pole for a steeper low band
      lp2 += aHigh * (x - lp2);
      const l = Math.abs(lp1b);
      const m = Math.abs(lp2 - lp1b);
      const h = Math.abs(x - lp2);
      if (l > ml) ml = l;
      if (m > mm) mm = m;
      if (h > mh) mh = h;
    }
    low[b] = ml; mid[b] = mm; high[b] = mh;
  }
  const norm = (arr) => {
    let max = 1e-9;
    for (const v of arr) if (v > max) max = v;
    return max;
  };
  const peak = Math.max(norm(low), norm(mid), norm(high));
  for (let b = 0; b < bins; b++) { low[b] /= peak; mid[b] /= peak; high[b] /= peak; }
  return { binsPerSecond: sampleRate / binSize, low, mid, high };
}

// Onset strength: how sharply the loudness rises, sampled `fps` times a second.
export function onsetEnvelope(mono, sampleRate, fps = 200) {
  const hop = Math.max(1, Math.round(sampleRate / fps));
  const frames = Math.floor(mono.length / hop);
  const env = new Float32Array(frames);
  const aLow = onePoleCoeff(150, sampleRate);
  let lp = 0, prevLow = 0, prevAll = 0;
  for (let f = 0; f < frames; f++) {
    let eLow = 0, eAll = 0;
    for (let i = f * hop; i < (f + 1) * hop; i++) {
      const x = mono[i];
      lp += aLow * (x - lp);
      eLow += lp * lp;
      eAll += x * x;
    }
    const low = Math.log1p(1000 * eLow / hop);
    const all = Math.log1p(1000 * eAll / hop);
    // Kick drums carry the beat in most dance music, so the low band counts double.
    env[f] = 2 * Math.max(0, low - prevLow) + Math.max(0, all - prevAll);
    prevLow = low; prevAll = all;
  }
  // Remove the slow trend so loud sections don't dominate.
  const out = new Float32Array(frames);
  const w = Math.round(fps * 0.5);
  let sum = 0;
  for (let f = 0; f < frames; f++) {
    sum += env[f];
    if (f >= w) sum -= env[f - w];
    const mean = sum / Math.min(f + 1, w);
    out[f] = Math.max(0, env[f] - mean);
  }
  return { env: out, fps: sampleRate / hop };
}

// Score how well a beat period (in envelope frames) fits, and at which phase.
function combScore(env, period) {
  const bins = Math.max(4, Math.round(period));
  const hist = new Float64Array(bins);
  for (let f = 0; f < env.length; f++) {
    const v = env[f];
    if (v === 0) continue;
    const ph = (f % period) / period * bins;
    hist[Math.floor(ph) % bins] += v;
  }
  // Smooth over 3 bins so tiny timing wobble doesn't split a peak.
  let best = -1, bestBin = 0, total = 0;
  for (let i = 0; i < bins; i++) {
    total += hist[i];
    const s = hist[(i - 1 + bins) % bins] * 0.5 + hist[i] + hist[(i + 1) % bins] * 0.5;
    if (s > best) { best = s; bestBin = i; }
  }
  return { score: total > 0 ? best / total : 0, phase: (bestBin / bins) * period };
}

// Detect tempo. Returns { bpm, firstBeat (seconds), confidence 0..1 } or bpm 0 if unsure.
export function detectBpm(mono, sampleRate, { minBpm = 70, maxBpm = 180 } = {}) {
  const { env, fps } = onsetEnvelope(mono, sampleRate);
  if (env.length < fps * 4) return { bpm: 0, firstBeat: 0, confidence: 0 };

  // 1. Autocorrelation over the plausible tempo range, favouring 100-140 BPM a little.
  const minLag = Math.floor((60 * fps) / maxBpm);
  const maxLag = Math.ceil((60 * fps) / minBpm);
  const n = env.length;
  // Blur the onsets slightly so a beat period that falls between two frames still lines up.
  const sm = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    sm[i] = 0.4 * env[i] + 0.2 * ((env[i - 1] || 0) + (env[i + 1] || 0)) + 0.1 * ((env[i - 2] || 0) + (env[i + 2] || 0));
  }
  let bestLag = 0, bestVal = -Infinity;
  const acf = new Float64Array(maxLag + 2);
  for (let lag = minLag - 1; lag <= maxLag + 1; lag++) {
    let s = 0;
    for (let i = 0; i + lag < n; i++) s += sm[i] * sm[i + lag];
    acf[lag] = s / (n - lag);
  }
  for (let lag = minLag; lag <= maxLag; lag++) {
    const bpm = (60 * fps) / lag;
    const weight = Math.exp(-0.5 * Math.pow(Math.log2(bpm / 122) / 0.9, 2));
    // Strong beats also line up at double the period; count that too.
    const dbl = 2 * lag <= maxLag + 1 ? acf[2 * lag] : 0;
    const v = (acf[lag] + 0.5 * dbl) * weight;
    if (v > bestVal) { bestVal = v; bestLag = lag; }
  }
  if (!bestLag) return { bpm: 0, firstBeat: 0, confidence: 0 };

  // 2. Fine search around that tempo with a comb over the whole track.
  const coarse = (60 * fps) / bestLag;
  let best = { score: -1, bpm: coarse, phase: 0 };
  for (let bpm = coarse * 0.97; bpm <= coarse * 1.03; bpm += 0.01) {
    const r = combScore(env, (60 * fps) / bpm);
    if (r.score > best.score) best = { score: r.score, bpm, phase: r.phase };
  }
  let bpm = best.bpm;
  // Most produced tracks sit on a whole number; snap if it's close.
  const rounded = Math.round(bpm);
  if (Math.abs(bpm - rounded) < 0.08) bpm = rounded;
  else bpm = Math.round(bpm * 100) / 100;

  const period = (60 * fps) / bpm;
  const phase = combScore(env, period).phase;
  const firstBeat = (phase % period) / fps;
  return { bpm, firstBeat, confidence: Math.min(1, best.score * (period / 6)) };
}

export function analyzeTrack(left, right, sampleRate) {
  const mono = toMono(left, right);
  const waveform = computeWaveform(mono, sampleRate);
  const beat = detectBpm(mono, sampleRate);
  return { waveform, ...beat };
}
