// Starts the app and connects the parts: audio, decks, controller, screen.
import { AudioEngine } from './engine/engine.js';
import { DJ } from './core/dj.js';
import { SourceRegistry, LocalFolderSource } from './sources/sources.js';
import { MidiManager } from './controllers/midi-manager.js';
import { Flx4Mapping } from './controllers/ddj-flx4.js';
import { drawScrolling, drawOverview } from './ui/waveform.js';
import { buildDeck, buildMixer, buildLibrary, loopBeats } from './ui/views.js';
import { runSmokeTest } from './smoke.js';

const bridge = window.dj;
const $ = (id) => document.getElementById(id);

// Track analysis runs in a background worker so the music never stutters.
const worker = new Worker(new URL('./analysis/worker.js', import.meta.url), { type: 'module' });
let jobId = 0;
const jobs = new Map();
worker.onmessage = (e) => {
  const j = jobs.get(e.data.id);
  if (!j) return;
  jobs.delete(e.data.id);
  e.data.ok ? j.resolve(e.data.result) : j.reject(new Error(e.data.error));
};
const analyze = (left, right, sampleRate) => new Promise((resolve, reject) => {
  const id = ++jobId;
  jobs.set(id, { resolve, reject });
  const transfer = right === left ? [left.buffer] : [left.buffer, right.buffer];
  worker.postMessage({ id, left, right, sampleRate }, transfer);
});

async function main() {
  const settings = await bridge.getSettings();
  const engine = new AudioEngine();
  await engine.init();
  engine.setMaster(0.8);
  engine.setCueMode(settings.cueMode || 'auto');
  if (settings.outputDeviceId) await engine.setOutputDevice(settings.outputDeviceId);
  document.addEventListener('pointerdown', () => engine.ctx.resume(), { once: true });

  const sources = new SourceRegistry();
  const local = sources.add(new LocalFolderSource(bridge));
  const store = { get: (k) => bridge.getTrackInfo(k), set: (k, v) => bridge.setTrackInfo(k, v) };
  const dj = new DJ({ engine, sources, analyze, store, settings: { reverseTempo: !!settings.reverseTempo } });
  window.__dj = dj; // handy in the developer console
  engine.send(0, { type: 'jogSensitivity', ticksPerSecond: settings.jogTicksPerSecond || 400 });
  engine.send(1, { type: 'jogSensitivity', ticksPerSecond: settings.jogTicksPerSecond || 400 });

  // ---- screen ----
  const decks = [buildDeck($('deck-1'), 1, dj), buildDeck($('deck-2'), 2, dj)];
  const mixer = buildMixer($('mixer'), dj);
  const library = buildLibrary($('tracks'), $('table-wrap'), dj);
  dj.onChange(() => {
    library.render();
    $('notice').textContent = dj.notice;
  });
  let noticeTimer = null;
  dj.onChange(() => { clearTimeout(noticeTimer); noticeTimer = setTimeout(() => { dj.notice = ''; $('notice').textContent = ''; }, 5000); });

  const colors = ['#2f8cff', '#ff7a2f'];
  const frame = () => {
    for (let i = 0; i < 2; i++) {
      const meta = dj.decks[i];
      const s = engine.decks[i].state || {};
      const position = engine.position(i);
      const view = { waveform: meta.waveform, position, zoom: dj.zoom, bpm: meta.bpm, firstBeat: meta.firstBeat, tempo: meta.tempo, hotCues: s.hotCues, cuePoint: s.loaded ? s.cuePoint : null, loop: s.loop, duration: s.duration, color: colors[i] };
      drawScrolling($(`wave-${i + 1}`), view);
      drawOverview(decks[i].overview, decks[i].overviewCache, view);
      decks[i].update(meta, s, position);
    }
    mixer.update(engine.levelsNow());
    requestAnimationFrame(frame);
  };
  requestAnimationFrame(frame);

  // ---- library ----
  async function loadFolder(folder) {
    local.folder = folder;
    $('folder-name').textContent = folder;
    const tracks = await local.listTracks();
    for (const t of tracks) {
      const saved = await bridge.getTrackInfo(t.key);
      if (saved && saved.bpm) t.bpm = saved.bpm;
    }
    dj.setTracks(tracks);
    if (!tracks.length) dj.say('No audio files found in that folder.');
  }
  $('btn-folder').addEventListener('click', async () => {
    const folder = await local.chooseFolder();
    if (folder) await loadFolder(folder);
  });
  $('search').addEventListener('input', (e) => dj.run('library.search', { text: e.target.value }, 'screen'));
  if (settings.folders && settings.folders[0]) await loadFolder(settings.folders[0]);

  // ---- keyboard ----
  const keys = {
    ArrowUp: ['library.move', { delta: -1 }], ArrowDown: ['library.move', { delta: 1 }],
    ArrowLeft: ['library.loadSelected', { deck: 1 }], ArrowRight: ['library.loadSelected', { deck: 2 }],
    x: ['deck.playPause', { deck: 1 }], m: ['deck.playPause', { deck: 2 }],
  };
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' && e.target.type !== 'range') return;
    if (e.repeat) return;
    if (e.key === 'z') return dj.run('deck.cueDown', { deck: 1 }, 'keyboard');
    if (e.key === 'n') return dj.run('deck.cueDown', { deck: 2 }, 'keyboard');
    const k = keys[e.key];
    if (k) { e.preventDefault(); dj.run(k[0], k[1], 'keyboard'); }
  });
  document.addEventListener('keyup', (e) => {
    if (e.key === 'z') dj.run('deck.cueUp', { deck: 1 }, 'keyboard');
    if (e.key === 'n') dj.run('deck.cueUp', { deck: 2 }, 'keyboard');
  });

  // ---- controller ----
  const midiLog = [];
  const hex = (d) => [...d].map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join(' ');
  const midi = new MidiManager({
    run: (name, args) => dj.run(name, args, 'controller'),
    onStatus: ({ state, name }) => {
      const pill = $('controller-status');
      pill.className = `pill ${state === 'connected' ? 'ok' : 'warn'}`;
      pill.textContent = state === 'connected' ? `${name} connected`
        : state === 'unavailable' ? 'MIDI not available' : 'Controller not found: plug in the FLX4';
      if (state === 'connected') lightsReset = true;
    },
    onRaw: (data) => {
      midiLog.push(hex(data));
      if (midiLog.length > 200) midiLog.shift();
      if ($('settings').open) { $('midi-log').textContent = midiLog.slice(-60).join('\n'); $('midi-log').scrollTop = 1e9; }
    },
  });
  let lightsReset = false;
  await midi.start();
  const lightState = () => ({
    decks: dj.decks.map((meta, i) => {
      const s = engine.decks[i].state || {};
      return { ...s, synced: meta.synced, loopBeats: loopBeats(meta, s) };
    }),
    cue: dj.mixer.ch.map((c) => c.cue),
    vu: engine.levelsNow().decks,
  });
  setInterval(() => {
    if (lightsReset && midi.active) { midi.active.mapping.resetLights(); lightsReset = false; }
    midi.updateLights(lightState());
  }, 40);

  // ---- automation hook ----
  bridge.onAutomation(async ({ id, name, args }) => {
    try {
      const result = await dj.run(name, args, 'automation');
      bridge.automationResult({ id, ok: true, result: result === undefined ? null : JSON.parse(JSON.stringify(result)) });
    } catch (err) {
      bridge.automationResult({ id, ok: false, error: String(err.message || err) });
    }
  });

  // ---- status and settings ----
  const showAudio = () => {
    const mode = { four: 'headphones on FLX4 outputs 3-4', split: 'split cue', off: 'no headphone cue' }[engine.activeCueMode];
    $('audio-status').textContent = `Audio ${engine.ctx.state === 'running' ? 'on' : engine.ctx.state} · ${engine.latencyMs()} ms · ${mode}`;
    $('audio-status').className = `pill ${engine.ctx.state === 'running' ? 'ok' : 'warn'}`;
  };
  setInterval(showAudio, 1000);
  showAudio();

  async function openSettings() {
    const s = await bridge.getSettings();
    const out = $('set-output');
    out.textContent = '';
    let devices = [];
    try { devices = (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audiooutput'); } catch { /* none */ }
    out.append(new Option('System default', ''));
    devices.filter((d) => d.deviceId !== 'default').forEach((d) => out.append(new Option(d.label || 'Output', d.deviceId)));
    out.value = s.outputDeviceId || '';
    $('set-cue').value = s.cueMode || 'auto';
    $('set-reverse').checked = !!s.reverseTempo;
    $('set-jog').value = s.jogTicksPerSecond || 400;
    $('set-auto').checked = !!s.automation.enabled;
    $('auto-address').textContent = `http://127.0.0.1:${s.automation.port}`;
    $('auto-token').textContent = s.automation.token;
    $('midi-log').textContent = midiLog.slice(-60).join('\n');
    $('settings').showModal();
  }
  $('btn-settings').addEventListener('click', openSettings);
  $('set-output').addEventListener('change', async (e) => {
    const ok = await engine.setOutputDevice(e.target.value);
    if (ok) await bridge.setSettings({ outputDeviceId: e.target.value });
    else dj.say('That sound output could not be used.');
  });
  $('set-cue').addEventListener('change', async (e) => { engine.setCueMode(e.target.value); await bridge.setSettings({ cueMode: e.target.value }); });
  $('set-reverse').addEventListener('change', async (e) => { dj.settings.reverseTempo = e.target.checked; await bridge.setSettings({ reverseTempo: e.target.checked }); });
  $('set-jog').addEventListener('change', async (e) => {
    const v = Number(e.target.value);
    engine.send(0, { type: 'jogSensitivity', ticksPerSecond: v });
    engine.send(1, { type: 'jogSensitivity', ticksPerSecond: v });
    await bridge.setSettings({ jogTicksPerSecond: v });
  });
  $('set-auto').addEventListener('change', async (e) => {
    const s = await bridge.getSettings();
    await bridge.setSettings({ automation: { enabled: e.target.checked, port: s.automation.port } });
  });

  // Pick the FLX4's own sound card automatically the first time.
  if (!settings.outputDeviceId) {
    try {
      const devs = await navigator.mediaDevices.enumerateDevices();
      const flx = devs.find((d) => d.kind === 'audiooutput' && /FLX4/i.test(d.label) && d.deviceId !== 'default');
      if (flx && await engine.setOutputDevice(flx.deviceId)) dj.say('Using the FLX4 for sound.');
    } catch { /* keep the default */ }
  }

  if (bridge.isSmokeTest) {
    const report = await runSmokeTest({ dj, engine, Flx4Mapping, midi });
    bridge.smokeDone(report);
  }
}

main().catch((err) => {
  document.body.innerHTML = `<pre style="color:#f66;padding:20px">The app could not start:\n${err.stack || err}</pre>`;
  if (bridge.isSmokeTest) bridge.smokeDone({ ok: false, error: String(err.stack || err) });
});
