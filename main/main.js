import { app, BrowserWindow, dialog, ipcMain, protocol, net, session } from 'electron';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { scanFolder, readAudioFile } from './sources/local-files.js';
import { JsonStore } from './store.js';
import { startAutomationServer, makeToken } from './automation.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const appRoot = path.join(here, '..');
const srcRoot = path.join(appRoot, 'src');
const smokeTest = process.argv.includes('--smoke-test');
if (smokeTest && process.env.DJ_SMOKE_DATA) app.setPath('userData', process.env.DJ_SMOKE_DATA);

// Serve the app's own files from app://dj/, so ES modules and the audio worklet load cleanly.
protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

let win = null;
let settings = null;
let trackInfo = null;
let automationServer = null;
const pending = new Map();
let nextId = 1;

function musicRoots() {
  return settings.get('folders') || [];
}

async function applyAutomation() {
  if (automationServer) { automationServer.close(); automationServer = null; }
  const cfg = settings.get('automation');
  if (!cfg.enabled) return;
  try {
    automationServer = await startAutomationServer({
      port: cfg.port,
      token: cfg.token,
      execute: (name, args) => new Promise((resolve, reject) => {
        if (!win) return reject(new Error('App window is closed.'));
        const id = nextId++;
        pending.set(id, { resolve, reject });
        win.webContents.send('automation:command', { id, name, args });
        setTimeout(() => { if (pending.delete(id)) reject(new Error('Timed out.')); }, 5000);
      }),
    });
  } catch (err) {
    console.error('Automation server could not start:', err.message);
  }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1500,
    height: 920,
    minWidth: 1100,
    minHeight: 700,
    backgroundColor: '#0d0f12',
    title: 'Daniel DJ',
    webPreferences: {
      preload: path.join(here, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false, // keep the audio and lights running when minimised
      additionalArguments: smokeTest ? ['--smoke-test'] : [],
    },
  });
  win.setMenuBarVisibility(false);
  win.loadURL('app://dj/index.html');
  win.on('closed', () => { win = null; });
}

app.whenReady().then(async () => {
  const data = app.getPath('userData');
  settings = new JsonStore(path.join(data, 'settings.json'), {
    folders: [],
    reverseTempo: false,
    cueMode: 'auto',
    outputDeviceId: '',
    jogTicksPerSecond: 400,
    automation: { enabled: false, port: 7531, token: '' },
  });
  if (!settings.get('automation').token) settings.set('automation', { ...settings.get('automation'), token: makeToken() });
  trackInfo = new JsonStore(path.join(data, 'tracks.json'), {});

  protocol.handle('app', (req) => {
    const url = new URL(req.url);
    const file = path.normalize(path.join(srcRoot, decodeURIComponent(url.pathname)));
    if (!file.startsWith(srcRoot + path.sep)) return new Response('Not found', { status: 404 });
    return net.fetch(pathToFileURL(file).toString());
  });

  // MIDI (with the controller's system messages) and choosing the audio output are the only permissions the app needs.
  const allowed = new Set(['midi', 'midiSysex', 'speaker-selection', 'media']);
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) => cb(allowed.has(permission)));
  session.defaultSession.setPermissionCheckHandler((_wc, permission) => allowed.has(permission));

  ipcMain.handle('library:chooseFolder', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Choose your music folder', properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    const folder = r.filePaths[0];
    settings.set('folders', [folder]);
    return folder;
  });
  ipcMain.handle('library:scan', async (_e, folder) => {
    if (!musicRoots().includes(folder)) throw new Error('Choose the folder first.');
    return scanFolder(folder);
  });
  ipcMain.handle('library:read', (_e, file) => readAudioFile(musicRoots(), file));
  ipcMain.handle('cache:get', (_e, key) => trackInfo.get(String(key)) || null);
  ipcMain.handle('cache:set', (_e, key, value) => { trackInfo.set(String(key), value); return true; });
  ipcMain.handle('settings:get', () => settings.data);
  ipcMain.handle('settings:set', async (_e, patch) => {
    const allowedKeys = ['reverseTempo', 'cueMode', 'outputDeviceId', 'jogTicksPerSecond', 'automation'];
    for (const [k, v] of Object.entries(patch || {})) {
      if (!allowedKeys.includes(k)) continue;
      if (k === 'automation') {
        const cur = settings.get('automation');
        settings.set('automation', { ...cur, enabled: !!v.enabled, port: Number(v.port) || cur.port });
        await applyAutomation();
      } else settings.set(k, v);
    }
    return settings.data;
  });
  ipcMain.on('automation:result', (_e, { id, ok, result, error }) => {
    const p = pending.get(id);
    if (!p) return;
    pending.delete(id);
    ok ? p.resolve(result) : p.reject(new Error(error));
  });

  if (smokeTest) {
    // The smoke test plays a generated track; allow its temp folder.
    const dir = process.env.DJ_SMOKE_DIR;
    if (dir) settings.data.folders = [dir];
    ipcMain.on('smoke:done', async (_e, report) => {
      const out = process.env.DJ_SMOKE_OUT || path.join(appRoot, 'smoke-report.json');
      try {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(out.replace(/\.json$/, '.png'), img.toPNG());
      } catch (err) { report.screenshotError = String(err); }
      fs.writeFileSync(out, JSON.stringify(report, null, 2));
      app.exit(report.ok ? 0 : 1);
    });
    setTimeout(() => { console.error('Smoke test timed out'); app.exit(2); }, 60000);
  }

  createWindow();
  await applyAutomation();
});

app.on('window-all-closed', () => {
  if (settings) settings.saveNow();
  if (trackInfo) trackInfo.saveNow();
  app.quit();
});
