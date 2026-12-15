// Command bus: every action in the app is a named command.
// The UI, the controller mapping, keyboard shortcuts and the automation API
// all go through here, so a new input (another controller, an AI, a remote)
// only has to send commands.

export class CommandBus {
  constructor() {
    this.handlers = new Map();
    this.listeners = new Set();
  }

  register(name, description, handler) {
    if (this.handlers.has(name)) throw new Error(`Command already registered: ${name}`);
    this.handlers.set(name, { description, handler });
  }

  has(name) {
    return this.handlers.has(name);
  }

  list() {
    return [...this.handlers.entries()].map(([name, h]) => ({ name, description: h.description }));
  }

  run(name, args = {}, source = 'app') {
    const entry = this.handlers.get(name);
    if (!entry) throw new Error(`Unknown command: ${name}`);
    const result = entry.handler(args);
    for (const l of this.listeners) l({ name, args, source });
    return result;
  }

  onCommand(listener) {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }
}
