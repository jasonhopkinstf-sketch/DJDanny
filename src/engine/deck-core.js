// DeckCore: everything one deck does to its track, in plain JavaScript.
// It runs inside the audio thread (an AudioWorklet), and the tests run it
// directly in Node. Positions are in frames (samples per channel).

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

// Normal speed on a 33 1/3 rpm platter with 720 jog ticks per turn is about 400 ticks a second.
export const DEFAULT_TICKS_PER_SECOND = 400;
export const HOT_CUE_COUNT = 8;

export class DeckCore {
  constructor(sampleRate) {
    this.sampleRate = sampleRate;
    this.ticksPerSecond = DEFAULT_TICKS_PER_SECOND;
    this.unload();
  }

  unload() {
    this.left = null;
    this.right = null;
    this.length = 0;
    this.position = 0;
    this.playing = false;
    this.previewing = false;
    this.tempo = 1;
    this.bend = 0;
    this.scratching = false;
    this.scratchTicks = 0;
    this.scratchRate = 0;
    this.cuePoint = 0;
    this.hotCues = new Array(HOT_CUE_COUNT).fill(null);
    this.loop = { start: null, end: null, active: false };
    this.bpm = 0;
    this.firstBeat = 0; // frames
    this.gain = 0; // de-click ramp
    this.ended = false;
  }

  load(left, right, { bpm = 0, firstBeatSeconds = 0, cuePoint = 0, hotCues = null } = {}) {
    this.unload();
    this.left = left;
    this.right = right || left;
    this.length = left.length;
    this.setBeatGrid(bpm, firstBeatSeconds);
    this.cuePoint = clamp(cuePoint, 0, this.length);
    this.position = this.cuePoint;
    if (hotCues) hotCues.forEach((c, i) => { if (i < HOT_CUE_COUNT) this.hotCues[i] = c; });
  }

  get loaded() { return this.length > 0; }

  setBeatGrid(bpm, firstBeatSeconds) {
    this.bpm = bpm > 0 ? bpm : 0;
    this.firstBeat = (firstBeatSeconds || 0) * this.sampleRate;
  }

  // Frames per beat at the track's own speed (0 when the BPM is unknown).
  get beatLength() { return this.bpm > 0 ? (60 / this.bpm) * this.sampleRate : 0; }

  nearestBeat(frame) {
    const bl = this.beatLength;
    if (!bl) return frame;
    return this.firstBeat + Math.round((frame - this.firstBeat) / bl) * bl;
  }

  beatBefore(frame) {
    const bl = this.beatLength;
    if (!bl) return frame;
    return this.firstBeat + Math.floor((frame - this.firstBeat) / bl + 1e-6) * bl;
  }

  // ---- transport ----
  play() {
    if (!this.loaded) return;
    if (this.position >= this.length) this.position = this.cuePoint;
    this.playing = true;
    this.previewing = false;
    this.ended = false;
  }

  pause() { this.playing = false; this.previewing = false; }

  playPause() { this.playing ? this.pause() : this.play(); }

  seek(frame) {
    if (!this.loaded) return;
    this.position = clamp(frame, 0, this.length);
    this.ended = false;
  }

  seekSeconds(s) { this.seek(s * this.sampleRate); }

  toStart() { this.seek(0); }

  // CDJ-style cue button.
  cueDown() {
    if (!this.loaded) return;
    if (this.playing && !this.previewing) {
      this.playing = false;
      this.position = this.cuePoint;
    } else if (Math.abs(this.position - this.cuePoint) < this.sampleRate * 0.01) {
      this.position = this.cuePoint;
      this.playing = true;
      this.previewing = true;
    } else {
      this.cuePoint = this.position;
    }
  }

  cueUp() {
    if (this.previewing) {
      this.previewing = false;
      this.playing = false;
      this.position = this.cuePoint;
    }
  }

  setTempo(multiplier) { this.tempo = clamp(multiplier, 0, 4); }

  // ---- jog wheel ----
  // Side of the wheel, or top with vinyl mode off: nudge the speed for a moment.
  jogBend(ticks) { this.bend = clamp(this.bend + ticks * 0.004, -0.5, 0.5); }

  // Top of the wheel touched: hold the record.
  jogTouch(touched) {
    if (touched) {
      this.scratching = true;
      this.scratchTicks = 0;
      this.scratchRate = this.playing ? this.tempo : 0;
    } else {
      this.scratching = false;
    }
  }

  jogScratch(ticks) {
    if (this.scratching) this.scratchTicks += ticks;
    else this.jogBend(ticks);
  }

  // Shift + jog: move quickly through the track.
  jogSearch(ticks) { this.seek(this.position + ticks * this.sampleRate * 0.05); }

  // ---- hot cues ----
  hotCue(n) {
    if (!this.loaded || n < 0 || n >= HOT_CUE_COUNT) return;
    if (this.hotCues[n] == null) this.hotCues[n] = this.position;
    else this.seek(this.hotCues[n]);
  }

  clearHotCue(n) { if (n >= 0 && n < HOT_CUE_COUNT) this.hotCues[n] = null; }

  // ---- loops ----
  loopIn() {
    if (!this.loaded) return;
    this.loop = { start: this.position, end: null, active: false };
  }

  loopOut() {
    if (this.loop.start == null || this.position <= this.loop.start) return;
    this.loop.end = this.position;
    this.loop.active = true;
  }

  reloopExit() {
    const { start, end, active } = this.loop;
    if (active) { this.loop.active = false; return; }
    if (start != null && end != null) {
      this.loop.active = true;
      this.seek(start);
    }
  }

  beatLoop(beats) {
    const bl = this.beatLength;
    if (!this.loaded || !bl) return;
    const size = beats * bl;
    if (this.loop.active && Math.abs((this.loop.end - this.loop.start) - size) < 1) {
      this.loop.active = false;
      return;
    }
    const start = this.beatBefore(this.position);
    this.loop = { start, end: start + size, active: true };
  }

  resizeLoop(factor) {
    const { start, end } = this.loop;
    if (start == null || end == null) return;
    const size = Math.max(this.sampleRate * 0.01, (end - start) * factor);
    this.loop.end = start + size;
    if (this.loop.active && this.position > this.loop.end) this.position = start;
  }

  beatJump(beats) {
    const bl = this.beatLength || this.sampleRate * 0.5;
    const shift = beats * bl;
    if (this.loop.active) { this.loop.start += shift; this.loop.end += shift; }
    this.seek(this.position + shift);
  }

  // Shift the playhead without stopping (used by sync to line up beats).
  nudge(frames) { this.position = clamp(this.position + frames, 0, this.length); }

  // ---- audio ----
  currentRate() {
    if (this.scratching) return this.scratchRate;
    if (!this.playing) return 0;
    return this.tempo + this.bend;
  }

  render(outL, outR, frames) {
    if (!this.loaded) { outL.fill(0, 0, frames); outR.fill(0, 0, frames); return; }

    if (this.scratching) {
      // Follow the hand on the platter, smoothed so it doesn't crackle.
      const seconds = frames / this.sampleRate;
      const target = this.scratchTicks / seconds / this.ticksPerSecond;
      this.scratchRate += (target - this.scratchRate) * 0.35;
      this.scratchTicks = 0;
    }

    const L = this.left, R = this.right, len = this.length;
    let pos = this.position;
    const rate = this.currentRate();
    const targetGain = rate !== 0 ? 1 : 0;
    const loop = this.loop;
    const loopOn = loop.active && loop.end > loop.start;

    for (let i = 0; i < frames; i++) {
      this.gain += (targetGain - this.gain) * 0.02;
      if (pos < 0 || pos >= len - 1) { outL[i] = 0; outR[i] = 0; }
      else {
        const i0 = pos | 0;
        const t = pos - i0;
        const im = i0 > 0 ? i0 - 1 : 0;
        const i2 = i0 + 1;
        const i3 = i0 + 2 < len ? i0 + 2 : i2;
        outL[i] = cubic(L[im], L[i0], L[i2], L[i3], t) * this.gain;
        outR[i] = cubic(R[im], R[i0], R[i2], R[i3], t) * this.gain;
      }
      pos += rate;
      if (loopOn && rate > 0 && pos >= loop.end) pos -= (loop.end - loop.start);
      if (pos >= len) { pos = len; if (this.playing) { this.playing = false; this.ended = true; } }
      if (pos < 0) pos = 0;
    }
    this.position = pos;

    // The nudge from the jog side fades back to normal speed.
    this.bend *= Math.pow(0.5, frames / (this.sampleRate * 0.06));
    if (Math.abs(this.bend) < 1e-4) this.bend = 0;
  }

  snapshot() {
    return {
      loaded: this.loaded,
      position: this.position / this.sampleRate,
      duration: this.length / this.sampleRate,
      playing: this.playing,
      previewing: this.previewing,
      scratching: this.scratching,
      rate: this.currentRate(),
      tempo: this.tempo,
      cuePoint: this.cuePoint / this.sampleRate,
      hotCues: this.hotCues.map((c) => (c == null ? null : c / this.sampleRate)),
      loop: {
        start: this.loop.start == null ? null : this.loop.start / this.sampleRate,
        end: this.loop.end == null ? null : this.loop.end / this.sampleRate,
        active: this.loop.active,
      },
      ended: this.ended,
    };
  }
}

// 4-point Hermite interpolation: smoother than straight lines when the speed isn't exactly 1.
function cubic(y0, y1, y2, y3, t) {
  const c1 = 0.5 * (y2 - y0);
  const c2 = y0 - 2.5 * y1 + 2 * y2 - 0.5 * y3;
  const c3 = 0.5 * (y3 - y0) + 1.5 * (y1 - y2);
  return ((c3 * t + c2) * t + c1) * t + y1;
}

// Messages from the app to the audio thread. Shared by the worklet and the tests.
export function applyDeckMessage(core, msg) {
  switch (msg.type) {
    case 'load': core.load(msg.left, msg.right, msg.meta); break;
    case 'unload': core.unload(); break;
    case 'play': core.play(); break;
    case 'pause': core.pause(); break;
    case 'playPause': core.playPause(); break;
    case 'cueDown': core.cueDown(); break;
    case 'cueUp': core.cueUp(); break;
    case 'seek': core.seekSeconds(msg.seconds); break;
    case 'toStart': core.toStart(); break;
    case 'tempo': core.setTempo(msg.value); break;
    case 'beatGrid': core.setBeatGrid(msg.bpm, msg.firstBeat); break;
    case 'jogBend': core.jogBend(msg.ticks); break;
    case 'jogTouch': core.jogTouch(msg.touched); break;
    case 'jogScratch': core.jogScratch(msg.ticks); break;
    case 'jogSearch': core.jogSearch(msg.ticks); break;
    case 'hotCue': core.hotCue(msg.n); break;
    case 'clearHotCue': core.clearHotCue(msg.n); break;
    case 'loopIn': core.loopIn(); break;
    case 'loopOut': core.loopOut(); break;
    case 'reloopExit': core.reloopExit(); break;
    case 'beatLoop': core.beatLoop(msg.beats); break;
    case 'resizeLoop': core.resizeLoop(msg.factor); break;
    case 'beatJump': core.beatJump(msg.beats); break;
    case 'nudge': core.nudge(msg.seconds * core.sampleRate); break;
    case 'jogSensitivity': core.ticksPerSecond = msg.ticksPerSecond; break;
    default: break;
  }
}
