import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Flx4Mapping, ddjFlx4, BEAT_LOOP_SIZES } from '../src/controllers/ddj-flx4.js';

function rig() {
  const runs = [];
  const sent = [];
  const m = new Flx4Mapping({ run: (name, args) => runs.push([name, args]), send: (b) => sent.push(b) });
  return { m, runs, sent };
}

test('recognises the controller by port name', () => {
  assert.ok(ddjFlx4.matches('DDJ-FLX4'));
  assert.ok(ddjFlx4.matches('2- DDJ-FLX4 MIDI 1'));
  assert.ok(!ddjFlx4.matches('Launchpad'));
});

test('play and cue buttons on both decks', () => {
  const { m, runs } = rig();
  m.onMessage([0x90, 0x0b, 0x7f]);
  m.onMessage([0x91, 0x0c, 0x7f]);
  m.onMessage([0x91, 0x0c, 0x00]);
  m.onMessage([0x81, 0x0c, 0x40]); // note-off form
  assert.deepEqual(runs, [
    ['deck.playPause', { deck: 1 }],
    ['deck.cueDown', { deck: 2 }],
    ['deck.cueUp', { deck: 2 }],
    ['deck.cueUp', { deck: 2 }],
  ]);
});

test('14-bit faders combine coarse and fine parts', () => {
  const { m, runs } = rig();
  m.onMessage([0xb0, 0x13, 0x7f]);
  assert.equal(runs.length, 0);
  m.onMessage([0xb0, 0x33, 0x7f]);
  assert.equal(runs[0][0], 'mixer.volume');
  assert.equal(runs[0][1].ch, 1);
  assert.equal(runs[0][1].value, 1);
  m.onMessage([0xb6, 0x1f, 0x40]);
  m.onMessage([0xb6, 0x3f, 0x00]);
  assert.equal(runs[1][0], 'mixer.crossfader');
  assert.ok(Math.abs(runs[1][1].value - 0.5) < 0.001);
});

test('jog wheels are centred on 64', () => {
  const { m, runs } = rig();
  m.onMessage([0xb0, 0x22, 0x41]);
  m.onMessage([0xb1, 0x21, 0x3e]);
  assert.deepEqual(runs, [
    ['deck.jogScratch', { deck: 1, ticks: 1 }],
    ['deck.jogBend', { deck: 2, ticks: -2 }],
  ]);
});

test('browse knob is relative and load buttons pick the deck', () => {
  const { m, runs } = rig();
  m.onMessage([0xb6, 0x40, 0x01]);
  m.onMessage([0xb6, 0x40, 0x7f]);
  m.onMessage([0x96, 0x47, 0x7f]);
  assert.deepEqual(runs, [
    ['library.move', { delta: 1 }],
    ['library.move', { delta: -1 }],
    ['library.loadSelected', { deck: 2 }],
  ]);
});

test('pads: hot cues, shift clears, beat loops and beat jumps', () => {
  const { m, runs } = rig();
  m.onMessage([0x97, 0x02, 0x7f]);
  m.onMessage([0x98, 0x02, 0x7f]);
  m.onMessage([0x99, 0x64, 0x7f]);
  m.onMessage([0x97, 0x21, 0x7f]);
  m.onMessage([0x97, 0x02, 0x00]); // release does nothing
  assert.deepEqual(runs, [
    ['deck.hotCue', { deck: 1, n: 2 }],
    ['deck.clearHotCue', { deck: 1, n: 2 }],
    ['deck.beatLoop', { deck: 2, beats: BEAT_LOOP_SIZES[4] }],
    ['deck.beatJump', { deck: 1, beats: 1 }],
  ]);
});

test('lights are only sent when they change', () => {
  const { m, sent } = rig();
  const deck = { loaded: true, playing: true, previewing: false, synced: false, hotCues: [0, null], loop: { active: false } };
  const state = { decks: [deck, { ...deck, playing: false }], cue: [true, false], vu: [0.5, 0] };
  m.updateLights(state);
  const first = sent.length;
  assert.ok(first > 0);
  assert.ok(sent.some((b) => b[0] === 0x90 && b[1] === 0x0b && b[2] === 0x7f));
  m.updateLights(state);
  assert.equal(sent.length, first);
});
