// Local music folder: lists audio files under a folder and reads them.
import fs from 'node:fs/promises';
import path from 'node:path';

export const AUDIO_EXTENSIONS = new Set(['.mp3', '.wav', '.flac', '.m4a', '.aac', '.ogg', '.opus', '.aif', '.aiff']);
const MAX_FILES = 20000;

export async function scanFolder(root) {
  const found = [];
  async function walk(dir, depth) {
    if (depth > 12 || found.length >= MAX_FILES) return;
    let entries;
    try { entries = await fs.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const full = path.join(dir, e.name);
      if (e.isDirectory()) await walk(full, depth + 1);
      else if (e.isFile() && AUDIO_EXTENSIONS.has(path.extname(e.name).toLowerCase())) {
        try {
          const st = await fs.stat(full);
          found.push({ path: full, name: e.name, folder: path.relative(root, dir), size: st.size, mtime: st.mtimeMs });
        } catch { /* file vanished */ }
      }
    }
  }
  await walk(root, 0);
  found.sort((a, b) => a.name.localeCompare(b.name));
  return found;
}

// Only read files inside a folder the person picked, so the page can't ask for anything else.
export function isInside(root, file) {
  const rel = path.relative(path.resolve(root), path.resolve(file));
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

export async function readAudioFile(roots, file) {
  if (!roots.some((r) => isInside(r, file))) throw new Error('That file is outside your music folders.');
  if (!AUDIO_EXTENSIONS.has(path.extname(file).toLowerCase())) throw new Error('Not an audio file.');
  const buf = await fs.readFile(file);
  return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
}
