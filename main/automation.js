// Automation hook: lets another program on this computer (a script, an AI
// helper, a phone bridge) drive the app with the same commands the controller uses.
// Off by default. Listens on 127.0.0.1 only and needs the token shown in Settings.
//
//   GET  /commands               list of commands
//   GET  /state                  decks, mixer and library state
//   POST /command  {"name": "deck.playPause", "args": {"deck": 1}}
//
// Every request must send the header  X-DJ-Token: <token>.
import http from 'node:http';
import crypto from 'node:crypto';

export function makeToken() {
  return crypto.randomBytes(24).toString('base64url');
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a || ''));
  const y = Buffer.from(String(b || ''));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
}

// execute(name, args) -> Promise<result>
export function startAutomationServer({ port, token, execute }) {
  const server = http.createServer(async (req, res) => {
    const reply = (code, body) => {
      res.writeHead(code, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    // Web pages can't use this: they would send an Origin header, and can't add our token header.
    if (req.headers.origin) return reply(403, { error: 'Browser requests are not allowed.' });
    if (!safeEqual(req.headers['x-dj-token'], token)) return reply(401, { error: 'Missing or wrong X-DJ-Token.' });
    try {
      if (req.method === 'GET' && req.url === '/commands') return reply(200, await execute('app.listCommands', {}));
      if (req.method === 'GET' && req.url === '/state') return reply(200, await execute('app.getState', {}));
      if (req.method === 'POST' && req.url === '/command') {
        let raw = '';
        for await (const chunk of req) {
          raw += chunk;
          if (raw.length > 64 * 1024) return reply(413, { error: 'Too big.' });
        }
        let body;
        try { body = JSON.parse(raw); } catch { return reply(400, { error: 'Body must be JSON.' }); }
        if (typeof body.name !== 'string') return reply(400, { error: 'Missing "name".' });
        const result = await execute(body.name, body.args && typeof body.args === 'object' ? body.args : {});
        return reply(200, { ok: true, result: result ?? null });
      }
      return reply(404, { error: 'Not found.' });
    } catch (err) {
      return reply(400, { ok: false, error: String(err && err.message || err) });
    }
  });
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });
}
