// Oberfläche: links der Ordnerbaum, in der Mitte Tabs (auch nebeneinander), rechts Aktionen und Dateitypen.
// Dateinamen und Inhalte kommen nur als Text in die Seite, nie als HTML:
// fremdes HTML könnte sonst den Schlüssel aus dem Link auslesen.
import { ADMIN, AUDIOS, IMAGES, KEEP, KEY_FILE, MB, VIDEOS, allFolders, allTags, baseName, cleanName, expandLinks, extension, isAdmin, isWithin, join, linkTarget, listFolder, parentOf, parseTags, plainName, previewKind, readLinks, realEntry, realFolder, sameFolders, search, searchFolders, tagsOf, uniquePath, withTags } from './tree.js';
import { parseMarkdown } from './markdown.js';
import { parseDocx } from './docx.js';
import { parsePptx, parseXlsx } from './office.js';
import { createKeyFile, unlock } from './lock.js';
import { makeZip } from './zip.js';

const ICONS = {
  folder: 'M3 6h6l2 2h10v11H3z',
  linked: 'M3 6h6l2 2h10v11H3zM9 16l5-5M10.5 11H14v3.5',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4',
  pdf: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6',
  word: 'M6 3h8l4 4v14H6zM14 3v4h4M8.5 11l1.5 6 2-4.5 2 4.5 1.5-6',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 4M15 9h.01',
  code: 'M8 7l-5 5 5 5M16 7l5 5-5 5M14 5l-4 14',
  archive: 'M5 9h14v11H5zM3 4h18v5H3zM10 13h4',
  sheet: 'M4 4h16v16H4zM4 9h16M4 14h16M10 4v16',
  slides: 'M3 4h18v12H3zM12 16v4M8 20h8',
  media: 'M7 4l13 8-13 8z',
  chevron: 'M9 6l6 6-6 6',
  expand: 'M7 7l5 5 5-5M7 13l5 5 5-5',
  collapse: 'M7 11l5-5 5 5M7 17l5-5 5 5',
  menu: 'M4 7h16M4 12h16M4 17h16',
  lock: 'M6 11h12v10H6zM8 11V7a4 4 0 0 1 8 0v4',
  add: 'M3 6h6l2 2h10v11H3zM12 11v5M9.5 13.5h5',
  upload: 'M12 16V5M7 9l5-5 5 5M5 20h14',
  download: 'M12 4v11M7 11l5 5 5-5M5 20h14',
  rename: 'M4 20l1-4L16 5l3 3L8 19zM14 7l3 3',
  move: 'M4 12h14M13 7l5 5-5 5M21 5v14',
  remove: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  plus: 'M12 5v14M5 12h14',
  close: 'M6 6l12 12M18 6L6 18',
  tag: 'M4 4h8l8 8-8 8-8-8zM8 8h.01',
  split: 'M4 4h16v16H4zM12 4v16',
  check: 'M5 12l5 5 9-10',
  history: 'M4 12a8 8 0 1 0 3-6.2M4 4v4h4M12 8v4l3 2',
};
const MIME = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif', mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm',
  ogv: 'video/ogg', mov: 'video/quicktime', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg',
  opus: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac',
};
const FILE_ICONS = {
  pdf: ['pdf'],
  word: ['docx', 'doc', 'odt', 'rtf'],
  sheet: ['xlsx', 'xls', 'ods', 'csv'],
  slides: ['pptx', 'ppt', 'odp'],
  image: IMAGES,
  media: [...VIDEOS, ...AUDIOS],
  code: ['java', 'js', 'ts', 'py', 'c', 'cpp', 'h', 'cs', 'json', 'xml', 'html', 'css'],
  archive: ['zip', 'rar', '7z', 'tar', 'gz', 'jar'],
};
const MAX_GROUPS = 6;
// Eine ZIP entsteht im Arbeitsspeicher des Browsers, und jede Datei kostet eine Anfrage (5.000 pro Stunde für alle zusammen).
const ZIP_FILES = 1000;
const ZIP_SIZE = 1024 * MB;
const FEW_FOLDERS = 8; // so viele Ordner stehen höchstens vor den Dateien, der Rest klappt auf
const PERIODS = { 0: 'Egal wann', 7: 'Letzte 7 Tage', 30: 'Letzte 30 Tage', 365: 'Letztes Jahr' };
// Eigene Vorschauen für Office-Dateien: Leser, Aussehen, was fehlt, womit man das Original öffnet.
const OFFICE = {
  docx: [parseDocx, 'paper', 'Schriftarten, genaue Seitenumbrüche, Kopf- und Fußzeilen', 'Word, LibreOffice oder Google Docs'],
  xlsx: [parseXlsx, 'sheet-view', 'Formeln, Zahlenformate (Datum erscheint als Zahl), Farben und Diagramme', 'Excel, LibreOffice oder Google Tabellen'],
  pptx: [parsePptx, 'slides-view', 'Anordnung, Farben, Formen und Animationen', 'PowerPoint, LibreOffice oder Google Präsentationen'],
};

function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key in node) node[key] = value;
    else node.setAttribute(key, value);
  }
  node.append(...children);
  return node;
}

function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icon ' + name);
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', ICONS[name]);
  svg.append(path);
  return svg;
}

const button = (name, label, props) => el('button', { type: 'button', ...props }, icon(name), el('span', { textContent: label }));
const iconButton = (name, label, props) => el('button', { type: 'button', title: label, 'aria-label': label, ...props }, icon(name));
const note = (text, ...more) => el('div', { className: 'note' }, el('p', { textContent: text }), ...more);
const iconFor = ext => Object.keys(FILE_ICONS).find(k => FILE_ICONS[k].includes(ext)) ?? 'file';
const typeLabel = ext => (ext ? ext.toUpperCase() : 'Ohne Endung');
const countFiles = n => `${n} ${n === 1 ? 'Datei' : 'Dateien'}`;
const contents = ({ folders, files }) => [folders.length && `${folders.length} Ordner`, files.length && countFiles(files.length)].filter(Boolean).join(' · ') || 'leer';
// Der unsichtbare Ordner .admin heißt auf der Seite „Admin“.
const pretty = path => path.replace(/^\.admin(?=\/|$)/, 'Admin');
// Name ohne Tags, die Tags dahinter als kleine Schilder.
const named = name => [el('span', { textContent: plainName(name) }), ...tagsOf(name).map(t => el('b', { className: 'tag', textContent: t }))];
const label = path => baseName(pretty(path));
const route = path => (path ? pretty(path).replaceAll('/', ' › ') : 'Alle Bereiche');
const atMost = (list, n) => (list.length > n ? [...list.slice(0, n), `und ${list.length - n} weitere`] : list);
// Jedes verschlüsselte Teil ist 28 Byte größer (Zufallswert und Prüfsumme).
const realSize = item => item.size - (isAdmin(item.path) ? 28 * item.blobs.length : 0);
const passwordField = (name, autocomplete) => el('input', { type: 'password', required: true, autocomplete, 'aria-label': name });
const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

const formatDate = (time, withTime) => (time ? new Date(time).toLocaleString('de', { dateStyle: 'medium', ...(withTime ? { timeStyle: 'short' } : {}) }) : '');

function formatSize(bytes) {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < MB) return Math.round(bytes / 1024) + ' KB';
  return (bytes / MB).toLocaleString('de', { maximumFractionDigits: 1 }) + ' MB';
}

const fromMarkdown = n => (typeof n === 'string' ? n
  : el(n.tag, n.tag === 'a' ? { href: n.props.href, target: '_blank', rel: 'noopener noreferrer' } : n.props, ...n.children.map(fromMarkdown)));

// Tauscht den Inhalt aus und behält den Tastaturfokus auf demselben Eintrag.
function swap(box, ...nodes) {
  const key = box.contains(document.activeElement) ? document.activeElement.getAttribute('data-key') : null;
  box.replaceChildren(...nodes);
  if (key !== null) [...box.querySelectorAll('[data-key]')].find(n => n.getAttribute('data-key') === key)?.focus();
}

// Ziehgriff: meldet die Mausposition, solange gezogen wird. Pointer-Capture, damit ein PDF darunter die Maus nicht schluckt.
function dragHandle(node, onMove) {
  node.onpointerdown = event => {
    event.preventDefault();
    node.setPointerCapture(event.pointerId);
    node.onpointermove = onMove;
  };
  node.onpointerup = () => (node.onpointermove = null);
  return node;
}

export function startApp(client, root) {
  let all = null; // alles von GitHub
  let items = null; // davon sichtbar: ohne Passwort nichts aus dem Admin-Bereich
  let links = new Map(); // verknüpfte Ordner → Original
  let lock = null; // offener Admin-Bereich
  let keySha = null; // Stand der Schlüsseldatei beim Öffnen
  let path = ''; // was im gewählten Tab offen ist: Ordner oder Datei
  const types = new Set(); // gewählte Dateitypen, leer = alle
  let sort = { by: 'name', down: false };
  let searching = false;
  let searchIn = ''; // Suche nur in diesem Ordner
  let period = 0; // Suche nur in Dateien der letzten n Tage, 0 = alle
  let dates = new Map(); // letzte Änderung je Pfad, kommt nach der Liste
  const unfolded = new Set(); // Ordner, deren viele Unterordner ganz zu sehen sind
  let deep = false; // Dateitypen auch aus Unterordnern
  let busy = false;
  let sayTimer;
  let nextId = 1;
  // Ansichten liegen in einem Baum wie in VS Code: Eine Teilung ist eine Reihe (nebeneinander) oder eine Spalte
  // (untereinander), ihre Kinder sind Ansichten oder weitere Teilungen. Eine Ansicht hat Tabs, ein Tab zeigt einen Ordner oder eine Datei.
  const newGroup = () => ({ tabs: [], active: null, size: 1 });
  let layout = { ...newGroup(), tabs: [{ id: 0, path: '' }], active: 0 };
  let focus = layout; // gewählte Ansicht
  const views = new Map(); // Vorschau je Tab
  const expanded = new Set();
  const asText = new Set(); // Dateien, die jemand als Text sehen wollte
  const selected = new Set();
  let anchor = null; // Ausgangspunkt für Umschalt-Klick

  const menuButton = el('button', { type: 'button', className: 'menu', 'aria-label': 'Ordner anzeigen', 'aria-expanded': 'false', 'aria-controls': 'tree', onclick: () => (innerWidth > 704 ? treeWidth(288) : showMenu(!menuOpen())) }, icon('menu'));
  const searchBox = el('input', { type: 'search', placeholder: 'Suchen', 'aria-label': 'Dateien suchen' });
  const picker = el('input', { type: 'file', multiple: true, hidden: true });
  const uploadButton = button('upload', 'Hochladen', { className: 'primary', onclick: () => picker.click() });
  const folderButton = button('add', 'Neuer Ordner', { className: 'new', 'aria-label': 'Neuer Ordner', onclick: newFolder });
  const historyButton = iconButton('history', 'Verlauf und Gelöschtes', { className: 'admin', onclick: showHistory });
  const adminButton = el('button', { type: 'button', className: 'admin', onclick: toggleAdmin }, icon('lock'));
  const tree = el('nav', { id: 'tree', 'aria-label': 'Ordner', 'data-drop': '' });
  const sizer = el('div', { className: 'sizer', role: 'separator', tabIndex: 0, 'aria-orientation': 'vertical', 'aria-label': 'Breite der Ordnerleiste', title: 'Ziehen, um die Ordnerleiste breiter, schmaler oder ganz zu zu machen. Doppelklick: auf oder zu.' });
  const sideSizer = el('div', { className: 'sizer side-sizer', role: 'separator', tabIndex: 0, 'aria-orientation': 'vertical', 'aria-label': 'Breite der rechten Spalte', title: 'Ziehen, um die rechte Spalte breiter, schmaler oder ganz zu zu machen. Doppelklick: auf oder zu.' });
  const crumbs = el('nav', { className: 'crumbs', 'aria-label': 'Pfad' });
  const title = el('h1', { tabIndex: -1 });
  const body = el('div', { className: 'body' });
  const side = el('aside', { 'aria-label': 'Aktionen und Dateitypen' });
  const page = el('main', {}, el('div', { className: 'head' }, crumbs, title), sideSizer, side, body);
  const status = el('p', { className: 'status', role: 'status' });
  const progress = el('progress', { hidden: true, max: 1, 'aria-label': 'Fortschritt' });
  const ghost = el('div', { className: 'ghost', hidden: true, 'aria-hidden': 'true' });
  const zoneBox = el('div', { className: 'zone', hidden: true });
  root.classList.add('app');
  root.replaceChildren(
    el('header', {}, menuButton, el('button', { type: 'button', className: 'brand', textContent: 'Dateiablage', onclick: () => open('') }), searchBox, historyButton, adminButton, folderButton, uploadButton, picker),
    tree, sizer, page, el('div', { className: 'toast' }, status, progress), ghost, zoneBox,
  );

  // Breiten der Leisten: ziehen oder Pfeiltasten. Gemerkt werden nur Breiten, nie der Schlüssel.
  function setWidth(name, px, min, max) {
    const width = Math.round(clamp(px, min, max));
    root.style.setProperty(name, width + 'px');
    root.classList.toggle(name === '--aside' ? 'side-closed' : 'tree-closed', width === 0);
    localStorage.setItem('ablage' + name, width);
  }
  // Schmaler wird keine Leiste, sonst sind die Namen nicht mehr lesbar. Wer deutlich weiter zieht, klappt sie ganz zu.
  const MIN_WIDTH = 208;
  const snap = px => (px < MIN_WIDTH / 2 ? 0 : Math.max(px, MIN_WIDTH));
  // Mit den Pfeiltasten geht es an der Mindestbreite direkt ganz zu und wieder auf.
  const stepped = (width, step) => (width + step < MIN_WIDTH ? (step < 0 ? 0 : MIN_WIDTH) : width + step);
  const treeWidth = px => setWidth('--tree', snap(px), 0, innerWidth * 0.6);
  const sideWidth = px => setWidth('--aside', snap(px), 0, innerWidth * 0.4);
  if (localStorage.getItem('ablage--tree')) treeWidth(Number(localStorage.getItem('ablage--tree')));
  if (localStorage.getItem('ablage--aside')) sideWidth(Number(localStorage.getItem('ablage--aside')));
  dragHandle(sizer, event => treeWidth(event.clientX - root.getBoundingClientRect().left));
  dragHandle(sideSizer, event => sideWidth(page.getBoundingClientRect().right - parseFloat(getComputedStyle(page).paddingRight) - event.clientX));
  sizer.onkeydown = event => {
    const step = { ArrowLeft: -16, ArrowRight: 16 }[event.key];
    if (step) treeWidth(stepped(root.classList.contains('tree-closed') ? 0 : tree.offsetWidth, step));
  };
  sideSizer.onkeydown = event => {
    const step = { ArrowLeft: 16, ArrowRight: -16 }[event.key];
    if (step) sideWidth(stepped(root.classList.contains('side-closed') ? 0 : side.offsetWidth, step));
  };
  sizer.ondblclick = () => treeWidth(root.classList.contains('tree-closed') ? 288 : 0);
  sideSizer.ondblclick = () => sideWidth(root.classList.contains('side-closed') ? 208 : 0);

  const menuOpen = () => root.classList.contains('menu-open');
  function showMenu(show) {
    root.classList.toggle('menu-open', show);
    menuButton.setAttribute('aria-expanded', show);
  }

  const say = (text, isError = false) => {
    clearTimeout(sayTimer);
    status.textContent = text;
    status.classList.toggle('error', isError);
    if (text && !isError && !busy) sayTimer = setTimeout(() => say(''), 5000);
  };

  // --- Tabs und Ansichten ---

  const groups = (node = layout) => (node.tabs ? [node] : node.children.flatMap(c => groups(c)));
  const parentNode = (child, node = layout) => (node.tabs ? null : node.children.includes(child) ? node : node.children.reduce((hit, c) => hit ?? parentNode(child, c), null));
  const activeTab = group => group.tabs.find(t => t.id === group.active);
  const current = () => activeTab(focus);
  const fileAt = p => items?.find(i => i.path === p);
  // Verknüpfte Ordner sehen aus wie echte. Geändert wird immer das Original, nur der Ordner selbst ist die Verknüpfung.
  const inside = p => realFolder(links, p);
  const self = p => realEntry(links, p);
  const originalOf = p => links.get(self(p));
  const shownIn = p => [...links].filter(([, target]) => target === self(p)).map(([l]) => l);
  // Nur die obersten: Sonst würde „Verknüpfung samt Inhalt ausgewählt“ den Inhalt des Originals treffen.
  const topmost = paths => paths.filter(p => !paths.some(o => p.startsWith(o + '/')));
  const ownPaths = paths => [...new Set(topmost(paths).map(self))];
  const folderIcon = p => (p === ADMIN ? 'lock' : p && originalOf(p) ? 'linked' : 'folder');
  const exists = p => !p || items.some(i => i.path === p || i.path.startsWith(p + '/'));

  function addTab(group, target) {
    const tab = { id: nextId++, path: target };
    group.tabs.splice(group.tabs.indexOf(activeTab(group)) + 1, 0, tab);
    group.active = tab.id;
    focus = group;
    return tab;
  }

  // Neue Ansicht links/rechts neben oder über/unter einer anderen.
  function splitAt(target, zone) {
    if (groups().length >= MAX_GROUPS) {
      say(`Mehr als ${MAX_GROUPS} Ansichten gehen nicht.`, true);
      return null;
    }
    const group = newGroup();
    const dir = zone === 'left' || zone === 'right' ? 'row' : 'column';
    const before = zone === 'left' || zone === 'top';
    const parent = parentNode(target);
    if (parent?.split === dir) {
      group.size = target.size /= 2;
      parent.children.splice(parent.children.indexOf(target) + (before ? 0 : 1), 0, group);
    } else {
      const node = { split: dir, size: target.size, children: before ? [group, target] : [target, group] };
      target.size = 1;
      if (parent) parent.children[parent.children.indexOf(target)] = node;
      else layout = node;
    }
    return group;
  }

  // Eine leere Ansicht verschwindet; bleibt in einer Teilung nur eine übrig, tritt sie an deren Stelle.
  function removeGroup(group) {
    const parent = parentNode(group);
    parent.children.splice(parent.children.indexOf(group), 1);
    if (parent.children.length === 1) {
      const [only] = parent.children;
      only.size = parent.size;
      const grand = parentNode(parent);
      if (grand) grand.children[grand.children.indexOf(parent)] = only;
      else layout = only;
    }
    if (focus === group) focus = groups()[0];
  }

  // Nimmt einen Tab heraus. Die letzte Ansicht behält immer einen Tab.
  function takeTab(group, id) {
    const at = group.tabs.findIndex(t => t.id === id);
    const [tab] = group.tabs.splice(at, 1);
    if (!group.tabs.length) {
      if (groups().length > 1) removeGroup(group);
      else addTab(group, '');
    } else if (group.active === id) group.active = group.tabs[Math.max(0, at - 1)].id;
    return tab;
  }

  function showTab(group, id) {
    group.active = id;
    focus = group;
    selected.clear();
    resetFilter();
    render();
  }

  function resetFilter(keepText = false) {
    types.clear();
    searching = keepText;
    if (!keepText) searchBox.value = '';
    searchIn = '';
    period = 0;
  }

  function closeTab(group, id) {
    dropView(id);
    takeTab(group, id);
    selected.clear();
    render();
  }

  // Legt einen Tab in eine Ansicht (zone center) oder an ihren Rand, dann entsteht dort eine neue.
  function moveTab(from, id, to, zone) {
    if (zone === 'center' && from === to) return showTab(to, id);
    if (zone !== 'center' && from === to && from.tabs.length === 1) return;
    const target = zone === 'center' ? to : splitAt(to, zone);
    if (!target) return;
    const tab = takeTab(from, id);
    target.tabs.push(tab);
    target.active = tab.id;
    focus = target;
    selected.clear();
    render();
  }

  // Gezogene Dateien und Ordner in einer Ansicht öffnen, oder am Rand in einer neuen.
  function openIn(group, zone, paths) {
    const target = zone === 'center' ? group : splitAt(group, zone);
    if (!target) return;
    for (const p of paths) {
      // Schon in dieser Ansicht offen: den Tab zeigen statt einen zweiten anlegen.
      const tab = target.tabs.find(t => t.path === p);
      if (tab) target.active = tab.id;
      else addTab(target, p);
    }
    focus = target;
    selected.clear();
    render();
  }

  // --- Auswahl ---

  function toggleSelect(target) {
    if (!selected.delete(target)) selected.add(target);
    anchor = target;
    render();
  }

  // Umschalt-Klick wie im Explorer: alles zwischen dem zuletzt angeklickten und diesem Eintrag, in der Reihenfolge auf dem Bildschirm.
  // Ohne Strg ersetzt der Bereich die Auswahl, mit Strg (oder per Kästchen) kommt er dazu.
  function selectRange(target, node, add) {
    const order = [...node.closest('nav, .content').querySelectorAll('[data-path]')].map(n => n.getAttribute('data-path'));
    const from = order.indexOf(anchor);
    const to = order.indexOf(target);
    if (from < 0) return toggleSelect(target);
    if (!add) selected.clear();
    order.slice(Math.min(from, to), Math.max(from, to) + 1).forEach(p => selected.add(p));
    render();
  }

  // Klick öffnet, Strg-Klick wählt aus, Umschalt-Klick wählt einen Bereich, Mittelklick öffnet in neuem Tab.
  // Ziehen mit der Maus verschiebt auf einen Ordner oder öffnet am Rand einer Ansicht daneben.
  function entry(target, isFolder) {
    const props = {
      'data-path': target,
      onclick: event => {
        if (event.shiftKey) return selectRange(target, event.currentTarget, event.ctrlKey || event.metaKey);
        if (event.ctrlKey || event.metaKey) return toggleSelect(target);
        open(target);
        anchor = target;
      },
      // Mittelklick soll nicht scrollen, Umschalt-Klick keinen Text markieren.
      onmousedown: event => (event.button === 1 || event.shiftKey) && event.preventDefault(),
      onauxclick: event => {
        if (event.button !== 1) return;
        event.preventDefault();
        open(target, false, true);
      },
      onpointerdown: event => dragFrom(event, { paths: selected.has(target) ? [...selected] : [target] }),
    };
    return isFolder ? { ...props, ...dropTarget(target) } : props;
  }

  // Ordner sind Ziele für Gezogenes, auch für Dateien vom Rechner (die kommen über das Drag-and-drop des Browsers).
  function dropTarget(folder) {
    const files = event => !busy && event.dataTransfer.types.includes('Files');
    return {
      'data-drop': folder,
      ondragover: event => {
        if (!files(event)) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.classList.add('target');
      },
      ondragleave: event => event.currentTarget.classList.remove('target'),
      ondrop: event => {
        event.currentTarget.classList.remove('target');
        if (!files(event)) return;
        event.preventDefault();
        event.stopPropagation();
        root.classList.remove('drop');
        dropFiles(event, folder);
      },
    };
  }

  // --- Ziehen wie im Explorer ---
  // Eigene Umsetzung mit Pointer-Ereignissen statt HTML-Drag-and-drop: Das ist bei Knöpfen unzuverlässig.
  let aim = null; // worauf gerade gezielt wird
  let marked = null;

  function dragFrom(event, what) {
    if (event.button !== 0 || event.pointerType === 'touch' || busy || event.ctrlKey || event.shiftKey || event.metaKey) return;
    const [x0, y0] = [event.clientX, event.clientY];
    let [x, y] = [x0, y0];
    let started = false;
    let scroller;
    let hovered = null; // Ordner unter der Maus, und seit wann
    let since = 0;
    // Am oberen und unteren Rand des Baums scrollt er weiter, und ein zugeklappter Ordner unter der Maus klappt nach kurzer Zeit auf.
    const tick = () => {
      const box = tree.getBoundingClientRect();
      if (what.tab || x < box.left || x > box.right || y < box.top || y > box.bottom) return (hovered = null);
      const before = tree.scrollTop;
      if (y < box.top + 48) tree.scrollTop -= 12;
      else if (y > box.bottom - 48) tree.scrollTop += 12;
      if (tree.scrollTop !== before) aimAt(x, y, what);
      if (aim?.folder !== hovered) [hovered, since] = [aim?.folder, Date.now()];
      else if (hovered && !expanded.has(hovered) && Date.now() - since > 700) {
        expanded.add(hovered);
        fillTree();
        aimAt(x, y, what);
      }
    };
    const move = e => {
      if (!started) {
        if (Math.hypot(e.clientX - x0, e.clientY - y0) < 6) return;
        started = true;
        // Pointer-Capture: Auch über einem PDF kommen die Mausbewegungen weiter hier an.
        // An der Seite selbst, nicht am Eintrag: Der wird ersetzt, wenn der Baum beim Ziehen aufklappt.
        root.setPointerCapture(e.pointerId);
        scroller = setInterval(tick, 30);
        ghost.hidden = false;
        root.classList.add('dragging');
      }
      ghost.style.translate = `${e.clientX + 14}px ${e.clientY + 12}px`;
      [x, y] = [e.clientX, e.clientY];
      aimAt(x, y, what);
    };
    const stop = e => {
      if (e.type === 'keydown' && e.key !== 'Escape') return;
      removeEventListener('pointermove', move);
      removeEventListener('pointerup', stop);
      removeEventListener('pointercancel', stop);
      removeEventListener('keydown', stop, true);
      if (!started) return;
      clearInterval(scroller);
      const target = aim;
      aimAt(null);
      ghost.hidden = true;
      root.classList.remove('dragging');
      // Der Klick, der nach dem Loslassen kommt, soll nichts öffnen.
      const swallow = click => {
        click.stopPropagation();
        click.preventDefault();
      };
      addEventListener('click', swallow, true);
      setTimeout(() => removeEventListener('click', swallow, true));
      if (e.type === 'keydown') e.stopPropagation();
      else if (e.type === 'pointerup' && target) dropOn(target, what);
    };
    addEventListener('pointermove', move);
    addEventListener('pointerup', stop);
    addEventListener('pointercancel', stop);
    addEventListener('keydown', stop, true);
  }

  // Ziele: ein Ordner (verschieben), sonst überall in der Mitte eine Ansicht: am Rand daneben öffnen, in der Mitte oder auf der Tab-Leiste dort.
  // Zwischen den Ansichten zählt die nächste, damit es keine Stellen gibt, an denen nichts passiert.
  function aimAt(x, y, what) {
    marked?.classList.remove('target');
    marked = aim = null;
    zoneBox.hidden = true;
    if (x === null) return;
    const name = what.tab ? what.name : what.paths.length === 1 ? label(what.paths[0]) : `${what.paths.length} Einträge`;
    const under = document.elementFromPoint(x, y);
    const folder = what.paths && under?.closest('[data-drop]');
    if (folder) {
      const to = folder.getAttribute('data-drop');
      const place = to ? `„${label(to)}“` : 'Alle Bereiche';
      const no = what.paths.every(p => inside(parentOf(p)) === inside(to)) ? `liegt schon in ${place}`
        : what.paths.some(p => isWithin(to, p) || isWithin(inside(to), self(p)) || isAdmin(to) !== isAdmin(p) || (!to && fileAt(p))) ? 'geht hier nicht hin' : '';
      ghost.textContent = `${name} ${no || `nach ${place} verschieben`}`;
      if (no) return;
      aim = { folder: to };
      // Im Baum gehört der ganze Ast zum Ordner, hervorgehoben wird nur seine Zeile.
      marked = folder.matches('li') ? folder.firstChild : folder;
      marked.classList.add('target');
      return;
    }
    const area = body.getBoundingClientRect();
    const inBody = x >= area.left && x <= area.right && y >= area.top && y <= area.bottom;
    const distance = g => {
      const r = g.el.getBoundingClientRect();
      return Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom));
    };
    const group = groups().find(g => g.el === under?.closest('.pane')) ?? (inBody ? groups().sort((a, b) => distance(a) - distance(b))[0] : null);
    if (!group) return void (ghost.textContent = name);
    const box = group.el.getBoundingClientRect();
    const fx = (x - box.left) / box.width;
    const fy = (y - box.top) / box.height;
    let zone = under?.closest('.tabs') ? 'center' : fx < 0.25 ? 'left' : fx > 0.75 ? 'right' : fy < 0.25 ? 'top' : fy > 0.75 ? 'bottom' : 'center';
    // Den einzigen Tab einer Ansicht neben sich selbst zu legen geht nicht; er bleibt, wo er ist.
    if (what.tab && group === what.group && group.tabs.length === 1) zone = 'center';
    aim = { group, zone };
    ghost.textContent = `${name} ${zone === 'center' ? 'hier' : 'daneben'} öffnen`;
    const [l, t, w, h] = { left: [0, 0, 0.5, 1], right: [0.5, 0, 0.5, 1], top: [0, 0, 1, 0.5], bottom: [0, 0.5, 1, 0.5], center: [0, 0, 1, 1] }[zone];
    Object.assign(zoneBox.style, { left: box.left + l * box.width + 'px', top: box.top + t * box.height + 'px', width: w * box.width + 'px', height: h * box.height + 'px' });
    zoneBox.hidden = false;
  }

  function dropOn(target, what) {
    if (target.folder !== undefined) return moveItems(what.paths, target.folder);
    if (what.tab) return moveTab(what.group, what.tab.id, target.group, target.zone);
    openIn(target.group, target.zone, what.paths);
  }

  // --- Anzeige ---

  function render() {
    for (const group of groups()) for (const tab of group.tabs) while (items && !exists(tab.path)) tab.path = parentOf(tab.path);
    path = current().path;
    const query = searchBox.value.trim();
    const item = fileAt(path);
    const folder = item ? parentOf(path) : path;

    folderButton.disabled = busy || !items || Boolean(query);
    uploadButton.disabled = busy || !items || Boolean(query) || !folder;
    uploadButton.title = folder ? `In „${label(folder)}“ hochladen` : 'Zum Hochladen zuerst einen Ordner öffnen';
    adminButton.disabled = historyButton.disabled = busy || !items;
    adminButton.title = lock ? 'Admin-Modus beenden' : 'Admin-Modus';
    adminButton.setAttribute('aria-label', adminButton.title);
    adminButton.setAttribute('aria-pressed', String(Boolean(lock)));
    if (!items) return;
    for (const p of selected) if (!exists(p)) selected.delete(p);
    for (const [id, view] of views) {
      const tab = groups().flatMap(g => g.tabs).find(t => t.id === id);
      const file = tab && fileAt(tab.path);
      if (!file || view.key !== viewKey(file)) dropView(id);
    }

    fillTree();

    const parents = [];
    if (path && !query) for (let p = parentOf(path); ; p = parentOf(p)) {
      parents.unshift(p);
      if (!p) break;
    }
    swap(crumbs, ...parents.map(p =>
      el('button', { type: 'button', 'data-key': p, textContent: p ? label(p) : 'Alle Bereiche', onclick: () => open(p), ...dropTarget(p) })));
    title.textContent = query ? `Suche nach „${query}“` : path ? label(path) : 'Alle Bereiche';

    const inFolder = i => (deep ? !folder || i.path.startsWith(folder + '/') : parentOf(i.path) === folder);
    const hits = search(items, query).filter(i => (query ? !searchIn || i.path.startsWith(searchIn + '/') : inFolder(i)));
    const scope = query && period ? hits.filter(i => dates.get(i.path) >= Date.now() - period * 86_400_000) : hits;
    const found = Map.groupBy(scope, i => extension(i.name));
    for (const ext of types) if (!found.has(ext)) types.delete(ext);

    const focused = item && !query ? showFile(item, current())
      : query || types.size ? showFiles(types.size ? scope.filter(i => types.has(extension(i.name))) : scope,
        query && !types.size && !period ? searchFolders(items, query).filter(f => !searchIn || f.startsWith(searchIn + '/')) : [])
        : showFolder(folder);
    for (const group of groups()) {
      const tab = activeTab(group);
      const file = fileAt(tab.path);
      renderGroup(group, group === focus ? focused : file ? showFile(file, tab) : showFolder(tab.path));
    }
    layoutPanes();

    const below = !query && search(items, '').some(i => (!folder || i.path.startsWith(folder + '/')) && parentOf(i.path) !== folder);
    renderSide(query ? null : item, query ? '' : path, found, below, query, folder);
    loadDates(query ? (period || sort.by === 'date' || hits.length <= 100 ? hits : []) : groups().flatMap(g => {
      const p = activeTab(g).path;
      return fileAt(p) ? [] : g === focus && types.size ? scope : listFolder(items, p).files;
    }));
  }

  // Das Datum steht nicht in der Dateiliste von GitHub, es kommt nachträglich. Klappt es nicht, fehlt nur die Angabe.
  function loadDates(list) {
    const missing = list.filter(i => !dates.has(i.path));
    if (!missing.length) return;
    for (const i of missing) dates.set(i.path, null); // null: ist unterwegs
    const mine = dates;
    client.dates(missing).catch(() => new Map(missing.map(i => [i.path, 0]))).then(result => {
      if (mine !== dates) return;
      for (const [p, time] of result) dates.set(p, time);
      render();
    });
  }

  function sorted(files) {
    if (sort.by === 'name') return sort.down ? [...files].reverse() : files;
    const value = sort.by === 'size' ? i => i.size : i => dates.get(i.path) ?? 0;
    return [...files].sort((a, b) => (value(a) - value(b)) * (sort.down ? -1 : 1));
  }

  // Kopf der Liste: ein Klick sortiert, der zweite dreht um.
  function columns() {
    const column = (by, name) => el('button', {
      type: 'button', className: by, 'data-key': 'sort ' + by, title: `Nach ${name} sortieren`, 'aria-pressed': String(sort.by === by),
      textContent: name + (sort.by === by ? (sort.down ? ' ↓' : ' ↑') : ''),
      onclick: () => {
        sort = { by, down: sort.by === by ? !sort.down : by !== 'name' };
        render();
      },
    });
    return el('div', { className: 'columns' }, column('name', 'Name'), column('date', 'Geändert'), column('size', 'Größe'));
  }

  function makeGroup(group) {
    group.bar = el('div', { className: 'tabs' });
    group.content = el('div', { className: 'content' });
    group.el = el('section', { className: 'pane' }, group.bar, group.content);
    // Ein Klick in eine andere Ansicht wählt sie zuerst aus. Capture: Das Ereignis erreicht sein Ziel trotzdem.
    group.el.addEventListener('click', () => focus !== group && showTab(group, group.active), true);
  }

  // Alle Ansichten liegen direkt in .body und werden nur verschoben, nie umgehängt: Ein umgehängtes PDF lädt neu und springt nach oben.
  // Jeder Knoten bekommt seinen Bereich als Anteil von .body (0 bis 1), die Ansichten werden darauf absolut gesetzt.
  const GAP = 6; // halber Abstand zwischen zwei Ansichten in Pixeln
  function place(node, box, out) {
    node.box = box;
    const pct = v => +(v * 100).toFixed(4) + '%';
    if (node.tabs) {
      const [l, t] = [box.l > 0 ? GAP : 0, box.t > 0 ? GAP : 0];
      const [r, b] = [box.l + box.w < 0.9999 ? GAP : 0, box.t + box.h < 0.9999 ? GAP : 0];
      Object.assign(node.el.style, { left: `calc(${pct(box.l)} + ${l}px)`, top: `calc(${pct(box.t)} + ${t}px)`, width: `calc(${pct(box.w)} - ${l + r}px)`, height: `calc(${pct(box.h)} - ${t + b}px)` });
      out.push(node.el);
      return;
    }
    const row = node.split === 'row';
    // Anteile summieren sich immer zur Zahl der Kinder, auch nach dem Schließen von Ansichten.
    const sum = node.children.reduce((total, child) => total + child.size, 0);
    let at = 0;
    node.children.forEach((child, i) => {
      child.size *= node.children.length / sum;
      const share = child.size / node.children.length;
      if (i) {
        child.sizer ??= makeSizer(child);
        child.sizer.className = 'pane-sizer ' + node.split;
        Object.assign(child.sizer.style, row
          ? { left: `calc(${pct(box.l + at * box.w)} - 4px)`, top: pct(box.t), width: '9px', height: pct(box.h) }
          : { left: pct(box.l), top: `calc(${pct(box.t + at * box.h)} - 4px)`, width: pct(box.w), height: '9px' });
        out.push(child.sizer);
      }
      place(child, row ? { ...box, l: box.l + at * box.w, w: share * box.w } : { ...box, t: box.t + at * box.h, h: share * box.h }, out);
      at += share;
    });
  }

  function layoutPanes() {
    const wanted = [];
    place(layout, { l: 0, t: 0, w: 1, h: 1 }, wanted);
    for (const node of [...body.children]) if (!wanted.includes(node)) node.remove();
    for (const node of wanted) if (node.parentNode !== body) body.append(node);
    root.classList.toggle('multi', !layout.tabs);
  }

  // Griff zwischen zwei Ansichten: verteilt den Platz der beiden neu.
  function makeSizer(child) {
    return dragHandle(el('div', { className: 'pane-sizer', role: 'separator', title: 'Ziehen, um die Größe zu ändern' }), event => {
      const parent = parentNode(child);
      const prev = parent.children[parent.children.indexOf(child) - 1];
      const row = parent.split === 'row';
      const area = body.getBoundingClientRect();
      const [start, length, px] = row ? [prev.box.l, prev.box.w + child.box.w, area.width] : [prev.box.t, prev.box.h + child.box.h, area.height];
      const pos = row ? (event.clientX - area.left) / area.width : (event.clientY - area.top) / area.height;
      const min = Math.min(0.5, 120 / (length * px));
      const share = clamp((pos - start) / length, min, 1 - min);
      const sum = prev.size + child.size;
      prev.size = sum * share;
      child.size = sum - prev.size;
      layoutPanes();
    });
  }

  function renderGroup(group, content) {
    if (!group.el) makeGroup(group);
    group.el.classList.toggle('focused', group === focus);
    const tabs = group.tabs.map(tab => {
      const name = tab.path ? label(tab.path) : 'Alle Bereiche';
      const file = fileAt(tab.path);
      return el('div', { className: 'tab' },
        el('button', {
          type: 'button', className: 'tab-name', title: pretty(tab.path) || name, 'data-key': 'tab ' + tab.id, 'aria-current': String(tab.id === group.active),
          onclick: () => showTab(group, tab.id),
          onpointerdown: event => dragFrom(event, { tab, group, name }),
          onmousedown: event => event.button === 1 && event.preventDefault(),
          onauxclick: event => event.button === 1 && closeTab(group, tab.id),
        }, icon(file ? iconFor(extension(file.name)) : folderIcon(tab.path)), el('span', { textContent: name })),
        iconButton('close', `Tab „${name}“ schließen`, { className: 'tab-close', 'data-key': 'close ' + tab.id, onclick: () => closeTab(group, tab.id) }));
    });
    swap(group.bar, ...tabs,
      iconButton('plus', 'Neuer Tab', {
        className: 'tab-add', 'data-key': 'add',
        onclick: () => {
          addTab(group, activeTab(group).path);
          render();
        },
      }),
      iconButton('split', 'Rechts daneben öffnen. Tabs lassen sich auch an den Rand einer Ansicht ziehen, dann wird dort geteilt.', {
        className: 'tab-split', 'data-key': 'split',
        onclick: () => {
          const next = splitAt(group, 'right');
          if (!next) return;
          addTab(next, activeTab(group).path);
          selected.clear();
          render();
        },
      }));
    // Eine fertige Vorschau nur einsetzen, wenn sie neu ist, sonst lädt ein PDF jedes Mal neu.
    if (content.length === 1 && content[0].classList.contains('preview')) {
      if (group.content.firstChild !== content[0] || group.content.children.length !== 1) group.content.replaceChildren(content[0]);
    } else swap(group.content, ...content);
  }

  const fillTree = () => swap(tree, el('div', { className: 'tree-tools' },
    iconButton('expand', 'Alle Ordner aufklappen', { 'data-key': 'expand all', onclick: () => {
      allFolders(items).forEach(f => expanded.add(f));
      fillTree();
    } }),
    iconButton('collapse', 'Alle Ordner zuklappen', { 'data-key': 'collapse all', onclick: () => {
      expanded.clear();
      fillTree();
    } })), branch(''), ...selectionBar());

  function branch(folder) {
    const { folders, files } = listFolder(items, folder);
    const link = (target, name, iconName, isFolder) => {
      const node = el('button', { type: 'button', className: 'link', title: name, 'data-key': target, ...entry(target, isFolder) }, icon(selected.has(target) ? 'check' : iconName), ...named(name));
      if (target === path) node.setAttribute('aria-current', 'page');
      if (selected.has(target)) node.classList.add('selected');
      return node;
    };
    const folderEntry = name => {
      const target = join(folder, name);
      const isOpen = expanded.has(target);
      const toggle = el('button', {
        type: 'button', className: 'toggle', 'data-key': 'toggle ' + target, 'aria-expanded': String(isOpen), 'aria-label': `Inhalt von ${name}`,
        onclick: () => {
          if (!expanded.delete(target)) expanded.add(target);
          fillTree();
        },
      }, icon('chevron'));
      return el('li', { 'data-drop': target }, el('div', { className: 'row' }, toggle, link(target, label(target), folderIcon(target), true)), ...(isOpen ? [branch(target)] : []));
    };
    const fileEntry = item => el('li', {}, el('div', { className: 'row' }, link(item.path, item.name, iconFor(extension(item.name)), false)));
    return el('ul', {}, ...folders.map(folderEntry), ...files.map(fileEntry));
  }

  // Unten in der linken Leiste: was ausgewählt ist, mit den Aktionen dazu.
  const selectionBar = () => (selected.size ? [el('div', { className: 'chosen' },
    el('strong', { textContent: `${selected.size} ausgewählt` }),
    button('download', 'Herunterladen', { 'data-key': 'chosen download', disabled: busy, onclick: () => downloadAll([...selected]) }),
    button('move', 'Verschieben', { 'data-key': 'chosen move', disabled: busy, onclick: () => move([...selected]) }),
    button('remove', 'Löschen', { 'data-key': 'chosen remove', disabled: busy, onclick: () => remove([...selected]) }),
    button('split', 'Daneben öffnen', { 'data-key': 'chosen split', title: 'In einer neuen Ansicht rechts öffnen. Tipp: Tabs und Dateien lassen sich auch an jeden Rand einer Ansicht ziehen.', onclick: () => openIn(focus, 'right', [...selected]) }),
    iconButton('close', 'Auswahl aufheben', { 'data-key': 'chosen close', onclick: () => {
      selected.clear();
      render();
    } }))] : []);

  const checkbox = (target, name) => el('input', {
    type: 'checkbox', className: 'pick', checked: selected.has(target), 'data-key': 'pick ' + target, 'aria-label': `„${name}“ auswählen`,
    onclick: event => (event.shiftKey ? selectRange(target, event.currentTarget, true) : toggleSelect(target)),
  });

  function fileRow(item, showPath) {
    const [name, ...tags] = named(item.name);
    if (showPath) name.append(el('small', { textContent: pretty(parentOf(item.path)).replaceAll('/', ' › ') }));
    return el('li', { className: selected.has(item.path) ? 'selected' : '' }, checkbox(item.path, item.name),
      el('button', { type: 'button', title: item.name, 'data-key': item.path, ...entry(item.path, false) },
        icon(iconFor(extension(item.name))), name, ...tags, el('span', { className: 'date', textContent: formatDate(dates.get(item.path)) }), el('span', { className: 'size', textContent: formatSize(realSize(item)) })));
  }

  function folderRow(target, showPath) {
    const [name, ...tags] = named(label(target));
    if (showPath) name.append(el('small', { textContent: route(parentOf(target)) }));
    return el('li', { className: selected.has(target) ? 'selected' : '' }, checkbox(target, label(target)),
      el('button', { type: 'button', title: label(target), 'data-key': target, ...entry(target, true) },
        icon(folderIcon(target)), name, ...tags, el('span', { className: 'size', textContent: contents(listFolder(items, target)) })));
  }

  const showFiles = (files, folders = []) => (files.length || folders.length ? [columns(), el('ul', { className: 'files' }, ...folders.map(f => folderRow(f, true)), ...sorted(files).map(f => fileRow(f, true)))]
    : [note(period && [...dates.values()].includes(null) ? 'Änderungsdatum wird geladen …' : 'Nichts gefunden.')]);

  function showFolder(folder) {
    const { folders, files } = listFolder(items, folder);
    if (sort.by === 'name' && sort.down) folders.reverse();
    const parts = [];
    // Sehr viele Ordner würden die Dateien weit nach unten schieben.
    const hide = files.length && folders.length > FEW_FOLDERS && !unfolded.has(folder);
    if (folders.length || files.length) parts.push(columns());
    if (folders.length) parts.push(el('ul', { className: 'files' }, ...(hide ? folders.slice(0, FEW_FOLDERS) : folders).map(name => folderRow(join(folder, name), false))));
    if (hide) parts.push(button('expand', `Alle ${folders.length} Ordner zeigen`, { className: 'more', 'data-key': 'more', onclick: () => {
      unfolded.add(folder);
      render();
    } }));
    if (files.length) parts.push(el('ul', { className: 'files' }, ...sorted(files).map(f => fileRow(f, false))));
    if (!parts.length) parts.push(note(folder
      ? 'Dieser Ordner ist leer. Zieh Dateien hierher oder klick auf „Hochladen“.'
      : 'Noch nichts da. Leg zuerst einen Ordner an, zum Beispiel „SE“.'));
    return parts;
  }

  // --- Datei in einem Tab ---

  const viewKey = item => JSON.stringify([item.path, item.blobs.map(b => b.sha), asText.has(item.path)]);

  function dropView(id) {
    const view = views.get(id);
    if (view?.url) URL.revokeObjectURL(view.url);
    view?.urls?.forEach(url => URL.revokeObjectURL(url));
    views.delete(id);
  }

  function showFile(item, tab) {
    if (views.get(tab.id)?.key !== viewKey(item)) {
      dropView(tab.id);
      const mine = { key: viewKey(item), node: note('Wird geladen …') };
      views.set(tab.id, mine);
      loadView(item, mine).catch(error => {
        const retry = () => {
          dropView(tab.id);
          render();
        };
        mine.node = note(error.message, el('button', { type: 'button', textContent: 'Noch einmal versuchen', onclick: retry }));
      }).then(() => {
        mine.node.classList.add('preview');
        // Inzwischen kann der Tab schon etwas anderes zeigen.
        if (views.get(tab.id) === mine) render();
        else {
          if (mine.url) URL.revokeObjectURL(mine.url);
          mine.urls?.forEach(url => URL.revokeObjectURL(url));
        }
      });
    }
    return [views.get(tab.id).node];
  }

  // Dieselbe Datei in zwei Tabs wird nur einmal geladen.
  const loaded = item => [...views.values()].find(v => v.key === viewKey(item) && v.blob)?.blob;

  async function loadView(item, mine) {
    const ext = extension(item.name);
    const kind = asText.has(item.path) ? 'text' : previewKind(item.name, item.size);
    if (!kind || (kind === 'pdf' && navigator.pdfViewerEnabled === false)) {
      const showText = () => {
        asText.add(item.path);
        render();
      };
      mine.node = note('Diese Datei kann hier nicht angezeigt werden.', el('div', { className: 'bar' },
        button('download', 'Herunterladen', { className: 'primary', onclick: () => download(item) }),
        ...(item.size <= MB ? [button('file', 'Als Text anzeigen', { onclick: showText })] : [])));
      return;
    }
    const blob = loaded(item) ?? await client.download(item);
    if (kind === 'text') {
      const text = await blob.text();
      mine.node = ext === 'md' ? el('article', {}, ...parseMarkdown(text).map(fromMarkdown)) : el('pre', { tabIndex: 0, textContent: text });
    } else if (OFFICE[kind]) {
      const [parse, className, missing, apps] = OFFICE[kind];
      const { nodes, urls, paged } = await parse(new Uint8Array(await blob.arrayBuffer()));
      mine.urls = urls;
      const view = el('div', { className }, ...nodes.map(fromMarkdown));
      if (kind === 'docx' && !paged) await paginate(view);
      mine.node = el('div', {},
        el('div', { className: 'doc-hint' },
          el('p', { textContent: `Vereinfachte Ansicht: ${missing} fehlen. Für das Original herunterladen und in ${apps} öffnen.` }),
          button('download', 'Herunterladen', { onclick: () => download(item) })),
        view);
    } else {
      mine.url = URL.createObjectURL(new Blob([blob], { type: MIME[ext] }));
      // PDF und Video stecken in einem Rahmen, den man unten länger ziehen kann; die Breite folgt der Ansicht.
      mine.node = kind === 'image' ? el('img', { src: mine.url, alt: item.name, onpointerdown: event => dragFrom(event, { paths: [item.path] }) })
        : kind === 'audio' ? el('audio', { src: mine.url, controls: true })
        : el('div', { className: 'frame' }, kind === 'pdf' ? el('iframe', { src: mine.url, title: item.name }) : el('video', { src: mine.url, controls: true }));
    }
    mine.blob = blob;
  }

  // Google Docs und LibreOffice speichern keine Seitenumbrüche. Dann wird gemessen, was auf ein A4-Blatt passt.
  // shortcut: eine einzelne lange Liste oder Tabelle wird nicht zerteilt, ihr Blatt wird einfach länger.
  async function paginate(view) {
    const holder = el('div', { className: 'measure' }, view);
    root.append(holder);
    await Promise.all([...view.querySelectorAll('img')].map(img => img.decode().catch(() => {})));
    for (const sheet of [...view.children]) {
      const style = getComputedStyle(sheet);
      const room = sheet.offsetWidth * 297 / 210 - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      const pages = [[]];
      let top = null;
      for (const block of [...sheet.children]) {
        const box = block.getBoundingClientRect();
        top ??= box.top;
        if (pages.at(-1).length && box.bottom - top > room) {
          pages.push([]);
          top = box.top;
        }
        pages.at(-1).push(block);
      }
      sheet.replaceWith(...pages.map(page => el('section', { className: 'a4' }, ...page)));
    }
    view.remove();
    holder.remove();
  }

  // --- Rechte Spalte ---

  function renderSide(item, target, found, below, query, folder) {
    const section = (name, className, ...children) => el('section', { className }, el('h2', { textContent: name }), ...children);
    const action = (name, label, onclick) => button(name, label, { 'data-key': name, disabled: busy, onclick });
    const sections = [];
    if (selected.size) sections.push(section(`${selected.size} ausgewählt`, 'actions',
      action('download', 'Herunterladen', () => downloadAll([...selected])),
      action('move', 'Verschieben', () => move([...selected])),
      action('remove', 'Löschen', () => remove([...selected])),
      action('split', 'Daneben öffnen', () => openIn(focus, 'right', [...selected])),
      action('close', 'Auswahl aufheben', () => {
        selected.clear();
        render();
      })));
    // Solange etwas ausgewählt ist, gelten die Aktionen nur dafür. Zwei Löschen-Knöpfe untereinander sind leicht zu verwechseln.
    else if (target === ADMIN) sections.push(section('Admin-Bereich', 'actions',
      el('p', { textContent: 'Alles hier ist mit dem Admin-Passwort verschlüsselt.' }),
      action('lock', 'Passwort ändern', changePassword)));
    else if (target) sections.push(section(`${item ? 'Datei' : 'Ordner'} „${label(target)}“`, 'actions',
      ...(!item && originalOf(target) ? [el('p', { textContent: 'Verknüpfung. Der Inhalt liegt hier und ist an beiden Stellen derselbe:' }), button('folder', route(originalOf(target)), { onclick: () => open(originalOf(target)) })] : []),
      ...(!item && shownIn(target).length ? [el('p', { textContent: 'Wird auch hier angezeigt:' }), ...shownIn(target).map(l => button('linked', route(l), { onclick: () => open(l) }))] : []),
      ...(item ? [el('p', { textContent: `${typeLabel(extension(item.name))}, ${formatSize(realSize(item))}` }), action('download', 'Herunterladen', () => download(item))] : [action('download', 'Als ZIP herunterladen', () => downloadAll([target]))]),
      action('rename', 'Umbenennen', () => rename(target)),
      action('tag', 'Tags', () => editTags(target)),
      action('move', 'Verschieben', () => move([target])),
      ...(item || isAdmin(target) ? [] : [action('linked', 'Auch anzeigen in …', () => showElsewhere(target))]),
      action('remove', 'Löschen', () => remove([target])),
      action('split', 'Daneben öffnen', () => openIn(focus, 'right', [target]))));
    if (!item && focus.content.querySelector('.pick')) sections.push(section('Auswahl', 'actions',
      el('p', { textContent: 'Auch mit Strg-Klick und Umschalt-Klick.' }),
      action('check', 'Alle auswählen', () => {
        // Erst alle Ordner zeigen: Nichts auswählen, was man nicht sieht.
        unfolded.add(target);
        render();
        focus.content.querySelectorAll('[data-path]').forEach(n => selected.add(n.getAttribute('data-path')));
        render();
      })));

    // Ein Klick sucht nach dem Tag, mehrere grenzen weiter ein.
    const tags = item ? [] : allTags(items);
    const words = query.split(/\s+/).filter(Boolean);
    if (tags.length) sections.push(section('Tags', 'tag-list', el('div', {}, ...tags.map(tag => {
      const at = words.findIndex(w => w.toLowerCase() === `[${tag}]`.toLowerCase());
      return el('button', {
        type: 'button', className: 'tag', textContent: tag, 'data-key': 'tag ' + tag, 'aria-pressed': String(at >= 0),
        onclick: () => {
          searchBox.value = (at < 0 ? [...words, `[${tag}]`] : words.toSpliced(at, 1)).join(' ');
          searchBox.oninput();
        },
      });
    }))));

    const view = views.get(current().id);
    const headings = item && (view?.node.matches('article') || view?.node.querySelector('.paper')) ? [...view.node.querySelectorAll('h2, h3')] : [];
    if (headings.length > 1) sections.push(section('Auf dieser Seite', 'outline', ...headings.map((h, i) =>
      el('button', { type: 'button', className: h.localName, 'data-key': 'heading ' + i, textContent: h.textContent, onclick: () => h.scrollIntoView() }))));

    const typeButton = ext => el('button', {
      type: 'button', 'data-key': 'type ' + ext, 'aria-pressed': String(types.has(ext)),
      onclick: () => {
        if (item) open(parentOf(item.path));
        if (!types.delete(ext)) types.add(ext);
        render();
      },
    }, icon(iconFor(ext)), el('span', { textContent: typeLabel(ext) }), el('span', { className: 'size', textContent: found.get(ext).length }));
    const deepBox = el('label', { className: 'deep' }, el('input', {
      type: 'checkbox', checked: deep, 'data-key': 'deep',
      onchange: event => {
        deep = event.target.checked;
        render();
      },
    }), 'Mit Unterordnern');
    const choice = (name, options, value, change) => el('label', { className: 'choice' }, name, el('select', {
      'data-key': 'filter ' + name,
      onchange: event => {
        change(event.target.value);
        selected.clear();
        render();
      },
    }, ...options.map(([v, text]) => el('option', { value: v, textContent: text, selected: String(v) === String(value) }))));
    if (query) sections.push(section('Suche eingrenzen', 'narrow',
      choice('Wo', [...new Set(['', folder, ...listFolder(items, '').folders])].map(p => [p, p ? pretty(p).replaceAll('/', ' › ') : 'Überall']), searchIn, v => (searchIn = v)),
      choice('Geändert', Object.entries(PERIODS), period, v => (period = Number(v)))));
    if (found.size || below || deep) sections.push(section('Dateitypen', 'types',
      ...(below || deep ? [deepBox] : []),
      ...(found.size ? [...found.keys()].sort().map(typeButton) : [el('p', { textContent: 'Keine Dateien direkt hier.' })]),
      ...(types.size ? [action('close', 'Alle Typen zeigen', () => {
        types.clear();
        render();
      })] : [])));
    swap(side, ...sections);
  }

  function open(target, fromHistory = false, inNewTab = false) {
    if (!fromHistory && target !== path) history.pushState({ path: target }, '');
    const stayInTree = tree.contains(document.activeElement) && !menuOpen();
    if (inNewTab) addTab(focus, target);
    else current().path = target;
    resetFilter();
    selected.clear();
    for (let p = fileAt(target) ? parentOf(target) : target; p; p = parentOf(p)) expanded.add(p);
    showMenu(false);
    if (!busy) say('');
    render();
    focus.content.scrollTop = 0;
    if (!stayInTree) title.focus({ preventScroll: true });
  }

  // Nach Umbenennen oder Verschieben zeigen alle Tabs dorthin, wo das Geöffnete jetzt ist.
  function follow(from, to) {
    for (const tab of groups().flatMap(g => g.tabs))
      if (tab.path === from || tab.path.startsWith(from + '/')) tab.path = to + tab.path.slice(from.length);
    for (let p = parentOf(to); p; p = parentOf(p)) expanded.add(p);
    history.replaceState({ path: current().path }, '');
  }

  // --- Vorgänge ---

  function showItems() {
    const before = JSON.stringify(items);
    const visible = all.filter(i => (lock ? i.path !== KEY_FILE : !i.path.startsWith(ADMIN)));
    links = readLinks(visible);
    items = expandLinks(visible, links);
    if (JSON.stringify(items) !== before) render();
  }

  // Nach einer Änderung kennt der Client den neuen Stand schon. Alles neu lesen nur beim Öffnen und bei F5.
  function refresh() {
    all = client.items();
    dates = new Map();
    showItems();
  }

  // Immer nur ein Vorgang. Danach wird neu geladen, auch nach Fehlern.
  async function run(label, task, { reload = true, done = '' } = {}) {
    if (busy) return;
    busy = true;
    say(label);
    render();
    let result = '';
    let failed = false;
    try {
      result = (await task()) ?? done;
    } catch (error) {
      result = error.message;
      failed = true;
    }
    try {
      if (reload) refresh();
    } catch (error) {
      if (!failed) result = error.message;
      failed = true;
    }
    busy = false;
    progress.hidden = true;
    say(result, failed);
    render();
  }

  function upload(files, target = fileAt(path) ? parentOf(path) : path) {
    if (!files.length || busy) return;
    if (!target || searchBox.value.trim()) return say('Zum Hochladen zuerst einen Ordner öffnen.', true);
    run(`Wird nach „${label(target)}“ hochgeladen …`, async () => {
      progress.value = 0;
      progress.hidden = false;
      const paths = await client.upload(files, inside(target), (done, total) => {
        progress.value = total ? done / total : 1;
        say(`Wird nach „${label(target)}“ hochgeladen … ${formatSize(done)} von ${formatSize(total)}`);
      });
      return paths.length === 1 ? `„${baseName(paths[0])}“ ist hochgeladen.` : `${paths.length} Dateien sind hochgeladen.`;
    });
  }

  function dropFiles(event, target) {
    if ([...event.dataTransfer.items].some(i => i.webkitGetAsEntry?.()?.isDirectory))
      return say('Ganze Ordner gehen so nicht. Bitte die Dateien darin auswählen oder den Ordner als ZIP hochladen.', true);
    upload([...event.dataTransfer.files], target);
  }

  function save(blob, name) {
    const url = URL.createObjectURL(blob);
    el('a', { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  function download(item) {
    const blob = loaded(item);
    run(`„${item.name}“ wird geladen …`, async () => save(blob || await client.download(item), item.name), { reload: false });
  }

  // Ein Ordner oder mehrere Einträge als eine ZIP-Datei.
  function downloadAll(paths) {
    const tops = topmost(paths);
    if (tops.length === 1 && fileAt(tops[0])) return download(fileAt(tops[0]));
    const names = [];
    const files = tops.flatMap(top => {
      // Gleichnamiges aus verschiedenen Ordnern bekommt eigene Namen.
      const name = uniquePath(label(top), names);
      names.push(name);
      return items.filter(i => (i.path === top || i.path.startsWith(top + '/')) && i.name !== KEEP)
        .map(item => ({ item, name: name + item.path.slice(top.length) }));
    });
    const total = files.reduce((sum, f) => sum + f.item.size, 0);
    if (!files.length) return say('Da sind keine Dateien drin.', true);
    if (files.length > ZIP_FILES || total > ZIP_SIZE)
      return say(`Zu viel für eine ZIP: ${countFiles(files.length)}, ${formatSize(total)}. Es gehen höchstens ${ZIP_FILES} Dateien und 1 GB, bitte in kleineren Teilen.`, true);
    run('ZIP wird gepackt …', async () => {
      progress.value = 0;
      progress.hidden = false;
      let done = 0;
      const waiting = [...files];
      const work = async () => {
        for (let file; (file = waiting.shift());) {
          file.blob = loaded(file.item) ?? await client.download(file.item);
          progress.value = ++done / files.length;
          say(`ZIP wird gepackt … ${done} von ${countFiles(files.length)}`);
        }
      };
      await Promise.all(Array.from({ length: 4 }, work));
      save(await makeZip(files), (tops.length === 1 ? label(tops[0]) : 'Dateiablage') + '.zip');
      return `ZIP mit ${countFiles(files.length)} ist fertig.`;
    }, { reload: false });
  }

  // --- Verlauf ---

  async function showHistory() {
    let list;
    await run('Verlauf wird geladen …', async () => {
      list = await client.history();
    }, { reload: false });
    if (!list) return;
    const dialog = el('dialog', { className: 'history', 'aria-label': 'Verlauf und Gelöschtes', onclose: () => dialog.remove() });
    const names = (text, paths) => (paths.length ? [el('p', { textContent: text }), el('ul', {},
      ...paths.slice(0, 50).map(p => el('li', { textContent: linkTarget(p) !== null ? `${route(parentOf(p))} (Verknüpfung zu ${route(linkTarget(p))})`
        : baseName(p) === KEEP ? route(parentOf(p)) + ' (Ordner)' : route(p) })),
      ...(paths.length > 50 ? [el('li', { textContent: `und ${paths.length - 50} weitere` })] : []))] : []);
    const restore = change => {
      dialog.close();
      run('Wird wiederhergestellt …', async () => {
        const paths = await client.restore(change);
        for (const p of paths) for (let f = parentOf(p); f; f = parentOf(f)) expanded.add(f);
        const count = paths.filter(p => baseName(p) !== KEEP && linkTarget(p) === null).length;
        return count ? `${countFiles(count)} ${count === 1 ? 'ist' : 'sind'} wieder da.` : 'Der Ordner ist wieder da.';
      });
    };
    const line = change => {
      const box = el('div', {}, el('p', { textContent: 'Wird geladen …' }));
      let asked = false;
      return el('details', {
        ontoggle: async event => {
          if (!event.target.open || asked) return;
          asked = true;
          try {
            const { added, removed, lost } = await client.changes(change);
            box.replaceChildren(...names('Dazugekommen:', added), ...names('Hier nicht mehr da:', removed),
              ...(added.length || removed.length ? [] : [el('p', { textContent: 'Hier gibt es nichts zu sehen. Dateien aus dem Admin-Bereich erscheinen nur im Admin-Modus.' })]),
              ...(lost.length ? [button('history', 'Gelöschtes wiederherstellen', { className: 'primary', onclick: () => restore(change) })] : []));
          } catch (error) {
            asked = false;
            box.replaceChildren(el('p', { textContent: error.message }));
          }
        },
      }, el('summary', {}, el('time', { textContent: formatDate(change.time, true) }), el('span', { textContent: change.message, title: change.message })), box);
    };
    dialog.append(
      el('h2', { textContent: 'Verlauf und Gelöschtes' }),
      el('p', { textContent: 'Die letzten 100 Änderungen. Eine Zeile anklicken, um die Dateien zu sehen und Gelöschtes zurückzuholen. Wer es war, steht hier nicht, weil alle denselben Link benutzen.' }),
      el('div', { className: 'changes' }, ...(list.length ? list.map(line) : [el('p', { textContent: 'Noch keine Änderungen.' })])),
      el('div', { className: 'bar' }, el('button', { type: 'button', textContent: 'Schließen', onclick: () => dialog.close() })));
    document.body.append(dialog);
    dialog.showModal();
  }

  // Fragt nach und liefert den Wert des Feldes (ohne Feld: true) oder null bei Abbruch.
  function ask({ title, list, text, field, confirm, danger }) {
    return new Promise(resolve => {
      // Nicht auf das close-Ereignis warten, es kann verspätet kommen.
      const finish = answer => {
        resolve(answer);
        dialog.close();
        dialog.remove();
      };
      const form = el('form', {},
        el('h2', { textContent: title }),
        ...(list ? [el('ul', { className: 'list' }, ...list.map(t => el('li', { textContent: t })))] : []),
        ...(text ? [el('p', { textContent: text })] : []),
        ...(field ? [field] : []),
        el('div', { className: 'bar' },
          el('button', { type: 'button', textContent: 'Abbrechen', onclick: () => finish(null) }),
          el('button', { type: 'submit', className: danger ? 'danger' : 'primary', textContent: confirm })));
      const dialog = el('dialog', { 'aria-label': title }, form);
      form.onsubmit = event => {
        event.preventDefault();
        // Die Ordnerliste hat erst nach einem Klick einen Wert.
        if (dialog.open && (!field || field.value !== undefined)) finish(field ? field.value : true);
      };
      dialog.onclose = () => finish(null);
      document.body.append(dialog);
      dialog.showModal();
    });
  }

  // --- Admin-Bereich ---

  function setLock(next) {
    lock = next;
    client.setLock(next);
    showItems();
  }

  // Zweimal fragen, denn ein vertipptes Passwort hieße: Dateien für immer weg.
  async function askNewPassword(title, text) {
    const first = await ask({ title, text, field: passwordField('Neues Passwort', 'new-password'), confirm: 'Weiter' });
    if (first === null) return null;
    if (first.length < 10) throw new Error('Das Passwort braucht mindestens 10 Zeichen.');
    const second = await ask({ title: 'Passwort wiederholen', field: passwordField('Passwort wiederholen', 'new-password'), confirm: 'Bestätigen' });
    if (second === null) return null;
    if (second !== first) throw new Error('Die beiden Eingaben sind verschieden. Nichts wurde geändert.');
    return first;
  }

  function toggleAdmin() {
    if (lock) {
      setLock(null);
      return say('Admin-Modus beendet.');
    }
    run('Admin-Bereich wird gesucht …', async () => {
      const key = await client.readKey();
      if (key) {
        const password = await ask({ title: 'Admin-Modus', field: passwordField('Admin-Passwort', 'current-password'), confirm: 'Öffnen' });
        if (password === null) return '';
        const next = await unlock(key.text, password);
        keySha = key.sha;
        setLock(next);
      } else {
        const password = await askNewPassword('Admin-Bereich einrichten',
          'Dateien im Admin-Bereich werden mit diesem Passwort verschlüsselt. Wer es kennt, kann sie lesen. Geht es verloren, sind sie für immer weg. Mindestens 10 Zeichen.');
        if (password === null) return '';
        const created = await createKeyFile(password);
        keySha = await client.writeKey(created.text);
        lock = created.lock;
        client.setLock(lock);
        refresh();
      }
      open(ADMIN);
      return 'Admin-Modus ist an.';
    }, { reload: false });
  }

  function changePassword() {
    run('Passwort wird geändert …', async () => {
      const password = await askNewPassword('Admin-Passwort ändern', 'Danach gilt nur noch das neue Passwort, für alle.');
      if (password === null) return '';
      keySha = await client.writeKey(await lock.reseal(password), keySha);
      return 'Passwort ist geändert.';
    }, { reload: false });
  }

  async function newFolder() {
    const tab = current();
    const before = tab.path;
    const parent = fileAt(before) ? parentOf(before) : before;
    // Schon beim Tippen zeigen, wo es den Ordner schon gibt. Kein Verbot: „Übungen“ darf es in jedem Fach geben.
    const hint = el('div', { className: 'hint', hidden: true, role: 'status' });
    const close = action => () => {
      hint.closest('dialog').close();
      action();
    };
    const input = el('input', { required: true, 'aria-label': 'Name des Ordners', oninput: () => {
      // Nur Originale, und nichts, was schon hier liegt oder diesen Ordner enthält.
      const same = sameFolders(items, input.value).filter(f => inside(f) === f && !isAdmin(f) && parentOf(f) !== inside(parent) && !isWithin(inside(parent), f));
      hint.hidden = !same.length;
      hint.replaceChildren(
        el('p', { textContent: `„${plainName(input.value.trim())}“ gibt es schon. Soll hier derselbe Inhalt stehen, dann bitte nicht doppelt anlegen, sondern den Ordner hier auch anzeigen.` }),
        ...same.slice(0, 5).map(f => el('div', {},
          button('folder', route(f), { title: 'Diesen Ordner öffnen', onclick: close(() => open(f)) }),
          button('linked', 'Hier auch anzeigen', { className: 'primary', disabled: isAdmin(parent), onclick: close(() => linkTo(f, parent)) }))),
        ...(same.length > 5 ? [el('p', { textContent: `und ${same.length - 5} weitere` })] : []));
    } });
    const field = el('div', { className: 'route' }, input, hint);
    Object.defineProperty(field, 'value', { get: () => input.value });
    const name = await ask({ title: 'Neuer Ordner', field, confirm: 'Anlegen' });
    if (name !== null) run('Ordner wird angelegt …', async () => {
      await client.createFolder(inside(parent), name);
      // Danach den neuen Ordner zeigen, wenn inzwischen niemand woanders hingegangen ist.
      if (tab.path !== before) return;
      tab.path = join(parent, cleanName(name));
      history.pushState({ path: tab.path }, '');
      for (let p = parent; p; p = parentOf(p)) expanded.add(p);
    }, { done: 'Ordner ist angelegt.' });
  }

  // Derselbe Ordner an einer zweiten Stelle: Dort entsteht nur ein Verweis, der Inhalt bleibt, wo er ist.
  function linkTo(folder, parent) {
    run('Ordner wird verknüpft …', async () => {
      await client.linkFolder(inside(folder), inside(parent), baseName(folder));
      for (let p = parent; p; p = parentOf(p)) expanded.add(p);
    }, { done: `„${label(folder)}“ wird jetzt auch in „${parent ? label(parent) : 'Alle Bereiche'}“ angezeigt.` });
  }

  async function showElsewhere(path) {
    const parent = await chooseFolder([path], {
      title: `„${baseName(path)}“ auch anzeigen in`, confirm: 'Anzeigen', withRoot: true, names: ['Liegt in', 'Erscheint auch in'],
      text: 'Der Ordner wird nicht kopiert. An beiden Stellen steht derselbe Inhalt, Änderungen gelten für beide.',
      blocked: f => isAdmin(f) || isWithin(inside(f), inside(path)),
    });
    if (parent !== null) linkTo(path, parent);
  }

  async function rename(path) {
    const name = await ask({ title: 'Umbenennen', field: el('input', { required: true, value: baseName(path), 'aria-label': 'Neuer Name' }), confirm: 'Umbenennen' });
    if (name !== null) run('Wird umbenannt …', async () => {
      await client.move(self(path), parentOf(self(path)), name);
      follow(path, join(parentOf(path), cleanName(name)));
    }, { done: 'Umbenannt.' });
  }

  async function editTags(path) {
    // An einer gleichnamigen Verknüpfung sind die Tags des Originals gemeint, sie übernimmt den Namen dann von selbst.
    const original = originalOf(path);
    const at = original && baseName(original) === baseName(path) ? original : self(path);
    const known = allTags(items);
    const input = el('input', { value: tagsOf(baseName(path)).join(', '), placeholder: 'mit Komma trennen', 'aria-label': 'Tags', oninput: () => fill() });
    // Vorhandene Tags zum Anklicken, damit nicht „SPO4“ und „Spo-4“ nebeneinander entstehen.
    const chips = el('div', { className: 'chips' });
    const fill = () => {
      const mine = parseTags(input.value, known);
      swap(chips, ...known.map(tag => el('button', {
        type: 'button', className: 'tag', textContent: tag, 'data-key': tag, 'aria-pressed': String(mine.includes(tag)),
        onclick: () => {
          input.value = (mine.includes(tag) ? mine.filter(t => t !== tag) : [...mine, tag]).join(', ');
          fill();
        },
      })));
    };
    fill();
    const field = el('div', { className: 'route' }, input, ...(known.length ? [el('p', { textContent: 'Schon vorhanden, zum Anklicken:' }), chips] : []));
    Object.defineProperty(field, 'value', { get: () => parseTags(input.value, known) });
    const isFile = Boolean(fileAt(path));
    const tags = await ask({
      title: `Tags für „${plainName(baseName(path))}“`,
      text: isFile ? 'Gilt nur für diese Datei. Meist reicht ein Tag am Ordner.' : 'Gilt für den Ordner und alles darin. Die Tags stehen in eckigen Klammern im Namen.',
      field, confirm: 'Speichern',
    });
    if (tags === null) return;
    const name = withTags(baseName(path), tags, isFile);
    if (name !== baseName(path)) run('Tags werden gespeichert …', async () => {
      await client.move(at, parentOf(at), name);
      follow(path, join(parentOf(path), cleanName(name)));
    }, { done: 'Tags sind gespeichert.' });
  }

  function moveItems(paths, target) {
    if (paths.every(p => inside(parentOf(p)) === inside(target))) return;
    if (!target && paths.some(p => fileAt(p))) return say('Dateien brauchen einen Ordner. Bitte einen Ordner als Ziel wählen.', true);
    const what = paths.length === 1 ? `„${label(paths[0])}“` : `${paths.length} Einträge`;
    run(`${what} wird nach „${target ? label(target) : 'Alle Bereiche'}“ verschoben …`, async () => {
      await client.move(ownPaths(paths), inside(target));
      for (const p of topmost(paths)) follow(p, join(target, baseName(p)));
      selected.clear();
    }, { done: 'Verschoben.' });
  }

  // Zielordner als eingerückte Liste statt Auswahlfeld: lange Namen brechen um, die Ebenen sind zu sehen.
  async function chooseFolder(paths, { title, text, confirm, withRoot, names, blocked }) {
    const here = f => paths.every(p => inside(parentOf(p)) === inside(f));
    const byLevel = (a, b) => {
      const [x, y] = [a.split('/'), b.split('/')];
      for (let i = 0; i < Math.min(x.length, y.length); i++) if (x[i] !== y[i]) return x[i].localeCompare(y[i], 'de', { numeric: true });
      return x.length - y.length;
    };
    const box = el('div', { className: 'picker', role: 'listbox', 'aria-label': 'Zielordner' });
    const to = el('strong', { textContent: 'bitte unten wählen' });
    const choose = (node, value) => {
      for (const n of box.children) n.setAttribute('aria-selected', String(n === node));
      box.value = value;
      to.textContent = route(value);
    };
    const option = (value, name, depth) => {
      const node = el('button', {
        type: 'button', role: 'option', 'aria-selected': 'false', disabled: here(value), title: pretty(value) || name,
        onclick: () => choose(node, value),
        ondblclick: () => {
          choose(node, value);
          box.closest('form').requestSubmit();
        },
      }, icon(folderIcon(value)), el('span', { textContent: name }), ...(here(value) ? [el('small', { textContent: 'liegt hier' })] : []));
      node.style.setProperty('--depth', depth);
      return node;
    };
    if (withRoot) box.append(option('', 'Alle Bereiche', 0));
    for (const f of allFolders(items).filter(f => !blocked(f)).sort(byLevel)) box.append(option(f, label(f), f.split('/').length - (withRoot ? 0 : 1)));
    if (![...box.children].some(n => !n.disabled)) {
      say('Es gibt keinen anderen Ordner als Ziel.', true);
      return null;
    }
    const field = el('div', { className: 'route' },
      el('p', { textContent: names[0] }), el('ul', {}, ...atMost(paths.map(route), 5).map(t => el('li', { textContent: t }))),
      el('p', { textContent: names[1] }), to, box);
    Object.defineProperty(field, 'value', { get: () => box.value });
    return ask({ title, text, field, confirm });
  }

  async function move(paths) {
    const what = paths.length === 1 ? `„${baseName(paths[0])}“` : `${paths.length} Einträge`;
    const target = await chooseFolder(paths, {
      title: `${what} verschieben`, confirm: 'Verschieben', names: ['Von', 'Nach'],
      withRoot: paths.every(p => !fileAt(p) && parentOf(p) && !isAdmin(p)),
      blocked: f => paths.some(p => isWithin(f, p) || isWithin(inside(f), self(p)) || isAdmin(f) !== isAdmin(p)),
    });
    if (target !== null) moveItems(paths, target);
  }

  async function remove(paths) {
    const own = ownPaths(paths);
    const files = all.filter(i => i.name !== KEEP && linkTarget(i.path) === null && own.some(p => isWithin(i.path, p))).length;
    const onlyLinks = own.every(p => links.has(p));
    const others = [...links].filter(([l, t]) => own.some(p => isWithin(t, p)) && !own.some(p => isWithin(l, p))).map(([l]) => route(l));
    const what = paths.length === 1 ? `„${baseName(paths[0])}“` : `${paths.length} Einträge`;
    const list = atMost(paths.map(p => `${fileAt(p) ? 'Datei' : originalOf(p) ? 'Verknüpfung' : 'Ordner'}: ${route(p)}`), 8);
    const text = onlyLinks ? 'Nur die Anzeige an dieser Stelle verschwindet. Das Original und sein Inhalt bleiben.'
      : `${others.length ? `Achtung, wird auch hier angezeigt und verschwindet dort mit: ${atMost(others, 5).join(', ')}. ` : ''}${paths.length === 1 && fileAt(paths[0]) ? 'Die Datei wird' : `Das wird mit allem darin (${countFiles(files)})`} für alle gelöscht. Vorher kommt eine Kopie ins Archiv. Über „Verlauf und Gelöschtes“ oben rechts lässt es sich zurückholen.`;
    // Tabs mit Gelöschtem zeigen danach von selbst den nächsten Ordner darüber.
    if (await ask({ title: `${what} löschen?`, list, text, confirm: 'Löschen', danger: true })) run('Wird gelöscht …', async () => {
      progress.value = 0;
      progress.hidden = false;
      const archived = await client.remove(own, share => {
        progress.value = share;
        say(`Wird ins Archiv kopiert … ${Math.round(share * 100)} %`);
      });
      selected.clear();
      return onlyLinks ? 'Verknüpfung ist entfernt, das Original ist noch da.' : archived ? 'Gelöscht, eine Kopie liegt im Archiv.' : 'Gelöscht. Es gibt keine Kopie im Archiv, weil der Link das Repo „archiv“ nicht erreicht. Zurückholen geht über den Verlauf.';
    });
  }

  // --- Ereignisse ---

  searchBox.oninput = () => {
    // Beim Weitertippen bleiben die Filter, beim Anfangen und Leeren nicht.
    const query = Boolean(searchBox.value.trim());
    if (query !== searching) resetFilter(query);
    showMenu(false);
    render();
  };
  picker.onchange = () => {
    upload([...picker.files]);
    picker.value = '';
  };
  addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (selected.size && !document.querySelector('dialog[open]')) {
      selected.clear();
      render();
    }
    if (!menuOpen()) return;
    showMenu(false);
    menuButton.focus();
  });
  // Nur Dateien vom Rechner werden hochgeladen. Ein Bild aus der Seite gibt der Browser beim Ziehen auch als Datei aus, es käme doppelt an.
  addEventListener('dragstart', event => event.preventDefault());
  addEventListener('dragover', event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    root.classList.add('drop');
  });
  addEventListener('dragleave', event => {
    if (!event.relatedTarget) root.classList.remove('drop');
  });
  addEventListener('drop', event => {
    event.preventDefault();
    root.classList.remove('drop');
    if (event.dataTransfer.types.includes('Files')) dropFiles(event);
  });
  addEventListener('beforeunload', event => {
    if (!progress.hidden) event.preventDefault();
  });
  addEventListener('popstate', event => open(event.state?.path ?? '', true));

  history.replaceState({ path: '' }, '');
  // Schlägt das Laden fehl, bleibt die Liste leer statt „Noch nichts da“ zu zeigen.
  return run('Wird geladen …', async () => {
    await client.load();
    refresh();
  }, { reload: false });
}
