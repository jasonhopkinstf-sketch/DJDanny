// Track sources. A source lists tracks and hands over their audio.
// Local folders are the first one; a streaming service or an AI-picked set
// would be another object with the same shape:
//
//   { id, name, async listTracks() -> [track], async getAudio(track) -> ArrayBuffer }
//
// A track is { id, sourceId, title, artist, file?, key }. `key` identifies the
// track for saved BPM, cue points and hot cues.

export class SourceRegistry {
  constructor() { this.sources = new Map(); }
  add(source) { this.sources.set(source.id, source); return source; }
  get(id) { return this.sources.get(id); }
  list() { return [...this.sources.values()]; }
}

// "Artist - Title.mp3" -> { artist, title }
export function parseFileName(name) {
  const base = name.replace(/\.[^.]+$/, '').replace(/_/g, ' ').trim();
  const m = base.match(/^(.+?)\s+[-–]\s+(.+)$/);
  if (m) return { artist: m[1].trim(), title: m[2].trim() };
  return { artist: '', title: base };
}

export class LocalFolderSource {
  constructor(bridge) {
    this.id = 'local';
    this.name = 'Music folder';
    this.bridge = bridge;
    this.folder = null;
  }

  async chooseFolder() {
    const folder = await this.bridge.chooseFolder();
    if (folder) this.folder = folder;
    return folder;
  }

  async listTracks() {
    if (!this.folder) return [];
    const files = await this.bridge.scanFolder(this.folder);
    return files.map((f) => ({
      id: `local:${f.path}`,
      sourceId: this.id,
      file: f.path,
      folder: f.folder,
      ...parseFileName(f.name),
      key: `${f.path}|${f.size}|${Math.round(f.mtime)}`,
    }));
  }

  getAudio(track) { return this.bridge.readFile(track.file); }
}
