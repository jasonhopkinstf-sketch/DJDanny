// Tempo fader maths, kept separate so it can be tested.
// Fader value 0..1 as the controller reports it. With the Pioneer layout the
// bottom of the fader (value 0) is fastest; "reverse" flips that.

export const TEMPO_RANGES = [6, 10, 16, 100]; // percent either way

export function faderToTempo(value, rangePct, reverse = false) {
  const v = reverse ? 1 - value : value;
  return 1 + (rangePct / 100) * (1 - 2 * v);
}

export function tempoToFader(tempo, rangePct, reverse = false) {
  const v = (1 - (tempo - 1) / (rangePct / 100)) / 2;
  const clamped = Math.min(1, Math.max(0, v));
  return reverse ? 1 - clamped : clamped;
}

// Soft takeover: after the app changes the tempo by itself (sync), the
// physical fader is ignored until it is moved to where the app put it.
export class SoftTakeover {
  constructor() { this.waiting = false; this.target = 0.5; this.last = null; }

  release(target) { this.waiting = true; this.target = target; this.last = null; }

  // Returns true when the hardware value should be used.
  accept(value) {
    if (!this.waiting) return true;
    const crossed = this.last != null && (this.last - this.target) * (value - this.target) <= 0;
    this.last = value;
    if (crossed || Math.abs(value - this.target) < 0.03) { this.waiting = false; return true; }
    return false;
  }
}

// How far to move deck B (in its own seconds) so its beats line up with deck A.
export function phaseOffset(a, b) {
  if (!a.bpm || !b.bpm) return 0;
  const beatA = 60 / a.bpm, beatB = 60 / b.bpm;
  const fracA = (((a.position - a.firstBeat) / beatA) % 1 + 1) % 1;
  const fracB = (((b.position - b.firstBeat) / beatB) % 1 + 1) % 1;
  let diff = fracA - fracB;
  if (diff > 0.5) diff -= 1;
  if (diff < -0.5) diff += 1;
  return diff * beatB;
}
