// Logik ohne Netzwerk: aus rohen GitHub-Pfaden wird ein gemeinsamer Ordnerbaum.
export const MB = 1024 * 1024;
export const PART_SIZE = 25 * MB;
export const MAX_FILE = 500 * MB;
export const REPO_LIMIT = 2048 * MB;
export const PARTS = '.~parts';
export const KEEP = '.gitkeep';
const LINK = '.~link~';
// Verschlüsselter Admin-Bereich: ein unsichtbarer Ordner und die Datei mit dem Schlüssel.
export const ADMIN = '.admin';
export const KEY_FILE = '.admin.key';
export const isAdmin = path => path === ADMIN || path.startsWith(ADMIN + '/');

// SVG als Bild: Im <img> führt der Browser keine eingebetteten Skripte aus.
export const IMAGES = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'svg', 'bmp', 'avif'];
export const VIDEOS = ['mp4', 'm4v', 'webm', 'ogv', 'mov'];
export const AUDIOS = ['mp3', 'wav', 'ogg', 'oga', 'opus', 'm4a', 'aac', 'flac'];
const TEXTS = ['txt', 'md', 'java', 'js', 'ts', 'py', 'c', 'cpp', 'h', 'cs', 'json', 'xml', 'html', 'css', 'csv'];
// Videos und Musik lädt die Seite ganz in den Speicher, deshalb eine höhere, aber feste Grenze.
const MEDIA_LIMIT = 200 * MB;

const fold = s => s.normalize('NFC').toLowerCase();
const byName = (a, b) => a.localeCompare(b, 'de', { numeric: true });
export const baseName = path => path.slice(path.lastIndexOf('/') + 1);
export const parentOf = path => path.slice(0, Math.max(0, path.lastIndexOf('/')));
export const join = (folder, name) => (folder ? folder + '/' + name : name);
export const extension = name => (name.includes('.') ? name.split('.').pop().toLowerCase() : '');

export function toItems(repo, blobs) {
  const items = new Map();
  for (const blob of blobs) {
    if (blob.path === 'README.md') continue;
    const parent = parentOf(blob.path);
    const path = parent.endsWith(PARTS) ? parent.slice(0, -PARTS.length) : blob.path;
    if (!items.has(path)) items.set(path, { path, name: baseName(path), size: 0, repo, blobs: [] });
    const item = items.get(path);
    item.size += blob.size;
    item.blobs.push(blob);
  }
  for (const item of items.values()) item.blobs.sort((a, b) => (a.path < b.path ? -1 : 1));
  return [...items.values()];
}

// Verknüpfung: Ein Ordner, der nur die leere Datei „.~link~<Original>“ enthält, zeigt den Inhalt des Originals.
// Das Ziel steht im Dateinamen, so reicht die Dateiliste von GitHub, ohne weitere Anfragen.
export const linkPath = (folder, target) => join(folder, LINK + encodeURIComponent(target));
export function linkTarget(path) {
  const name = baseName(path);
  if (!name.startsWith(LINK)) return null;
  try {
    return decodeURIComponent(name.slice(LINK.length));
  } catch {
    return null;
  }
}
export const isWithin = (path, folder) => path === folder || path.startsWith(folder + '/');

// Map: verknüpfter Ordner → Original
export const readLinks = items => new Map(items.filter(i => linkTarget(i.path) !== null).map(i => [parentOf(i.path), linkTarget(i.path)]));

// Wo der Inhalt eines angezeigten Ordners wirklich liegt. Die Grenze fängt Verknüpfungen im Kreis ab.
export function realFolder(links, path) {
  for (let i = 0; i < 20; i++) {
    const link = [...links.keys()].filter(l => isWithin(path, l)).sort((a, b) => b.length - a.length)[0];
    if (link === undefined) break;
    path = links.get(link) + path.slice(link.length);
  }
  return path;
}
// Wo der Eintrag selbst liegt. Bei einer Verknüpfung ist das die Verknüpfung, nicht ihr Original.
export const realEntry = (links, path) => join(realFolder(links, parentOf(path)), baseName(path));

// Was die Seite zeigt: alle Dateien, dazu der Inhalt der Originale unter jeder Verknüpfung.
export function expandLinks(items, links) {
  const real = items.filter(i => linkTarget(i.path) === null);
  const out = [...real];
  const visit = (folder, target, seen) => {
    // Auch ein leeres oder verschwundenes Original bleibt als Ordner sichtbar.
    out.push({ path: join(folder, KEEP), name: KEEP, size: 0, blobs: [] });
    for (const i of real) if (i.path.startsWith(target + '/') && i.path !== join(target, KEEP))
      out.push({ ...i, path: folder + i.path.slice(target.length) });
    for (const [l, t] of links) if (isWithin(l, target) && !seen.includes(l)) visit(folder + l.slice(target.length), t, [...seen, l]);
  };
  for (const [l, t] of links) visit(l, t, [l]);
  return out;
}

export function listFolder(items, folder) {
  const prefix = folder ? folder + '/' : '';
  const folders = new Set();
  const files = [];
  for (const item of items) {
    if (!item.path.startsWith(prefix)) continue;
    const rest = item.path.slice(prefix.length);
    if (rest.includes('/')) folders.add(rest.split('/')[0]);
    else if (rest !== KEEP) files.push(item);
  }
  return { folders: [...folders].sort(byName), files: files.sort((a, b) => byName(a.name, b.name)) };
}

export function allFolders(items) {
  const folders = new Set();
  for (const item of items) for (let p = parentOf(item.path); p; p = parentOf(p)) folders.add(p);
  return [...folders].sort(byName);
}

// Alle belegten Pfade: eine Datei darf auch nicht wie ein Ordner heißen.
// Die README ganz oben gehört GitHub und zählt deshalb immer als belegt.
export const takenPaths = items => ['README.md', ...items.map(i => i.path), ...allFolders(items)];

export function search(items, query) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return items
    .filter(i => i.name !== KEEP && words.every(w => fold(i.path).includes(w)))
    .sort((a, b) => byName(a.path, b.path));
}

// Tags stehen in eckigen Klammern im Namen: „CN [AIB] [SEB]“. So überstehen sie Verschieben und Umbenennen ohne Zusatzdatei,
// und die Suche findet auch alles in einem Ordner mit Tag, weil sie den ganzen Pfad durchsucht.
const TAG = /\s*\[([^[\]\s]+)\]/g;
export const tagsOf = name => [...name.matchAll(TAG)].map(m => m[1]);
export const plainName = name => name.replace(TAG, '').trim() || name;
export function withTags(name, tags, isFile) {
  const plain = plainName(name);
  const dot = isFile ? plain.lastIndexOf('.') : -1;
  const end = dot > 0 ? dot : plain.length;
  return plain.slice(0, end) + tags.map(t => ` [${t}]`).join('') + plain.slice(end);
}

// Alle Tags, jeder einmal. Die Schreibweise, die zuerst kommt, gilt.
export function allTags(items) {
  const tags = new Map();
  for (const path of [...allFolders(items), ...items.map(i => i.path)])
    for (const tag of tagsOf(baseName(path))) if (!tags.has(fold(tag))) tags.set(fold(tag), tag);
  return [...tags.values()].sort(byName);
}

// Eingabe wie „aib, SPO 4“ wird zu ['AIB', 'SPO4'], wenn es AIB schon gibt. Leerzeichen und Klammern gehen in Tags nicht.
export function parseTags(text, known) {
  const tags = new Map();
  for (const part of text.split(/[,;]/)) {
    const tag = part.replace(/[\s[\]]/g, '');
    if (tag) tags.set(fold(tag), known.find(k => fold(k) === fold(tag)) ?? tag);
  }
  return [...tags.values()];
}

// Ordner, die ohne ihre Tags genauso heißen.
export function sameFolders(items, name) {
  const wanted = fold(plainName(name.trim()));
  return wanted ? allFolders(items).filter(f => fold(plainName(baseName(f))) === wanted) : [];
}

export function searchFolders(items, query) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return allFolders(items).filter(f => words.every(w => fold(f).includes(w)) && words.some(w => fold(baseName(f)).includes(w)));
}

export function cleanName(name) {
  const clean = name.normalize('NFC').trim();
  if (!clean || /[/\\]/.test(clean) || ['.', '..', '.git', KEEP].includes(clean.toLowerCase()) || clean.endsWith(PARTS) || clean.startsWith(LINK) || clean.toLowerCase().startsWith(ADMIN))
    throw new Error(`„${name}“ geht nicht als Name.`);
  return clean;
}

export const isTaken = (path, taken) => taken.some(t => fold(t) === fold(path));

export function uniquePath(path, taken) {
  const used = new Set(taken.map(fold));
  const name = baseName(path);
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 ? name.slice(dot) : '';
  // „Skript (2).pdf“ wird zu „Skript (3).pdf“, nicht „Skript (2) (2).pdf“. Jahreszahlen wie „(2024)“ bleiben.
  const stem = path.slice(0, path.length - ext.length).replace(/ \(\d{1,3}\)$/, '');
  let result = path;
  for (let n = 2; used.has(fold(result)); n++) result = `${stem} (${n})${ext}`;
  return result;
}

export function makeBatches(files) {
  const batches = [];
  let room = 0;
  for (const file of files) {
    if (file.size > MAX_FILE) throw new Error(`„${file.name}“ ist größer als 500 MB.`);
    if (!batches.length || file.size > room) {
      batches.push([]);
      room = MAX_FILE;
    }
    batches.at(-1).push(file);
    room -= file.size;
  }
  return batches;
}

export function previewKind(name, size) {
  const ext = extension(name);
  if (VIDEOS.includes(ext) && size <= MEDIA_LIMIT) return 'video';
  if (AUDIOS.includes(ext) && size <= MEDIA_LIMIT) return 'audio';
  if (size > PART_SIZE) return null;
  if (ext === 'pdf') return 'pdf';
  if (['docx', 'xlsx', 'pptx'].includes(ext)) return ext;
  if (IMAGES.includes(ext)) return 'image';
  return TEXTS.includes(ext) && size <= MB ? 'text' : null;
}
