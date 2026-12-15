// Screen parts: knobs, deck panels, the mixer and the track list.
import { formatTime } from '../core/util.js';
import { BEAT_LOOP_SIZES } from '../controllers/ddj-flx4.js';

const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v);
  }
  for (const k of kids) e.append(k);
  return e;
};

// A rotary knob: drag up/down, mouse wheel, double-click to centre.
export function knob(label, initial, onInput, { def = 0.5 } = {}) {
  const root = el('div', { class: 'knob', title: `${label} (double-click to reset)` });
  root.innerHTML = `<svg viewBox="0 0 40 40"><circle cx="20" cy="20" r="15" fill="#0a0c0f" stroke="#333" stroke-width="2"/>
    <path class="arc" fill="none" stroke="#5aa0ff" stroke-width="3" stroke-linecap="round"/>
    <line class="ptr" x1="20" y1="20" x2="20" y2="7" stroke="#e6e8eb" stroke-width="2" stroke-linecap="round"/></svg>`;
  root.append(el('div', { class: 'lbl' }, label));
  let value = initial;
  const arc = root.querySelector('.arc'), ptr = root.querySelector('.ptr');
  const draw = () => {
    const a = -135 + value * 270;
    ptr.setAttribute('transform', `rotate(${a} 20 20)`);
    const polar = (deg) => { const r = (deg - 90) * Math.PI / 180; return [20 + 15 * Math.cos(r), 20 + 15 * Math.sin(r)]; };
    const from = def === 0 ? -135 : 0;
    const [x1, y1] = polar(Math.min(from, a)), [x2, y2] = polar(Math.max(from, a));
    const large = Math.abs(a - from) > 180 ? 1 : 0;
    arc.setAttribute('d', `M ${x1} ${y1} A 15 15 0 ${large} 1 ${x2} ${y2}`);
  };
  const set = (v, notify = true) => { value = Math.min(1, Math.max(0, v)); draw(); if (notify) onInput(value); };
  root.addEventListener('pointerdown', (e) => {
    root.setPointerCapture(e.pointerId);
    const y0 = e.clientY, v0 = value;
    const move = (ev) => set(v0 + (y0 - ev.clientY) / 180);
    const up = () => { root.removeEventListener('pointermove', move); root.removeEventListener('pointerup', up); };
    root.addEventListener('pointermove', move);
    root.addEventListener('pointerup', up);
  });
  root.addEventListener('wheel', (e) => { e.preventDefault(); set(value - Math.sign(e.deltaY) * 0.03); }, { passive: false });
  root.addEventListener('dblclick', () => set(def));
  draw();
  return { root, set: (v) => set(v, false) };
}

function vfader(cls, initial, onInput) {
  const input = el('input', { type: 'range', class: `vfader ${cls}`, min: '0', max: '1', step: '0.001' });
  input.value = initial;
  input.addEventListener('input', () => onInput(Number(input.value)));
  return input;
}

export function buildDeck(container, n, dj) {
  const run = (name, args = {}) => dj.run(name, { deck: n, ...args }, 'screen');
  const title = el('div', { class: 'title' }, '—');
  const artist = el('div', { class: 'artist' }, '');
  const overview = el('canvas', { class: 'overview' });
  const time = el('span', { class: 'big' }, '00:00.0');
  const remain = el('span', { class: 'muted' }, '-00:00.0');
  const bpm = el('span', { class: 'bpm' }, '---.--');
  const msg = el('div', { class: 'msg' });
  const cue = el('button', { class: 'btn-cue' }, 'CUE');
  cue.addEventListener('pointerdown', () => run('deck.cueDown'));
  cue.addEventListener('pointerup', () => run('deck.cueUp'));
  cue.addEventListener('pointerleave', (e) => { if (e.buttons) run('deck.cueUp'); });
  const play = el('button', { class: 'btn-play', onclick: () => run('deck.playPause') }, '▶ ❚❚');
  const pads = el('div', { class: 'pads' });
  const padBtns = [];
  for (let i = 0; i < 8; i++) {
    const b = el('button', { title: 'Hot cue: click to set or jump, right-click to delete' }, String.fromCharCode(65 + i));
    b.addEventListener('click', () => run('deck.hotCue', { n: i }));
    b.addEventListener('contextmenu', (e) => { e.preventDefault(); run('deck.clearHotCue', { n: i }); });
    pads.append(b); padBtns.push(b);
  }
  const sync = el('button', { onclick: () => run('deck.sync') }, 'SYNC');
  const loopBtns = [
    el('button', { onclick: () => run('deck.loopIn') }, 'IN'),
    el('button', { onclick: () => run('deck.loopOut') }, 'OUT'),
    el('button', { onclick: () => run('deck.reloopExit') }, 'EXIT'),
    el('button', { onclick: () => run('deck.beatLoop', { beats: 4 }) }, '4 BEAT'),
    el('button', { onclick: () => run('deck.resizeLoop', { factor: 0.5 }) }, '½'),
    el('button', { onclick: () => run('deck.resizeLoop', { factor: 2 }) }, '×2'),
  ];
  const range = el('button', { onclick: () => run('deck.cycleTempoRange'), title: 'Tempo range' }, '±10%');
  const pct = el('div', { class: 'pct' }, '0.00%');
  const tempo = vfader('tempo-fader', 0.5, (v) => run('deck.setTempoFader', { value: v }));
  tempo.title = 'Tempo (double-click to reset)';
  tempo.addEventListener('dblclick', () => run('deck.setTempoFader', { value: 0.5 }));

  overview.addEventListener('click', (e) => {
    const s = dj.getState().decks[n - 1];
    if (!s.duration) return;
    const r = overview.getBoundingClientRect();
    run('deck.seek', { seconds: ((e.clientX - r.left) / r.width) * s.duration });
  });

  // Drop a track from the list onto a deck to load it.
  container.addEventListener('dragover', (e) => e.preventDefault());
  container.addEventListener('drop', (e) => {
    e.preventDefault();
    const id = e.dataTransfer.getData('text/x-track');
    if (id) run('deck.load', { trackId: id });
  });

  container.append(
    el('div', { class: 'info' }, el('span', { class: 'num' }, String(n)), el('div', { style: 'min-width:0' }, title, artist)),
    overview,
    el('div', { class: 'readout' }, time, remain, bpm),
    el('div', { class: 'controls' },
      el('div', { class: 'transport' }, cue, play),
      el('div', {}, msg, pads, el('div', { class: 'row', style: 'margin-top:6px' }, sync, ...loopBtns))),
    el('div', { class: 'tempo' }, range, tempo, pct),
  );

  const overviewCache = {};
  return {
    overview, overviewCache,
    update(meta, s, position) {
      title.textContent = meta.track ? meta.track.title : '—';
      artist.textContent = meta.track ? meta.track.artist : 'Drag a track here, or press LOAD';
      msg.textContent = meta.message || '';
      time.textContent = formatTime(position);
      remain.textContent = `-${formatTime((s.duration || 0) - position)}`;
      const eff = meta.bpm ? meta.bpm * meta.tempo : 0;
      bpm.textContent = eff ? eff.toFixed(2) : '---.--';
      bpm.title = meta.bpm ? `Track BPM ${meta.bpm}` : 'BPM not detected';
      pct.textContent = `${meta.tempo >= 1 ? '+' : ''}${((meta.tempo - 1) * 100).toFixed(2)}%`;
      range.textContent = meta.rangePct === 100 ? 'WIDE' : `±${meta.rangePct}%`;
      if (document.activeElement !== tempo) tempo.value = meta.fader;
      play.classList.toggle('lit', !!s.playing && !s.previewing);
      cue.classList.toggle('lit', !!s.loaded && (!s.playing || s.previewing));
      sync.classList.toggle('on', meta.synced);
      const loopOn = s.loop && s.loop.active;
      loopBtns.slice(0, 3).forEach((b) => b.classList.toggle('on', !!loopOn));
      (s.hotCues || []).forEach((c, i) => padBtns[i].classList.toggle('set', c != null));
    },
  };
}

export function buildMixer(container, dj) {
  const strips = [1, 2].map((ch) => {
    const run = (name, args) => dj.run(name, { ch, ...args }, 'screen');
    const m = dj.mixer.ch[ch - 1];
    const k = {
      trim: knob('TRIM', m.trim, (v) => run('mixer.trim', { value: v })),
      high: knob('HI', m.high, (v) => run('mixer.eq', { band: 'high', value: v })),
      mid: knob('MID', m.mid, (v) => run('mixer.eq', { band: 'mid', value: v })),
      low: knob('LOW', m.low, (v) => run('mixer.eq', { band: 'low', value: v })),
      filter: knob('FILTER', m.filter, (v) => run('mixer.filter', { value: v })),
    };
    const hp = el('button', { class: 'btn-hp', onclick: () => run('mixer.toggleCue', {}) }, '🎧 CUE');
    const fader = vfader('', m.volume, (v) => run('mixer.volume', { value: v }));
    fader.style.height = '120px';
    const strip = el('div', { class: 'strip' }, k.trim.root, k.high.root, k.mid.root, k.low.root, k.filter.root, hp, fader);
    return { strip, k, hp, fader, ch };
  });
  const meterBars = [0, 1].map(() => el('i'));
  const meters = el('div', { class: 'meters' },
    el('div', { style: 'display:flex;gap:4px' }, el('div', { class: 'meter' }, meterBars[0]), el('div', { class: 'meter' }, meterBars[1])),
    knob('MASTER', dj.mixer.master, (v) => dj.run('mixer.master', { value: v }, 'screen'), { def: 0.8 }).root);
  const headMix = knob('HP MIX', dj.mixer.headMix, (v) => dj.run('mixer.headMix', { value: v }, 'screen'));
  const xf = el('input', { type: 'range', class: 'xf', min: '0', max: '1', step: '0.001', title: 'Crossfader (double-click to centre)' });
  xf.value = dj.mixer.crossfader;
  xf.addEventListener('input', () => dj.run('mixer.crossfader', { value: Number(xf.value) }, 'screen'));
  xf.addEventListener('dblclick', () => dj.run('mixer.crossfader', { value: 0.5 }, 'screen'));
  container.append(strips[0].strip, meters, strips[1].strip, el('div', { class: 'bottom' }, headMix.root, xf));
  return {
    update(levels) {
      strips.forEach((s) => {
        const m = dj.mixer.ch[s.ch - 1];
        for (const key of Object.keys(s.k)) s.k[key].set(m[key]);
        s.hp.classList.toggle('on', m.cue);
        if (document.activeElement !== s.fader) s.fader.value = m.volume;
      });
      headMix.set(dj.mixer.headMix);
      if (document.activeElement !== xf) xf.value = dj.mixer.crossfader;
      if (levels) levels.decks.forEach((v, i) => { meterBars[i].style.height = `${Math.min(100, v * 100)}%`; });
    },
  };
}

export function buildLibrary(table, wrap, dj) {
  const tbody = table.querySelector('tbody');
  let rendered = null;
  const render = () => {
    const { view, selected } = dj.library;
    const loaded = dj.decks.map((d) => d.track && d.track.id);
    if (rendered !== view) {
      tbody.textContent = '';
      const frag = document.createDocumentFragment();
      view.forEach((t, i) => {
        const tr = el('tr', { draggable: 'true' },
          el('td', { class: 'num' }, String(i + 1)), el('td', {}, t.title), el('td', {}, t.artist),
          el('td', { class: 'num' }, t.bpm ? Number(t.bpm).toFixed(1) : ''), el('td', { class: 'muted' }, t.folder || ''));
        tr.addEventListener('click', () => dj.run('library.select', { index: i }, 'screen'));
        tr.addEventListener('dblclick', () => {
          dj.run('library.select', { index: i }, 'screen');
          const free = dj.decks.findIndex((d, k) => !(dj.engine.decks[k].state || {}).playing);
          dj.run('library.loadSelected', { deck: free >= 0 ? free + 1 : 1 }, 'screen');
        });
        tr.addEventListener('dragstart', (e) => e.dataTransfer.setData('text/x-track', t.id));
        frag.append(tr);
      });
      tbody.append(frag);
      rendered = view;
    }
    [...tbody.children].forEach((tr, i) => {
      const t = view[i];
      tr.classList.toggle('sel', i === selected);
      tr.classList.toggle('on-1', loaded[0] === t.id);
      tr.classList.toggle('on-2', loaded[1] === t.id);
      if (t.bpm && !tr.children[3].textContent) tr.children[3].textContent = Number(t.bpm).toFixed(1);
    });
    const row = tbody.children[selected];
    if (row) {
      const top = row.offsetTop - 24, bottom = row.offsetTop + row.offsetHeight;
      if (top < wrap.scrollTop) wrap.scrollTop = top;
      else if (bottom > wrap.scrollTop + wrap.clientHeight) wrap.scrollTop = bottom - wrap.clientHeight;
    }
  };
  return { render };
}

// Which beat-loop size is active, for the pad lights.
export function loopBeats(meta, s) {
  if (!s || !s.loop || !s.loop.active || !meta.bpm) return null;
  const beats = (s.loop.end - s.loop.start) / (60 / meta.bpm);
  return BEAT_LOOP_SIZES.find((b) => Math.abs(b - beats) < 0.01) ?? null;
}
