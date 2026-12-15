// The DJ app's brain: decks, mixer and library, all driven by commands.
import { CommandBus } from './commands.js';
import { clamp } from './util.js';
import { TEMPO_RANGES, faderToTempo, tempoToFader, SoftTakeover, phaseOffset } from './tempo.js';

const DECKS = [1, 2];

function newDeckMeta() {
  return {
    track: null,
    loading: false,
    waveform: null,
    bpm: 0,
    firstBeat: 0,
    rangePct: 10,
    fader: 0.5,
    tempo: 1,
    synced: false,
    takeover: new SoftTakeover(),
    saved: null,
    message: '',
  };
}

export class DJ {
  // engine: AudioEngine (or a test double). analyze(left, right, sampleRate) -> Promise<result>.
  // store: { get(key), set(key, value) } for per-track notes. settings: plain object.
  constructor({ engine, sources, analyze, store, settings = {} }) {
    this.engine = engine;
    this.sources = sources;
    this.analyze = analyze;
    this.store = store;
    this.settings = { reverseTempo: false, ...settings };
    this.bus = new CommandBus();
    this.decks = [newDeckMeta(), newDeckMeta()];
    this.mixer = {
      ch: [1, 2].map(() => ({ trim: 0.5, high: 0.5, mid: 0.5, low: 0.5, filter: 0.5, volume: 0, cue: false })),
      crossfader: 0.5,
      headMix: 0.5,
      master: 0.8,
    };
    this.library = { tracks: [], filter: '', view: [], selected: 0, focus: 'list' };
    this.zoom = 10; // seconds shown across the scrolling waveform
    this.listeners = new Set();
    this.notice = '';
    this.registerCommands();
    DECKS.forEach((n) => this.engine.onDeckState(n - 1, (s) => this.onDeckState(n - 1, s)));
  }

  onChange(fn) { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  changed() { for (const l of this.listeners) l(); }
  say(text) { this.notice = text; this.changed(); }

  run(name, args, source) { return this.bus.run(name, args, source); }

  deckIndex(args) {
    const d = Number(args.deck);
    if (d !== 1 && d !== 2) throw new Error('deck must be 1 or 2');
    return d - 1;
  }

  registerCommands() {
    const reg = (name, desc, fn) => this.bus.register(name, desc, fn);
    const deckMsg = (type, extra = () => ({})) => (a) => this.engine.send(this.deckIndex(a), { type, ...extra(a) });

    // Transport
    reg('deck.playPause', 'Play or pause a deck. {deck}', deckMsg('playPause'));
    reg('deck.play', 'Play a deck. {deck}', deckMsg('play'));
    reg('deck.pause', 'Pause a deck. {deck}', deckMsg('pause'));
    reg('deck.cueDown', 'Press CUE. {deck}', deckMsg('cueDown'));
    reg('deck.cueUp', 'Release CUE. {deck}', deckMsg('cueUp'));
    reg('deck.toStart', 'Jump to the start of the track. {deck}', deckMsg('toStart'));
    reg('deck.seek', 'Jump to a time. {deck, seconds}', deckMsg('seek', (a) => ({ seconds: Number(a.seconds) || 0 })));
    reg('deck.load', 'Load a track. {deck, trackId}', (a) => this.loadTrackById(this.deckIndex(a), a.trackId));

    // Jog wheel
    reg('deck.jogBend', 'Nudge the speed. {deck, ticks}', deckMsg('jogBend', (a) => ({ ticks: Number(a.ticks) || 0 })));
    reg('deck.jogScratch', 'Scratch. {deck, ticks}', deckMsg('jogScratch', (a) => ({ ticks: Number(a.ticks) || 0 })));
    reg('deck.jogSearch', 'Move fast through the track. {deck, ticks}', deckMsg('jogSearch', (a) => ({ ticks: Number(a.ticks) || 0 })));
    reg('deck.jogTouch', 'Touch or release the platter. {deck, touched}', deckMsg('jogTouch', (a) => ({ touched: !!a.touched })));

    // Cues and loops
    reg('deck.hotCue', 'Set or jump to hot cue n (0-7). {deck, n}', deckMsg('hotCue', (a) => ({ n: Number(a.n) })));
    reg('deck.clearHotCue', 'Delete hot cue n (0-7). {deck, n}', deckMsg('clearHotCue', (a) => ({ n: Number(a.n) })));
    reg('deck.loopIn', 'Set loop start. {deck}', deckMsg('loopIn'));
    reg('deck.loopOut', 'Set loop end and start looping. {deck}', deckMsg('loopOut'));
    reg('deck.reloopExit', 'Leave the loop, or go back into it. {deck}', deckMsg('reloopExit'));
    reg('deck.beatLoop', 'Loop a number of beats. {deck, beats}', deckMsg('beatLoop', (a) => ({ beats: Number(a.beats) })));
    reg('deck.resizeLoop', 'Halve (0.5) or double (2) the loop. {deck, factor}', deckMsg('resizeLoop', (a) => ({ factor: Number(a.factor) })));
    reg('deck.beatJump', 'Jump a number of beats (negative = back). {deck, beats}', deckMsg('beatJump', (a) => ({ beats: Number(a.beats) })));

    // Tempo
    reg('deck.setTempoFader', 'Move the tempo fader, 0..1 (0 = bottom). {deck, value}', (a) => this.setTempoFader(this.deckIndex(a), a.value, !!a.hardware));
    reg('deck.setTempo', 'Set the speed in percent, e.g. 2.5 or -1. {deck, percent}', (a) => {
      const i = this.deckIndex(a);
      this.setTempo(i, 1 + Number(a.percent) / 100);
      this.decks[i].synced = false;
    });
    reg('deck.cycleTempoRange', 'Switch between ±6, ±10, ±16 and ±100%. {deck}', (a) => {
      const d = this.decks[this.deckIndex(a)];
      d.rangePct = TEMPO_RANGES[(TEMPO_RANGES.indexOf(d.rangePct) + 1) % TEMPO_RANGES.length];
      this.setTempo(this.deckIndex(a), faderToTempo(d.fader, d.rangePct, this.settings.reverseTempo), false);
    });
    reg('deck.sync', 'Match tempo and beats to the other deck. {deck}', (a) => this.sync(this.deckIndex(a)));

    // Mixer
    const ch = (a) => { const c = Number(a.ch); if (c !== 1 && c !== 2) throw new Error('ch must be 1 or 2'); return c - 1; };
    const v01 = (a) => clamp(Number(a.value), 0, 1);
    reg('mixer.trim', 'Channel gain, 0..1 (0.5 = unchanged). {ch, value}', (a) => { const c = ch(a); this.mixer.ch[c].trim = v01(a); this.engine.setTrim(c, v01(a)); });
    reg('mixer.eq', 'EQ, 0..1 (0.5 = flat, 0 = cut). {ch, band: high|mid|low, value}', (a) => {
      const c = ch(a);
      if (!['high', 'mid', 'low'].includes(a.band)) throw new Error('band must be high, mid or low');
      this.mixer.ch[c][a.band] = v01(a);
      this.engine.setEq(c, a.band, v01(a));
    });
    reg('mixer.filter', 'Filter, 0..1 (0.5 = off, left = low-pass, right = high-pass). {ch, value}', (a) => { const c = ch(a); this.mixer.ch[c].filter = v01(a); this.engine.setFilter(c, v01(a)); });
    reg('mixer.volume', 'Channel fader, 0..1. {ch, value}', (a) => { const c = ch(a); this.mixer.ch[c].volume = v01(a); this.engine.setVolume(c, v01(a)); });
    reg('mixer.crossfader', 'Crossfader, 0 (deck 1) .. 1 (deck 2). {value}', (a) => { this.mixer.crossfader = v01(a); this.engine.setCrossfader(v01(a)); });
    reg('mixer.headMix', 'Headphones: 0 = cue only, 1 = master only. {value}', (a) => { this.mixer.headMix = v01(a); this.engine.setHeadMix(v01(a)); });
    reg('mixer.master', 'Master level, 0..1. {value}', (a) => { this.mixer.master = v01(a); this.engine.setMaster(v01(a)); });
    reg('mixer.toggleCue', 'Headphone cue on or off for a channel. {ch}', (a) => { const c = ch(a); this.setCue(c, !this.mixer.ch[c].cue); });
    reg('mixer.setCue', 'Headphone cue for a channel. {ch, on}', (a) => this.setCue(ch(a), !!a.on));

    // Library
    reg('library.move', 'Move the selection up or down. {delta}', (a) => this.moveSelection(Number(a.delta) || 0));
    reg('library.select', 'Select a row. {index}', (a) => { this.library.selected = clamp(Number(a.index) || 0, 0, Math.max(0, this.library.view.length - 1)); this.changed(); });
    reg('library.search', 'Filter the track list. {text}', (a) => this.search(String(a.text || '')));
    reg('library.loadSelected', 'Load the selected track. {deck}', (a) => {
      const t = this.library.view[this.library.selected];
      if (t) return this.loadTrack(this.deckIndex(a), t);
    });
    reg('library.toggleFocus', 'Switch between folders and tracks (reserved).', () => {});
    reg('library.list', 'List tracks (first 500). {}', () => this.library.view.slice(0, 500).map((t) => ({ id: t.id, title: t.title, artist: t.artist, bpm: t.bpm || null })));
    reg('waveform.zoom', 'Zoom the waveform in (+) or out (-). {delta}', (a) => { this.zoom = clamp(this.zoom * Math.pow(0.85, Number(a.delta) || 0), 3, 40); this.changed(); });
    reg('sampler.notAvailable', 'Sampler pads are not in this version.', () => this.say('Sampler pads are not in this version yet.'));

    // App
    reg('app.getState', 'Everything about decks, mixer and library.', () => this.getState());
    reg('app.listCommands', 'Every command and what it does.', () => this.bus.list());
  }

  // ---- tempo ----
  setTempoFader(i, value, hardware) {
    const d = this.decks[i];
    value = clamp(Number(value), 0, 1);
    if (hardware && !d.takeover.accept(value)) return;
    d.fader = value;
    d.synced = false;
    this.setTempo(i, faderToTempo(value, d.rangePct, this.settings.reverseTempo), false);
  }

  setTempo(i, tempo, fromApp = true) {
    const d = this.decks[i];
    d.tempo = clamp(tempo, 0.01, 4);
    if (fromApp) {
      d.fader = tempoToFader(d.tempo, d.rangePct, this.settings.reverseTempo);
      d.takeover.release(d.fader);
    }
    this.engine.send(i, { type: 'tempo', value: d.tempo });
    // A deck synced to this one follows it.
    const other = this.decks[1 - i];
    if (other.synced && other.bpm && d.bpm) {
      other.tempo = clamp((d.bpm * d.tempo) / other.bpm, 0.01, 4);
      other.fader = tempoToFader(other.tempo, other.rangePct, this.settings.reverseTempo);
      other.takeover.release(other.fader);
      this.engine.send(1 - i, { type: 'tempo', value: other.tempo });
    }
    this.changed();
  }

  effectiveBpm(i) { const d = this.decks[i]; return d.bpm ? d.bpm * d.tempo : 0; }

  sync(i) {
    const me = this.decks[i], other = this.decks[1 - i];
    if (!me.bpm || !other.bpm) { this.say('Sync needs a BPM on both decks.'); return; }
    if (me.synced) { me.synced = false; this.changed(); return; }
    let target = this.effectiveBpm(1 - i);
    // Match half or double time if that's much closer (e.g. 87 and 174).
    for (const f of [0.5, 2]) if (Math.abs(target * f - me.bpm) < Math.abs(target - me.bpm)) target *= f;
    this.setTempo(i, target / me.bpm);
    me.synced = true;
    const a = { bpm: other.bpm, firstBeat: other.firstBeat, position: this.engine.position(1 - i) };
    const b = { bpm: me.bpm, firstBeat: me.firstBeat, position: this.engine.position(i) };
    const shift = phaseOffset(a, b);
    if (shift) this.engine.send(i, { type: 'nudge', seconds: shift });
    this.changed();
  }

  setCue(c, on) {
    this.mixer.ch[c].cue = on;
    this.engine.setCue(c, on);
    this.changed();
  }

  // ---- library ----
  setTracks(tracks) {
    this.library.tracks = tracks;
    this.search(this.library.filter);
  }

  search(text) {
    this.library.filter = text;
    const words = text.toLowerCase().split(/\s+/).filter(Boolean);
    this.library.view = this.library.tracks.filter((t) => {
      const hay = `${t.artist} ${t.title} ${t.folder || ''}`.toLowerCase();
      return words.every((w) => hay.includes(w));
    });
    this.library.selected = clamp(this.library.selected, 0, Math.max(0, this.library.view.length - 1));
    this.changed();
  }

  moveSelection(delta) {
    const n = this.library.view.length;
    if (!n) return;
    this.library.selected = clamp(this.library.selected + delta, 0, n - 1);
    this.changed();
  }

  loadTrackById(i, id) {
    const t = this.library.tracks.find((x) => x.id === id);
    if (!t) throw new Error('No track with that id.');
    return this.loadTrack(i, t);
  }

  async loadTrack(i, track) {
    const d = this.decks[i];
    const st = this.engine.decks[i] && this.engine.decks[i].state;
    if (st && st.playing) { this.say(`Deck ${i + 1} is playing. Pause it before loading a new track.`); return false; }
    if (d.loading) return false;
    d.loading = true;
    d.message = `Loading ${track.title}…`;
    this.changed();
    try {
      const source = this.sources.get(track.sourceId);
      const data = await source.getAudio(track);
      const audio = await this.engine.decode(data);
      const left = audio.getChannelData(0);
      const right = audio.numberOfChannels > 1 ? audio.getChannelData(1) : left;
      const saved = (await this.store.get(track.key)) || {};
      const analysis = await this.analyze(left.slice(), right.slice(), audio.sampleRate);
      const bpm = saved.bpm || analysis.bpm || 0;
      const firstBeat = saved.bpm ? saved.firstBeat : analysis.firstBeat;
      const L = left.slice(), R = right === left ? L : right.slice();
      this.engine.send(i, {
        type: 'load', left: L, right: R,
        meta: { bpm, firstBeatSeconds: firstBeat, cuePoint: (saved.cuePoint || 0) * audio.sampleRate, hotCues: (saved.hotCues || []).map((c) => (c == null ? null : c * audio.sampleRate)) },
      }, R === L ? [L.buffer] : [L.buffer, R.buffer]);
      Object.assign(d, { track, waveform: analysis.waveform, bpm, firstBeat, synced: false, saved: { ...saved, bpm, firstBeat, duration: audio.duration } });
      track.bpm = bpm;
      this.store.set(track.key, d.saved);
      this.engine.send(i, { type: 'tempo', value: d.tempo });
      d.message = '';
      return true;
    } catch (err) {
      d.message = `Couldn't load ${track.title}: ${err.message || err}`;
      return false;
    } finally {
      d.loading = false;
      this.changed();
    }
  }

  // Save cue point and hot cues when they change.
  onDeckState(i, s) {
    const d = this.decks[i];
    if (!d.track || !d.saved || !s.loaded) return;
    const hc = JSON.stringify(s.hotCues), prev = JSON.stringify(d.saved.hotCues || []);
    if (hc !== prev || s.cuePoint !== d.saved.cuePoint) {
      d.saved = { ...d.saved, hotCues: s.hotCues, cuePoint: s.cuePoint };
      this.store.set(d.track.key, d.saved);
    }
  }

  getState() {
    return {
      decks: this.decks.map((d, i) => {
        const s = (this.engine.decks[i] && this.engine.decks[i].state) || {};
        return {
          deck: i + 1,
          track: d.track ? { id: d.track.id, title: d.track.title, artist: d.track.artist } : null,
          bpm: d.bpm,
          effectiveBpm: Math.round(this.effectiveBpm(i) * 100) / 100,
          tempoPercent: Math.round((d.tempo - 1) * 10000) / 100,
          tempoRange: d.rangePct,
          synced: d.synced,
          position: this.engine.position ? this.engine.position(i) : s.position,
          duration: s.duration || 0,
          playing: !!s.playing,
          hotCues: s.hotCues || [],
          loop: s.loop || null,
        };
      }),
      mixer: JSON.parse(JSON.stringify(this.mixer)),
      library: { count: this.library.view.length, selected: this.library.selected, filter: this.library.filter },
    };
  }
}
