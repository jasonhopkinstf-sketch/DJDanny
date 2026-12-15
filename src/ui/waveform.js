// Drawing the waveforms: a scrolling close-up and a whole-track overview.
// Colours follow the usual three-band look: lows blue, mids amber, highs white.

const COLORS = { low: '#1f6fe0', mid: '#e89a2c', high: '#f2f2f2' };

function fitCanvas(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const w = Math.max(1, Math.round(canvas.clientWidth * dpr));
  const h = Math.max(1, Math.round(canvas.clientHeight * dpr));
  if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  return { w, h, dpr };
}

// Scrolling close-up with the playhead in the middle.
export function drawScrolling(canvas, { waveform, position, zoom, bpm, firstBeat, tempo, hotCues, cuePoint, loop, color }) {
  const ctx = canvas.getContext('2d');
  const { w, h, dpr } = fitCanvas(canvas);
  ctx.fillStyle = '#050608';
  ctx.fillRect(0, 0, w, h);
  const mid = h / 2;
  if (!waveform) {
    ctx.fillStyle = '#333';
    ctx.font = `${12 * dpr}px Segoe UI, sans-serif`;
    ctx.fillText('No track loaded', w / 2 - 45 * dpr, mid);
    return;
  }
  const secPerPx = zoom / w;
  const t0 = position - (w / 2) * secPerPx;
  const toX = (t) => (t - t0) / secPerPx;

  // Loop region
  if (loop && loop.start != null && loop.end != null) {
    ctx.fillStyle = loop.active ? 'rgba(63,208,122,0.18)' : 'rgba(63,208,122,0.07)';
    ctx.fillRect(toX(loop.start), 0, toX(loop.end) - toX(loop.start), h);
  }

  // Beat grid
  if (bpm > 0) {
    const beat = 60 / bpm;
    let k = Math.ceil((t0 - firstBeat) / beat);
    for (let t = firstBeat + k * beat; t < t0 + zoom; t += beat, k++) {
      const x = Math.round(toX(t)) + 0.5;
      const bar = ((k % 4) + 4) % 4 === 0;
      ctx.fillStyle = bar ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.12)';
      ctx.fillRect(x, 0, bar ? 2 : 1, h);
    }
  }

  drawBands(ctx, waveform, w, h, (x) => t0 + x * secPerPx, secPerPx, 1);

  // Hot cues and the cue point
  ctx.font = `bold ${10 * dpr}px Segoe UI, sans-serif`;
  (hotCues || []).forEach((c, n) => {
    if (c == null) return;
    const x = toX(c);
    if (x < -10 || x > w + 10) return;
    ctx.fillStyle = '#8a6bff';
    ctx.fillRect(x, 0, 2 * dpr, h);
    ctx.fillRect(x, 0, 14 * dpr, 13 * dpr);
    ctx.fillStyle = '#000';
    ctx.fillText(String.fromCharCode(65 + n), x + 3 * dpr, 10 * dpr);
  });
  if (cuePoint != null) {
    const x = toX(cuePoint);
    ctx.fillStyle = '#f0a020';
    ctx.beginPath(); ctx.moveTo(x - 6 * dpr, h); ctx.lineTo(x + 6 * dpr, h); ctx.lineTo(x, h - 9 * dpr); ctx.fill();
  }

  // Playhead
  ctx.fillStyle = color || '#fff';
  ctx.fillRect(Math.round(w / 2) - dpr, 0, 2 * dpr, h);
}

// Peak of each band over the bins under one pixel.
function drawBands(ctx, wf, w, h, xToTime, secPerPx, scale) {
  const bps = wf.binsPerSecond;
  const n = wf.low.length;
  const mid = h / 2;
  const amp = (h / 2) * 0.95 * scale;
  const span = Math.max(1, Math.round(secPerPx * bps));
  for (const band of ['low', 'mid', 'high']) {
    const data = wf[band];
    ctx.fillStyle = COLORS[band];
    for (let x = 0; x < w; x++) {
      const b0 = Math.floor(xToTime(x) * bps);
      if (b0 < 0 || b0 >= n) continue;
      let v = 0;
      for (let b = b0; b < b0 + span && b < n; b++) if (data[b] > v) v = data[b];
      // Highs and mids are drawn smaller so the lows show around them.
      const k = band === 'low' ? 1 : band === 'mid' ? 0.75 : 0.5;
      const y = Math.max(1, v * amp * k);
      ctx.fillRect(x, mid - y, 1, y * 2);
    }
  }
}

// Whole track, drawn once into an image and then reused each frame.
export function renderOverviewImage(waveform, width, height) {
  const c = new OffscreenCanvas(width, height);
  const ctx = c.getContext('2d');
  if (!waveform) return c;
  const duration = waveform.low.length / waveform.binsPerSecond;
  const secPerPx = duration / width;
  drawBands(ctx, waveform, width, height, (x) => x * secPerPx, secPerPx, 1);
  return c;
}

export function drawOverview(canvas, cache, { waveform, position, duration, hotCues, loop, color }) {
  const ctx = canvas.getContext('2d');
  const { w, h, dpr } = fitCanvas(canvas);
  if (!cache.image || cache.waveform !== waveform || cache.w !== w || cache.h !== h) {
    cache.image = renderOverviewImage(waveform, w, h);
    cache.waveform = waveform; cache.w = w; cache.h = h;
  }
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(cache.image, 0, 0);
  if (!waveform || !duration) return;
  const x = (position / duration) * w;
  ctx.fillStyle = 'rgba(0,0,0,0.45)';
  ctx.fillRect(0, 0, x, h);
  if (loop && loop.active) {
    ctx.fillStyle = 'rgba(63,208,122,0.35)';
    ctx.fillRect((loop.start / duration) * w, 0, Math.max(2, ((loop.end - loop.start) / duration) * w), h);
  }
  ctx.fillStyle = '#8a6bff';
  (hotCues || []).forEach((c) => { if (c != null) ctx.fillRect((c / duration) * w, 0, 2 * dpr, 6 * dpr); });
  ctx.fillStyle = color || '#fff';
  ctx.fillRect(x - dpr, 0, 2 * dpr, h);
}
