import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DeckCore } from '../src/engine/deck-core.js';

const SR = 1000;
function deck(seconds = 60, bpm = 120) {
  const d = new DeckCore(SR);
  const buf = new Float32Array(SR * seconds).fill(0.1);
  d.load(buf, buf, { bpm });
  return d;
}

test('cue sets a point while stopped, then returns to it while playing', () => {
  const d = deck();
  d.seek(5000);
  d.cueDown(); // stopped away from cue: set cue
  assert.equal(d.cuePoint, 5000);
  d.play();
  d.nudge(2000);
  d.cueDown(); // playing: stop and go back
  assert.equal(d.playing, false);
  assert.equal(d.position, 5000);
});

test('holding cue previews and letting go returns', () => {
  const d = deck();
  d.cueDown();
  assert.equal(d.playing, true);
  d.nudge(300);
  d.cueUp();
  assert.equal(d.playing, false);
  assert.equal(d.position, 0);
});

test('hot cues set then jump', () => {
  const d = deck();
  d.seek(1234);
  d.hotCue(0);
  d.seek(9000);
  d.hotCue(0);
  assert.equal(d.position, 1234);
  d.clearHotCue(0);
  assert.equal(d.hotCues[0], null);
});

test('beat loop snaps to the beat and toggles off', () => {
  const d = deck(60, 120); // a beat is 500 frames
  d.seek(1700);
  d.beatLoop(4);
  assert.equal(d.loop.start, 1500);
  assert.equal(d.loop.end, 3500);
  assert.equal(d.loop.active, true);
  d.beatLoop(4);
  assert.equal(d.loop.active, false);
});

test('manual loop in, out and reloop', () => {
  const d = deck();
  d.seek(1000); d.loopIn();
  d.seek(3000); d.loopOut();
  assert.deepEqual([d.loop.start, d.loop.end, d.loop.active], [1000, 3000, true]);
  d.reloopExit();
  assert.equal(d.loop.active, false);
  d.reloopExit();
  assert.equal(d.loop.active, true);
  assert.equal(d.position, 1000);
});

test('playing renders audio and moves the playhead at tempo', () => {
  const d = deck();
  d.setTempo(1.5);
  d.play();
  const L = new Float32Array(100), R = new Float32Array(100);
  d.render(L, R, 100);
  assert.ok(Math.abs(d.position - 150) < 2);
  assert.ok(L.some((x) => x !== 0));
});

test('jog touch holds the record while scratching', () => {
  const d = deck();
  d.play();
  d.jogTouch(true);
  d.jogScratch(-40);
  const L = new Float32Array(200), R = new Float32Array(200);
  d.render(L, R, 200);
  assert.ok(d.currentRate() < 1);
  d.jogTouch(false);
  assert.equal(d.scratching, false);
});

test('beat jump moves by whole beats', () => {
  const d = deck(60, 120);
  d.seek(2000);
  d.beatJump(-2);
  assert.equal(d.position, 1000);
});
