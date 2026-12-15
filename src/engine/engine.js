// The audio side: two decks, a mixer, the main output and headphone cue.
//
//   deck -> trim -> high/mid/low EQ -> filter -> [cue tap] -> fader -> crossfader -> master
//
// On a 4-channel output (the FLX4's own sound card) the master goes to
// outputs 1-2 and the headphones to 3-4. On a 2-channel output, "split" mode
// puts the master on the left ear and the headphone cue on the right.
import { clamp, dbToGain, knobToDb, crossfaderGains, faderGain } from '../core/util.js';

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.decks = [];
    this.cueMode = 'auto';
    this.outputChannels = 2;
    this.levels = { crossfader: 0.5, headMix: 0.5, master: 0.8 };
  }

  async init() {
    this.ctx = new AudioContext({ latencyHint: 'interactive' });
    await this.ctx.audioWorklet.addModule(new URL('./deck-processor.js', import.meta.url));
    const ctx = this.ctx;

    this.masterBus = ctx.createGain();
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = this.levels.master;
    this.masterBus.connect(this.masterGain);
    this.cueBus = ctx.createGain();
    this.headCue = ctx.createGain();
    this.headMaster = ctx.createGain();
    this.cueBus.connect(this.headCue);
    this.masterGain.connect(this.headMaster);
    this.headBus = ctx.createGain();
    this.headCue.connect(this.headBus);
    this.headMaster.connect(this.headBus);
    this.masterMeter = makeMeter(ctx);
    this.masterGain.connect(this.masterMeter.node);

    for (let i = 0; i < 2; i++) this.decks.push(this.makeDeck(i));
    this.setHeadMix(this.levels.headMix);
    this.setCrossfader(this.levels.crossfader);
    this.route();
  }

  makeDeck(index) {
    const ctx = this.ctx;
    const node = new AudioWorkletNode(ctx, 'deck-processor', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2] });
    const trim = ctx.createGain();
    const high = ctx.createBiquadFilter(); high.type = 'highshelf'; high.frequency.value = 3500;
    const mid = ctx.createBiquadFilter(); mid.type = 'peaking'; mid.frequency.value = 1000; mid.Q.value = 0.6;
    const low = ctx.createBiquadFilter(); low.type = 'lowshelf'; low.frequency.value = 180;
    const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 10; hp.Q.value = 0.9;
    const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 22000; lp.Q.value = 0.9;
    const pre = ctx.createGain();
    const fader = ctx.createGain();
    const xf = ctx.createGain();
    const cue = ctx.createGain(); cue.gain.value = 0;
    node.connect(trim).connect(high).connect(mid).connect(low).connect(hp).connect(lp).connect(pre);
    pre.connect(fader).connect(xf).connect(this.masterBus);
    pre.connect(cue).connect(this.cueBus);
    const meter = makeMeter(ctx);
    fader.connect(meter.node);

    const deck = { index, node, trim, high, mid, low, hp, lp, pre, fader, xf, cue, meter, state: null, stateTime: 0, listeners: new Set() };
    node.port.onmessage = (e) => {
      if (e.data.type !== 'state') return;
      deck.state = e.data.state;
      deck.stateTime = e.data.time;
      for (const l of deck.listeners) l(deck.state);
    };
    fader.gain.value = 0;
    return deck;
  }

  send(deck, msg, transfer) { this.decks[deck].node.port.postMessage(msg, transfer || []); }

  onDeckState(deck, fn) { this.decks[deck].listeners.add(fn); }

  // Where the playhead is right now, filling the gap since the last report from the audio thread.
  position(deck) {
    const d = this.decks[deck];
    const s = d.state;
    if (!s || !s.loaded) return 0;
    const dt = Math.max(0, Math.min(0.1, this.ctx.currentTime - d.stateTime));
    return clamp(s.position + dt * s.rate, 0, s.duration);
  }

  async decode(arrayBuffer) {
    return this.ctx.decodeAudioData(arrayBuffer);
  }

  // ---- mixer ----
  setTrim(deck, v) { this.ramp(this.decks[deck].trim.gain, dbToGain(knobToDb(v, -24, 9))); }

  setEq(deck, band, v) {
    const f = this.decks[deck][band];
    const db = knobToDb(v, -26, 6);
    this.ramp(f.gain, Math.max(-40, db));
  }

  // One knob: left of centre closes a low-pass, right of centre opens a high-pass.
  setFilter(deck, v) {
    const d = this.decks[deck];
    const t = this.ctx.currentTime;
    if (v < 0.48) {
      const k = (0.48 - v) / 0.48;
      d.lp.frequency.setTargetAtTime(22000 * Math.pow(150 / 22000, k), t, 0.01);
      d.hp.frequency.setTargetAtTime(10, t, 0.01);
    } else if (v > 0.52) {
      const k = (v - 0.52) / 0.48;
      d.hp.frequency.setTargetAtTime(10 * Math.pow(8000 / 10, k), t, 0.01);
      d.lp.frequency.setTargetAtTime(22000, t, 0.01);
    } else {
      d.lp.frequency.setTargetAtTime(22000, t, 0.01);
      d.hp.frequency.setTargetAtTime(10, t, 0.01);
    }
  }

  setVolume(deck, v) { this.ramp(this.decks[deck].fader.gain, faderGain(v)); }

  setCrossfader(v) {
    this.levels.crossfader = v;
    const [a, b] = crossfaderGains(v);
    this.ramp(this.decks[0].xf.gain, a);
    this.ramp(this.decks[1].xf.gain, b);
  }

  setHeadMix(v) {
    this.levels.headMix = v;
    this.ramp(this.headCue.gain, Math.cos(v * Math.PI / 2));
    this.ramp(this.headMaster.gain, Math.sin(v * Math.PI / 2));
  }

  setMaster(v) { this.levels.master = v; this.ramp(this.masterGain.gain, faderGain(v)); }

  setCue(deck, on) { this.ramp(this.decks[deck].cue.gain, on ? 1 : 0); }

  ramp(param, value) { param.setTargetAtTime(value, this.ctx.currentTime, 0.008); }

  levelsNow() {
    return { decks: this.decks.map((d) => d.meter.read()), master: this.masterMeter.read() };
  }

  // ---- output ----
  async setOutputDevice(deviceId) {
    if (typeof this.ctx.setSinkId !== 'function') return false;
    try {
      await this.ctx.setSinkId(deviceId || '');
      this.route();
      return true;
    } catch (err) {
      console.warn('Could not use that output', err);
      return false;
    }
  }

  setCueMode(mode) { this.cueMode = mode; this.route(); }

  route() {
    const ctx = this.ctx;
    const dest = ctx.destination;
    const four = dest.maxChannelCount >= 4;
    let mode = this.cueMode;
    if (mode === 'auto') mode = four ? 'four' : 'off';
    if (mode === 'four' && !four) mode = 'split';
    this.activeCueMode = mode;

    for (const n of [this.masterGain, this.headBus]) { try { n.disconnect(); } catch { /* not connected */ } }
    if (this.merger) { try { this.merger.disconnect(); } catch { /* ignore */ } }
    this.masterGain.connect(this.headMaster);
    this.masterGain.connect(this.masterMeter.node);

    if (mode === 'four') {
      dest.channelCount = 4;
      dest.channelCountMode = 'explicit';
      dest.channelInterpretation = 'discrete';
      this.outputChannels = 4;
      const merger = ctx.createChannelMerger(4);
      const ms = ctx.createChannelSplitter(2);
      const hs = ctx.createChannelSplitter(2);
      this.masterGain.connect(ms);
      this.headBus.connect(hs);
      ms.connect(merger, 0, 0); ms.connect(merger, 1, 1);
      hs.connect(merger, 0, 2); hs.connect(merger, 1, 3);
      merger.connect(dest);
      this.merger = merger;
    } else if (mode === 'split') {
      dest.channelCount = 2;
      dest.channelInterpretation = 'discrete';
      this.outputChannels = 2;
      const merger = ctx.createChannelMerger(2);
      const mMono = ctx.createGain(); mMono.channelCount = 1; mMono.channelCountMode = 'explicit';
      const hMono = ctx.createGain(); hMono.channelCount = 1; hMono.channelCountMode = 'explicit';
      this.masterGain.connect(mMono); this.headBus.connect(hMono);
      mMono.connect(merger, 0, 0); hMono.connect(merger, 0, 1);
      merger.connect(dest);
      this.merger = merger;
    } else {
      dest.channelCount = 2;
      dest.channelInterpretation = 'speakers';
      this.outputChannels = 2;
      this.merger = null;
      this.masterGain.connect(dest);
    }
  }

  latencyMs() {
    return Math.round(((this.ctx.baseLatency || 0) + (this.ctx.outputLatency || 0)) * 1000);
  }
}

function makeMeter(ctx) {
  const node = ctx.createAnalyser();
  node.fftSize = 1024;
  const buf = new Float32Array(node.fftSize);
  let held = 0;
  return {
    node,
    read() {
      node.getFloatTimeDomainData(buf);
      let peak = 0;
      for (let i = 0; i < buf.length; i++) { const a = Math.abs(buf[i]); if (a > peak) peak = a; }
      held = Math.max(peak, held * 0.85);
      return held;
    },
  };
}
