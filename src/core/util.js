export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const lerp = (a, b, t) => a + (b - a) * t;
export const dbToGain = (db) => Math.pow(10, db / 20);

export function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) seconds = 0;
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  const t = Math.floor((seconds * 10) % 10);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${t}`;
}

// Knob value 0..1 with 0.5 as centre -> dB. Bottom of the knob is a full cut.
export function knobToDb(v, minDb, maxDb) {
  if (v <= 0.001) return -96;
  if (v < 0.5) return lerp(minDb, 0, v / 0.5);
  return lerp(0, maxDb, (v - 0.5) / 0.5);
}

// Crossfader position 0 (left) .. 1 (right). Both decks are at full level in the middle.
export function crossfaderGains(x) {
  x = clamp(x, 0, 1);
  const a = x <= 0.5 ? 1 : Math.cos((x - 0.5) * Math.PI);
  const b = x >= 0.5 ? 1 : Math.cos((0.5 - x) * Math.PI);
  return [a, b];
}

// Channel fader 0..1 -> gain, with a curve that feels like a real mixer.
export const faderGain = (v) => Math.pow(clamp(v, 0, 1), 2);
