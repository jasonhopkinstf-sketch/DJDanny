import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { startAutomationServer } from '../main/automation.js';
import { scanFolder, isInside, readAudioFile } from '../main/sources/local-files.js';

test('automation server needs the token and refuses browsers', async () => {
  const calls = [];
  const server = await startAutomationServer({ port: 0, token: 'test-token-only', execute: async (n, a) => { calls.push([n, a]); return { done: true }; } });
  const { port } = server.address();
  const url = `http://127.0.0.1:${port}`;
  try {
    assert.equal((await fetch(`${url}/state`)).status, 401);
    assert.equal((await fetch(`${url}/state`, { headers: { 'X-DJ-Token': 'test-token-only', Origin: 'https://example.com' } })).status, 403);
    const ok = await fetch(`${url}/command`, { method: 'POST', headers: { 'X-DJ-Token': 'test-token-only' }, body: JSON.stringify({ name: 'deck.playPause', args: { deck: 1 } }) });
    assert.equal(ok.status, 200);
    assert.deepEqual(calls, [['deck.playPause', { deck: 1 }]]);
  } finally {
    server.close();
  }
});

test('local folder lists audio and only reads inside chosen folders', async () => {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'dj-test-'));
  await fs.mkdir(path.join(root, 'House'));
  await fs.writeFile(path.join(root, 'House', 'A - B.mp3'), 'x');
  await fs.writeFile(path.join(root, 'notes.txt'), 'x');
  const files = await scanFolder(root);
  assert.equal(files.length, 1);
  assert.equal(files[0].folder, 'House');
  assert.ok(isInside(root, files[0].path));
  assert.ok(!isInside(root, path.join(root, '..', 'x.mp3')));
  await assert.rejects(readAudioFile([root], path.join(os.tmpdir(), 'elsewhere.mp3')));
  await assert.rejects(readAudioFile([root], path.join(root, 'notes.txt')));
  const buf = await readAudioFile([root], files[0].path);
  assert.equal(buf.byteLength, 1);
  await fs.rm(root, { recursive: true });
});
