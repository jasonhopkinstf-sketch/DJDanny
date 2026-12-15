// Finds a supported controller, keeps talking to it, and reconnects by itself
// when it is unplugged and plugged back in.
import { findMapping } from './registry.js';

export class MidiManager {
  // run(command, args): sends a command to the app.
  // onStatus({ state: 'connected'|'searching'|'unavailable', name }): connection changes.
  // onRaw(data, portName): every incoming message, for the MIDI monitor.
  constructor({ run, onStatus = () => {}, onRaw = () => {} }) {
    this.run = run;
    this.onStatus = onStatus;
    this.onRaw = onRaw;
    this.access = null;
    this.active = null; // { input, output, def, mapping, timer }
  }

  async start(requestAccess = () => navigator.requestMIDIAccess({ sysex: true })) {
    try {
      this.access = await requestAccess();
    } catch (err) {
      this.onStatus({ state: 'unavailable', name: null, error: String(err) });
      return;
    }
    this.access.onstatechange = () => this.scan();
    this.scan();
  }

  scan() {
    if (!this.access) return;
    const inputs = [...this.access.inputs.values()];
    const outputs = [...this.access.outputs.values()];

    // Still connected to the same controller? Nothing to do.
    if (this.active) {
      const stillThere = this.active.input.state === 'connected' && inputs.includes(this.active.input);
      if (stillThere) return;
      this.disconnect();
    }

    for (const input of inputs) {
      if (input.state !== 'connected') continue;
      const def = findMapping(input.name);
      if (!def) continue;
      const output = outputs.find((o) => o.state === 'connected' && def.matches(o.name)) || null;
      this.connect(input, output, def);
      return;
    }
    this.onStatus({ state: 'searching', name: null });
  }

  connect(input, output, def) {
    const send = (bytes) => { try { output && output.send(bytes); } catch { /* unplugged mid-send */ } };
    const mapping = def.create({ run: (name, args) => this.runSafe(name, args), send });
    input.onmidimessage = (e) => {
      this.onRaw(e.data, input.name);
      mapping.onMessage(e.data);
    };
    let timer = null;
    if (def.keepAlive && output) {
      const ping = () => { try { output.send(def.keepAlive.sysex); } catch { /* ignore */ } };
      ping();
      timer = setInterval(ping, def.keepAlive.intervalMs);
    }
    this.active = { input, output, def, mapping, timer };
    this.onStatus({ state: 'connected', name: def.name });
  }

  runSafe(name, args) {
    try { this.run(name, args); } catch (err) { console.warn('Controller command failed', name, err); }
  }

  disconnect() {
    if (!this.active) return;
    const { input, timer } = this.active;
    if (timer) clearInterval(timer);
    try { input.onmidimessage = null; } catch { /* ignore */ }
    this.active = null;
  }

  updateLights(state) {
    if (this.active && this.active.mapping.updateLights) this.active.mapping.updateLights(state);
  }

  // Pretend a message came from the controller (tests and the on-screen simulator).
  simulate(data) {
    if (this.active) this.active.mapping.onMessage(data);
  }
}
