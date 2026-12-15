import { test } from 'node:test';
import assert from 'node:assert/strict';
import { faderToTempo, tempoToFader, SoftTakeover } from '../src/core/tempo.js';

test('fader to tempo, bottom is fastest', () => {
  assert.ok(Math.abs(faderToTempo(0.5, 10) - 1) < 1e-9);
  assert.ok(Math.abs(faderToTempo(0, 10) - 1.1) < 1e-9);
  assert.ok(Math.abs(faderToTempo(1, 10) - 0.9) < 1e-9);
  assert.ok(Math.abs(faderToTempo(0, 10, true) - 0.9) < 1e-9);
});

test('tempo to fader round-trips', () => {
  for (const range of [6, 10, 16, 100]) {
    for (const v of [0, 0.25, 0.5, 0.9]) {
      assert.ok(Math.abs(tempoToFader(faderToTempo(v, range), range) - v) < 1e-9);
    }
  }
});

test('soft takeover ignores the fader until it reaches the new spot', () => {
  const t = new SoftTakeover();
  t.release(0.7);
  assert.equal(t.accept(0.2), false);
  assert.equal(t.accept(0.4), false);
  assert.equal(t.accept(0.75), true); // crossed the target
  assert.equal(t.accept(0.1), true);
});
