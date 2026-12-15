// Runs the app end to end with two generated tracks and simulated controller input.
// Usage: node scripts/smoke.mjs   (on Linux without a screen: xvfb-run node scripts/smoke.mjs)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { makeBeatTrack } from '../test/helpers/synth.js';
import { writeWav } from './write-wav.mjs';

const require = createRequire(import.meta.url);
const electron = require('electron');
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dj-smoke-'));
const music = path.join(tmp, 'music');
fs.mkdirSync(music);
for (const [name, bpm] of [['Test Artist - Kick 128.wav', 128], ['Test Artist - Kick 124.wav', 124]]) {
  const t = makeBeatTrack({ bpm, seconds: 40, offset: 0.2 });
  writeWav(path.join(music, name), t.left, t.right, t.sampleRate);
}
const out = path.join(root, 'smoke-report.json');
const r = spawnSync(electron, [root, '--smoke-test', '--no-sandbox'], {
  stdio: 'inherit',
  env: { ...process.env, DJ_SMOKE_DIR: music, DJ_SMOKE_DATA: path.join(tmp, 'data'), DJ_SMOKE_OUT: out },
});
const report = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : null;
if (report) for (const c of report.checks || []) console.log(`${c.pass ? 'PASS' : 'FAIL'}  ${c.name}${c.detail ? `  (${c.detail})` : ''}`);
console.log(report ? `audio ${report.audioState}, ${report.sampleRate} Hz, cue mode ${report.cueMode}` : 'no report');
if (report && report.error) console.log(report.error);
process.exit(r.status ?? 1);
