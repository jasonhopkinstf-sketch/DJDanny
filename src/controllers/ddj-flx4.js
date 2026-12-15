// Pioneer DDJ-FLX4 mapping.
// Turns the controller's MIDI messages into app commands, and app state into
// button lights. The message numbers come from public documentation of the
// controller's MIDI layout; the code is written for this app.
//
// Deck 1 uses MIDI channel 1 (status 0x90 / 0xB0), deck 2 uses channel 2
// (0x91 / 0xB1). The performance pads use 0x97 (deck 1), 0x98 (deck 1 with
// SHIFT), 0x99 (deck 2) and 0x9A (deck 2 with SHIFT). Mixer and browser
// controls are on 0xB6 / 0x96. Knobs and faders send 14-bit values: the
// coarse part on CC n and the fine part on CC n + 0x20.

const NOTE = 0x90;
const CC = 0xb0;

// Pad note numbers by pad mode (the controller switches modes itself).
const PAD_HOT_CUE = 0x00;
const PAD_BEAT_JUMP = 0x20;
const PAD_SAMPLER = 0x30;
const PAD_BEAT_LOOP = 0x60;
export const BEAT_JUMP_SIZES = [-1, 1, -2, 2, -4, 4, -8, 8];
export const BEAT_LOOP_SIZES = [1 / 4, 1 / 2, 1, 2, 4, 8, 16, 32];

// Deck buttons (note numbers on 0x90 / 0x91).
const DECK_NOTES = {
  0x0b: (d, on) => on && ['deck.playPause', { deck: d }],
  0x0c: (d, on) => [on ? 'deck.cueDown' : 'deck.cueUp', { deck: d }],
  0x48: (d, on) => on && ['deck.toStart', { deck: d }], // SHIFT + CUE
  0x10: (d, on) => on && ['deck.loopIn', { deck: d }],
  0x11: (d, on) => on && ['deck.loopOut', { deck: d }],
  0x4d: (d, on) => on && ['deck.reloopExit', { deck: d }],
  0x50: (d, on) => on && ['deck.reloopExit', { deck: d }], // SHIFT + RELOOP/EXIT
  0x51: (d, on) => on && ['deck.resizeLoop', { deck: d, factor: 0.5 }], // CUE/LOOP CALL left
  0x53: (d, on) => on && ['deck.resizeLoop', { deck: d, factor: 2 }], // CUE/LOOP CALL right
  0x3e: (d, on) => on && ['deck.beatJump', { deck: d, beats: -16 }], // SHIFT + CALL left
  0x3d: (d, on) => on && ['deck.beatJump', { deck: d, beats: 16 }], // SHIFT + CALL right
  0x58: (d, on) => on && ['deck.sync', { deck: d }],
  0x60: (d, on) => on && ['deck.cycleTempoRange', { deck: d }], // SHIFT + BEAT SYNC
  0x54: (d, on) => on && ['mixer.toggleCue', { ch: d }], // headphone CUE
  0x36: (d, on) => ['deck.jogTouch', { deck: d, touched: on }],
  0x67: (d) => ['deck.jogTouch', { deck: d, touched: false }], // SHIFT + touch: search, not scratch
};

// Deck knobs and faders (CC numbers on 0xB0 / 0xB1, coarse part).
const DECK_14BIT = {
  0x00: (d, v) => ['deck.setTempoFader', { deck: d, value: v, hardware: true }],
  0x04: (d, v) => ['mixer.trim', { ch: d, value: v }],
  0x07: (d, v) => ['mixer.eq', { ch: d, band: 'high', value: v }],
  0x0b: (d, v) => ['mixer.eq', { ch: d, band: 'mid', value: v }],
  0x0f: (d, v) => ['mixer.eq', { ch: d, band: 'low', value: v }],
  0x13: (d, v) => ['mixer.volume', { ch: d, value: v }],
};

// Jog wheel (relative, 64 = still).
const JOG = {
  0x21: 'deck.jogBend', // side of the wheel
  0x22: 'deck.jogScratch', // top of the wheel, vinyl mode on
  0x23: 'deck.jogBend', // top of the wheel, vinyl mode off
  0x29: 'deck.jogSearch', // SHIFT + top of the wheel
};

// Mixer section (CC numbers on 0xB6, coarse part).
const MIXER_14BIT = {
  0x17: (v) => ['mixer.filter', { ch: 1, value: v }],
  0x18: (v) => ['mixer.filter', { ch: 2, value: v }],
  0x1f: (v) => ['mixer.crossfader', { value: v }],
  0x0c: (v) => ['mixer.headMix', { value: v }],
};

const BROWSER_NOTES = {
  0x46: () => ['library.loadSelected', { deck: 1 }],
  0x47: () => ['library.loadSelected', { deck: 2 }],
  0x41: () => ['library.toggleFocus', {}],
  0x42: () => ['library.toggleFocus', {}],
};

// Browse knob: 1 = one step clockwise, 127 = one step back.
const relative = (v) => (v < 64 ? v : v - 128);
// Jog wheels: 64 = still, above 64 forwards, below 64 backwards.
const jogTicks = (v) => v - 64;

export const KEEP_ALIVE_SYSEX = [0xf0, 0x00, 0x40, 0x05, 0x00, 0x00, 0x04, 0x05, 0x00, 0x50, 0x02, 0xf7];

export const ddjFlx4 = {
  id: 'pioneer-ddj-flx4',
  name: 'Pioneer DDJ-FLX4',
  matches: (portName) => /DDJ-?FLX4/i.test(portName || ''),
  // The controller expects a short message from the computer every so often;
  // the same message also asks it to report where every knob and fader sits.
  keepAlive: { intervalMs: 250, sysex: KEEP_ALIVE_SYSEX },
  create: (io) => new Flx4Mapping(io),
};

export class Flx4Mapping {
  // io: { run(command, args), send(bytes) }
  constructor(io) {
    this.io = io;
    this.coarse = new Map(); // `${status}:${cc}` -> coarse value
    this.leds = new Map(); // `${status}:${note}` -> last value sent
  }

  onMessage(data) {
    let [status, d1, d2 = 0] = data;
    if (status === undefined) return;
    // Note-off is a note with no velocity.
    if ((status & 0xf0) === 0x80) { status = NOTE | (status & 0x0f); d2 = 0; }
    const type = status & 0xf0;
    const ch = status & 0x0f;
    const hit = this.route(type, ch, status, d1, d2);
    if (hit) this.io.run(hit[0], hit[1]);
  }

  route(type, ch, status, d1, d2) {
    const on = d2 > 0;
    if (type === NOTE && (ch === 0 || ch === 1)) {
      const fn = DECK_NOTES[d1];
      return fn ? fn(ch + 1, on) || null : null;
    }
    if (type === NOTE && ch >= 7 && ch <= 10) {
      if (!on) return null;
      const deck = ch <= 8 ? 1 : 2;
      const shifted = ch === 8 || ch === 10;
      return this.pad(deck, shifted, d1);
    }
    if (type === NOTE && ch === 6) {
      const fn = BROWSER_NOTES[d1];
      return on && fn ? fn() : null;
    }
    if (type === CC && (ch === 0 || ch === 1)) {
      const deck = ch + 1;
      if (JOG[d1]) return [JOG[d1], { deck, ticks: jogTicks(d2) }];
      const fourteen = this.fourteenBit(status, d1, d2);
      if (fourteen && DECK_14BIT[fourteen.cc]) return DECK_14BIT[fourteen.cc](deck, fourteen.value);
      return null;
    }
    if (type === CC && ch === 6) {
      if (d1 === 0x40) return ['library.move', { delta: relative(d2) }];
      if (d1 === 0x64) return ['waveform.zoom', { delta: relative(d2) }];
      const fourteen = this.fourteenBit(status, d1, d2);
      if (fourteen && MIXER_14BIT[fourteen.cc]) return MIXER_14BIT[fourteen.cc](fourteen.value);
    }
    return null;
  }

  // Keeps the coarse part and returns the full value (0..1) when the fine part arrives.
  fourteenBit(status, cc, value) {
    if (cc < 0x20) { this.coarse.set(`${status}:${cc}`, value); return null; }
    if (cc < 0x40) {
      const base = cc - 0x20;
      const msb = this.coarse.get(`${status}:${base}`);
      if (msb === undefined) return null;
      return { cc: base, value: ((msb << 7) | value) / 16383 };
    }
    return null;
  }

  pad(deck, shifted, note) {
    if (note >= PAD_HOT_CUE && note < PAD_HOT_CUE + 8) {
      const n = note - PAD_HOT_CUE;
      return shifted ? ['deck.clearHotCue', { deck, n }] : ['deck.hotCue', { deck, n }];
    }
    if (shifted) return null;
    if (note >= PAD_BEAT_LOOP && note < PAD_BEAT_LOOP + 8) return ['deck.beatLoop', { deck, beats: BEAT_LOOP_SIZES[note - PAD_BEAT_LOOP] }];
    if (note >= PAD_BEAT_JUMP && note < PAD_BEAT_JUMP + 8) return ['deck.beatJump', { deck, beats: BEAT_JUMP_SIZES[note - PAD_BEAT_JUMP] }];
    if (note >= PAD_SAMPLER && note < PAD_SAMPLER + 8) return ['sampler.notAvailable', { deck }];
    return null;
  }

  // ---- lights ----
  setLed(status, note, value) {
    const key = `${status}:${note}`;
    if (this.leds.get(key) === value) return;
    this.leds.set(key, value);
    this.io.send([status, note, value]);
  }

  // state: { decks: [deckState, deckState], cue: [bool, bool], vu: [0..1, 0..1] }
  updateLights(state) {
    state.decks.forEach((d, i) => {
      const st = NOTE | i;
      const lit = (b) => (b ? 0x7f : 0x00);
      this.setLed(st, 0x0b, lit(d.playing && !d.previewing));
      this.setLed(st, 0x0c, lit(d.loaded && (!d.playing || d.previewing)));
      this.setLed(st, 0x58, lit(d.synced));
      this.setLed(st, 0x54, lit(state.cue[i]));
      const loopOn = d.loop && d.loop.active;
      this.setLed(st, 0x10, lit(loopOn));
      this.setLed(st, 0x11, lit(loopOn));
      this.setLed(st, 0x4d, lit(loopOn));
      const padStatus = NOTE | (i === 0 ? 7 : 9);
      const padShift = NOTE | (i === 0 ? 8 : 10);
      for (let n = 0; n < 8; n++) {
        const set = d.hotCues && d.hotCues[n] != null;
        this.setLed(padStatus, PAD_HOT_CUE + n, lit(set));
        this.setLed(padShift, PAD_HOT_CUE + n, lit(set));
        this.setLed(padStatus, PAD_BEAT_LOOP + n, lit(loopOn && d.loopBeats === BEAT_LOOP_SIZES[n]));
      }
      const vu = Math.round(Math.min(1, Math.max(0, (state.vu && state.vu[i]) || 0)) * 127);
      this.setLed(CC | i, 0x02, vu);
    });
  }

  // Forget what we sent, so every light is sent again (after a reconnect).
  resetLights() { this.leds.clear(); }
}
