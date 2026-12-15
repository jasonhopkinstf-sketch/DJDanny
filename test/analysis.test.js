import { test } from 'node:test';
import assert from 'node:assert/strict';
import { detectBpm, computeWaveform, toMono } from '../src/analysis/analyze.js';
import { makeBeatTrack } from './helpers/synth.js';

for (const [bpm, offset] of [[128, 0.25], [174, 0.1], [92, 0.4], [120.5, 0.05], [140, 0.33]]) {
  test(`detects ${bpm} BPM and the first beat`, () => {
    const { left, right, sampleRate } = makeBeatTrack({ bpm, offset });
    const r = detectBpm(toMono(left, right), sampleRate);
    assert.ok(Math.abs(r.bpm - bpm) < 0.15, `got ${r.bpm}`);
    const beat = 60 / bpm;
    let d = Math.abs(((r.firstBeat - offset) % beat + beat) % beat);
    d = Math.min(d, beat - d);
    assert.ok(d < 0.03, `first beat ${r.firstBeat} vs ${offset} (off by ${d})`);
  });
}

test('silence gives no BPM instead of a guess', () => {
  const r = detectBpm(new Float32Array(44100 * 10), 44100);
  assert.equal(r.bpm === 0 || r.confidence < 0.2, true);
});

test('waveform has about 150 bins a second, scaled 0..1', () => {
  const { left, sampleRate } = makeBeatTrack({ bpm: 128, seconds: 10 });
  const w = computeWaveform(left, sampleRate);
  assert.ok(Math.abs(w.low.length - 1500) < 3);
  const max = Math.max(...w.low, ...w.mid, ...w.high);
  assert.ok(max <= 1 && max > 0.99);
});
