// End-to-end check, run with --smoke-test: drives the real app with simulated
// FLX4 messages (there is no controller in the test machine).
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function until(fn, ms = 15000) {
  const t0 = performance.now();
  while (performance.now() - t0 < ms) { if (fn()) return true; await wait(50); }
  return false;
}

export async function runSmokeTest({ dj, engine, Flx4Mapping }) {
  const checks = [];
  const check = (name, pass, detail = '') => checks.push({ name, pass: !!pass, detail });
  const flx = new Flx4Mapping({ run: (n, a) => dj.run(n, a, 'controller'), send: () => {} });
  const midi = (...bytes) => flx.onMessage(bytes);

  check('track list found the test files', await until(() => dj.library.view.length >= 2), `${dj.library.view.length} tracks`);
  midi(0x96, 0x46, 0x7f); // LOAD deck 1
  check('LOAD 1 loads a track', await until(() => dj.decks[0].track && engine.decks[0].state && engine.decks[0].state.loaded));
  const expectBpm = (i) => Number((dj.decks[i].track.title.match(/(\d+)$/) || [])[1]);
  check('BPM detected on deck 1', Math.abs(dj.decks[0].bpm - expectBpm(0)) < 0.2, `bpm ${dj.decks[0].bpm}, title says ${expectBpm(0)}`);

  midi(0xb0, 0x13, 0x7f); midi(0xb0, 0x33, 0x7f); // channel fader 1 up
  check('channel fader 1 up', dj.mixer.ch[0].volume > 0.99);
  midi(0xb6, 0x1f, 0x00); midi(0xb6, 0x3f, 0x00); // crossfader left
  check('crossfader left', dj.mixer.crossfader === 0);
  midi(0xb0, 0x07, 0x00); midi(0xb0, 0x27, 0x00); // EQ high fully cut
  check('EQ high knob', dj.mixer.ch[0].high === 0);

  midi(0x90, 0x0b, 0x7f); midi(0x90, 0x0b, 0x00); // PLAY
  await wait(1500);
  const pos = engine.position(0);
  check('PLAY starts deck 1', engine.decks[0].state.playing, `audio ${engine.ctx.state}`);
  check('deck 1 moves at normal speed', pos > 1.2 && pos < 1.8, `position ${pos.toFixed(2)} s after 1.5 s`);

  midi(0x97, 0x00, 0x7f); midi(0x97, 0x00, 0x00); // pad 1 = hot cue A
  await wait(100);
  check('pad 1 sets hot cue A', engine.decks[0].state.hotCues[0] != null);

  midi(0xb6, 0x40, 0x01); // browse knob one step down
  check('browse knob moves the selection', dj.library.selected === 1);
  midi(0x96, 0x47, 0x7f); // LOAD deck 2
  check('LOAD 2 loads the second track', await until(() => dj.decks[1].track && engine.decks[1].state && engine.decks[1].state.loaded));
  check('BPM detected on deck 2', Math.abs(dj.decks[1].bpm - expectBpm(1)) < 0.2, `bpm ${dj.decks[1].bpm}, title says ${expectBpm(1)}`);

  midi(0x91, 0x58, 0x7f); // SYNC deck 2
  check('SYNC matches deck 2 to deck 1', Math.abs(dj.effectiveBpm(1) - dj.effectiveBpm(0)) < 0.01, `${dj.effectiveBpm(1).toFixed(2)} vs ${dj.effectiveBpm(0).toFixed(2)}`);

  midi(0xb0, 0x00, 0x00); midi(0xb0, 0x20, 0x00); // tempo fader 1 to the bottom
  check('tempo fader to the bottom = +10%', Math.abs(dj.decks[0].tempo - 1.1) < 0.001, `tempo ${dj.decks[0].tempo}`);
  check('deck 2 follows while synced', Math.abs(dj.effectiveBpm(1) - dj.effectiveBpm(0)) < 0.01);

  midi(0x90, 0x36, 0x7f); // touch jog 1
  let minRate = 0, sawScratch = false;
  for (let k = 0; k < 40; k++) { // spin it backwards, a message every 5 ms like a real jog wheel
    midi(0xb0, 0x22, 0x40 - 2);
    await wait(5);
    const st = engine.decks[0].state;
    sawScratch = sawScratch || st.scratching;
    minRate = Math.min(minRate, st.rate);
  }
  check('touching the jog scratches backwards', sawScratch && minRate < -0.3, `lowest rate ${minRate.toFixed(2)}`);
  midi(0x90, 0x36, 0x00);

  midi(0x97, 0x64, 0x7f); // pad: 4-beat loop (beat loop mode)
  await wait(100);
  const loop = engine.decks[0].state.loop;
  check('4-beat loop pad', loop.active && Math.abs((loop.end - loop.start) - 4 * 60 / dj.decks[0].bpm) < 0.01, `loop ${(loop.end - loop.start).toFixed(3)} s`);
  midi(0x90, 0x4d, 0x7f); // RELOOP/EXIT
  await wait(100);
  check('RELOOP/EXIT leaves the loop', !engine.decks[0].state.loop.active);

  midi(0x90, 0x0b, 0x7f); // pause deck 1
  await wait(100);
  check('PLAY again pauses', !engine.decks[0].state.playing);

  const levels = engine.levelsNow();
  return {
    ok: checks.every((c) => c.pass),
    audioState: engine.ctx.state,
    sampleRate: engine.ctx.sampleRate,
    latencyMs: engine.latencyMs(),
    cueMode: engine.activeCueMode,
    meter: levels,
    checks,
    layout: ['#deck-1 .controls', '#deck-1 .pads', '#deck-1 .transport', '#deck-1', '#mixer', '.console', '#mixer .vfader', '.browser'].map((q) => { const e = document.querySelector(q); const r = e && e.getBoundingClientRect(); return r && `${q}: ${Math.round(r.x)},${Math.round(r.y)} ${Math.round(r.width)}x${Math.round(r.height)} display=${getComputedStyle(e).display}`; }),
  };
}
