// AudioWorklet that plays one deck. The deck logic lives in deck-core.js.
import { DeckCore, applyDeckMessage } from './deck-core.js';

class DeckProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.core = new DeckCore(sampleRate);
    this.blocks = 0;
    this.port.onmessage = (e) => {
      applyDeckMessage(this.core, e.data);
      this.report();
    };
  }

  report() {
    this.port.postMessage({ type: 'state', time: currentTime, state: this.core.snapshot() });
  }

  process(_inputs, outputs) {
    const out = outputs[0];
    const L = out[0];
    const R = out[1] || out[0];
    this.core.render(L, R, L.length);
    // About 60 reports a second is enough for smooth waveforms.
    if (++this.blocks % 6 === 0) this.report();
    return true;
  }
}

registerProcessor('deck-processor', DeckProcessor);
