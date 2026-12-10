// Oberfläche: links der Ordnerbaum, in der Mitte Tabs (auch nebeneinander), rechts Aktionen und Dateitypen.
// Dateinamen und Inhalte kommen nur als Text in die Seite, nie als HTML:
// fremdes HTML könnte sonst den Schlüssel aus dem Link auslesen.
import { ADMIN, AUDIOS, IMAGES, KEEP, KEY_FILE, MB, VIDEOS, allFolders, baseName, cleanName, extension, isAdmin, join, listFolder, parentOf, previewKind, search } from './tree.js';
import { parseMarkdown } from './markdown.js';
import { docParagraphs } from './doc.js';
import { createKeyFile, unlock } from './lock.js';

const ICONS = {
  folder: 'M3 6h6l2 2h10v11H3z',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4',
  pdf: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6',
  word: 'M6 3h8l4 4v14H6zM14 3v4h4M8.5 11l1.5 6 2-4.5 2 4.5 1.5-6',
  image: 'M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 4M15 9h.01',
  code: 'M8 7l-5 5 5 5M16 7l5 5-5 5M14 5l-4 14',
  archive: 'M5 9h14v11H5zM3 4h18v5H3zM10 13h4',
  media: 'M7 4l13 8-13 8z',
  chevron: 'M9 6l6 6-6 6',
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
  split: 'M4 4h16v16H4zM12 4v16',
  check: 'M5 12l5 5 9-10',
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
  image: IMAGES,
  media: [...VIDEOS, ...AUDIOS],
  code: ['java', 'js', 'ts', 'py', 'c', 'cpp', 'h', 'cs', 'json', 'xml', 'html', 'css'],
  archive: ['zip', 'rar', '7z', 'tar', 'gz', 'jar'],
};
// Eigene Ziehdaten, damit Verschieben und Tab-Ziehen nicht mit Datei-Uploads verwechselt werden.
const DRAG = 'application/x-ablage-pfade';
const DRAG_TAB = 'application/x-ablage-tab';
const MAX_GROUPS = 4;
const VIEWER = new URL('../viewer.html', import.meta.url).href;

// Lädt ein klassisches Skript aus vendor/ erst, wenn es gebraucht wird.
const scripts = new Map();
const loadScript = name => scripts.get(name) ?? scripts.set(name, new Promise((resolve, reject) => document.head.append(el('script', {
  src: new URL('../vendor/' + name, import.meta.url).href, onload: resolve, onerror: () => reject(new Error('Die Vorschau konnte nicht geladen werden. Bitte die Seite neu laden.')),
})))).get(name);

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
const label = path => baseName(pretty(path));
// Jedes verschlüsselte Teil ist 28 Byte größer (Zufallswert und Prüfsumme).
const realSize = item => item.size - (isAdmin(item.path) ? 28 * item.blobs.length : 0);
const passwordField = (name, autocomplete) => el('input', { type: 'password', required: true, autocomplete, 'aria-label': name });
const clamp = (value, min, max) => Math.min(Math.max(value, min), max);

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
  let lock = null; // offener Admin-Bereich
  let keySha = null; // Stand der Schlüsseldatei beim Öffnen
  let path = ''; // was im gewählten Tab offen ist: Ordner oder Datei
  let type = null; // gewählter Dateityp
  let deep = false; // Dateitypen auch aus Unterordnern
  let busy = false;
  let sayTimer;
  let nextId = 1;
  // Ansichten nebeneinander, jede mit eigenen Tabs. Ein Tab ist wie ein Browser-Tab: ein Ordner oder eine Datei.
  const groups = [{ tabs: [{ id: 0, path: '' }], active: 0, size: 1 }];
  let focus = 0;
  const views = new Map(); // Vorschau je Tab
  const expanded = new Set();
  const asText = new Set(); // Dateien, die jemand als Text sehen wollte
  const selected = new Set();
  let anchor = null; // Ausgangspunkt für Umschalt-Klick

  const menuButton = el('button', { type: 'button', className: 'menu', 'aria-label': 'Ordner anzeigen', 'aria-expanded': 'false', 'aria-controls': 'tree', onclick: () => showMenu(!menuOpen()) }, icon('menu'));
  const searchBox = el('input', { type: 'search', placeholder: 'Suchen, z. B. SE Games', 'aria-label': 'Dateien suchen' });
  const picker = el('input', { type: 'file', multiple: true, hidden: true });
  const uploadButton = button('upload', 'Hochladen', { className: 'primary', onclick: () => picker.click() });
  const folderButton = button('add', 'Neuer Ordner', { className: 'new', 'aria-label': 'Neuer Ordner', onclick: newFolder });
  const adminButton = el('button', { type: 'button', className: 'admin', onclick: toggleAdmin }, icon('lock'));
  const tree = el('nav', { id: 'tree', 'aria-label': 'Ordner' });
  const sizer = el('div', { className: 'sizer', role: 'separator', tabIndex: 0, 'aria-orientation': 'vertical', 'aria-label': 'Breite der Ordnerleiste', title: 'Ziehen, um die Breite zu ändern' });
  const sideSizer = el('div', { className: 'sizer side-sizer', role: 'separator', tabIndex: 0, 'aria-orientation': 'vertical', 'aria-label': 'Breite der rechten Spalte', title: 'Ziehen, um die rechte Spalte breiter, schmaler oder ganz zu zu machen. Doppelklick: auf oder zu.' });
  const crumbs = el('nav', { className: 'crumbs', 'aria-label': 'Pfad' });
  const title = el('h1', { tabIndex: -1 });
  const body = el('div', { className: 'body' });
  const side = el('aside', { 'aria-label': 'Aktionen und Dateitypen' });
  const page = el('main', {}, el('div', { className: 'head' }, crumbs, title), sideSizer, side, body);
  const status = el('p', { className: 'status', role: 'status' });
  const progress = el('progress', { hidden: true, max: 1, 'aria-label': 'Fortschritt' });
  root.classList.add('app');
  root.replaceChildren(
    el('header', {}, menuButton, el('button', { type: 'button', className: 'brand', textContent: 'Dateiablage', onclick: () => open('') }), searchBox, adminButton, folderButton, uploadButton, picker),
    tree, sizer, page, el('div', { className: 'toast' }, status, progress),
  );

  // Breiten der Leisten: ziehen oder Pfeiltasten. Gemerkt werden nur Breiten, nie der Schlüssel.
  function setWidth(name, px, min, max) {
    const width = Math.round(clamp(px, min, max));
    root.style.setProperty(name, width + 'px');
    if (name === '--aside') root.classList.toggle('side-closed', width === 0);
    localStorage.setItem('ablage' + name, width);
  }
  const treeWidth = px => setWidth('--tree', px, 160, innerWidth * 0.6);
  // Unter 80 px klappt die rechte Spalte ganz zu, dann hat eine Vorschau die volle Breite.
  const sideWidth = px => setWidth('--aside', px < 80 ? 0 : px, 0, innerWidth * 0.4);
  if (localStorage.getItem('ablage--tree')) treeWidth(Number(localStorage.getItem('ablage--tree')));
  if (localStorage.getItem('ablage--aside')) sideWidth(Number(localStorage.getItem('ablage--aside')));
  dragHandle(sizer, event => treeWidth(event.clientX - root.getBoundingClientRect().left));
  dragHandle(sideSizer, event => sideWidth(page.getBoundingClientRect().right - parseFloat(getComputedStyle(page).paddingRight) - event.clientX));
  sizer.onkeydown = event => {
    const step = { ArrowLeft: -16, ArrowRight: 16 }[event.key];
    if (step) treeWidth(tree.offsetWidth + step);
  };
  sideSizer.onkeydown = event => {
    const step = { ArrowLeft: 16, ArrowRight: -16 }[event.key];
    if (step) sideWidth((root.classList.contains('side-closed') ? 64 : side.offsetWidth) + step);
  };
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

  // --- Tabs ---

  const activeTab = group => group.tabs.find(t => t.id === group.active);
  const current = () => activeTab(groups[focus]);
  const fileAt = p => items?.find(i => i.path === p);
  const exists = p => !p || items.some(i => i.path === p || i.path.startsWith(p + '/'));

  function addTab(index, target) {
    const group = groups[index];
    const tab = { id: nextId++, path: target };
    group.tabs.splice(group.tabs.indexOf(activeTab(group)) + 1, 0, tab);
    group.active = tab.id;
    focus = index;
    return tab;
  }

  // Nimmt einen Tab heraus. Eine leere Ansicht verschwindet, die letzte behält einen Tab.
  function takeTab(index, id) {
    const group = groups[index];
    const at = group.tabs.findIndex(t => t.id === id);
    const [tab] = group.tabs.splice(at, 1);
    if (!group.tabs.length) {
      if (groups.length > 1) {
        groups.splice(index, 1);
        if (focus >= index && focus > 0) focus--;
      } else addTab(index, '');
    } else if (group.active === id) group.active = group.tabs[Math.max(0, at - 1)].id;
    return tab;
  }

  function showTab(index, id) {
    groups[index].active = id;
    focus = index;
    selected.clear();
    type = null;
    searchBox.value = '';
    render();
  }

  function closeTab(index, id) {
    dropView(id);
    takeTab(index, id);
    selected.clear();
    render();
  }

  // Verschiebt einen Tab in eine andere Ansicht, oder mit to = groups.length in eine neue rechts daneben.
  function moveTab(from, id, to) {
    if (to === groups.length) {
      if (groups.length >= MAX_GROUPS) return say(`Mehr als ${MAX_GROUPS} Ansichten nebeneinander gehen nicht.`, true);
      groups.push({ tabs: [], active: null, size: 1 });
    }
    if (from === to) return showTab(to, id);
    const target = groups[to];
    const tab = takeTab(from, id);
    target.tabs.push(tab);
    target.active = tab.id;
    focus = groups.indexOf(target);
    selected.clear();
    render();
  }

  function split() {
    if (groups.length >= MAX_GROUPS) return say(`Mehr als ${MAX_GROUPS} Ansichten nebeneinander gehen nicht.`, true);
    groups.splice(focus + 1, 0, { tabs: [], active: null, size: 1 });
    addTab(focus + 1, path);
    selected.clear();
    render();
  }

  // --- Auswahl ---

  function toggleSelect(target) {
    if (!selected.delete(target)) selected.add(target);
    anchor = target;
    render();
  }

  // Umschalt-Klick: alles zwischen dem zuletzt gewählten und diesem Eintrag, in der Reihenfolge auf dem Bildschirm.
  function selectRange(target, node) {
    const order = [...node.closest('nav, .content').querySelectorAll('[data-path]')].map(n => n.getAttribute('data-path'));
    const from = order.indexOf(anchor);
    const to = order.indexOf(target);
    if (from < 0) return toggleSelect(target);
    order.slice(Math.min(from, to), Math.max(from, to) + 1).forEach(p => selected.add(p));
    render();
  }

  const canDrop = event => !busy && (event.dataTransfer.types.includes(DRAG) || event.dataTransfer.types.includes('Files'));

  // Klick öffnet, Strg-Klick wählt aus, Umschalt-Klick wählt einen Bereich, Mittelklick öffnet in neuem Tab.
  // Ziehen verschiebt; Ordner nehmen Gezogenes und Dateien vom Rechner an.
  function entry(target, isFolder) {
    const props = {
      'data-path': target,
      draggable: true,
      onclick: event => {
        if (event.ctrlKey || event.metaKey) return toggleSelect(target);
        if (event.shiftKey) return selectRange(target, event.currentTarget);
        open(target);
      },
      onmousedown: event => event.button === 1 && event.preventDefault(),
      onauxclick: event => {
        if (event.button !== 1) return;
        event.preventDefault();
        open(target, false, true);
      },
      ondragstart: event => {
        event.dataTransfer.setData(DRAG, JSON.stringify(selected.has(target) ? [...selected] : [target]));
        event.dataTransfer.effectAllowed = 'copyMove';
      },
    };
    return isFolder ? { ...props, ...dropTarget(target) } : props;
  }

  function dropTarget(folder) {
    return {
      ondragover: event => {
        if (!canDrop(event)) return;
        event.preventDefault();
        event.stopPropagation();
        event.currentTarget.classList.add('target');
      },
      ondragleave: event => event.currentTarget.classList.remove('target'),
      ondrop: event => {
        event.currentTarget.classList.remove('target');
        if (!canDrop(event)) return;
        event.preventDefault();
        event.stopPropagation();
        root.classList.remove('drop');
        const moving = event.dataTransfer.getData(DRAG);
        if (moving) moveItems(JSON.parse(moving), folder);
        else dropFiles(event, folder);
      },
    };
  }

  // --- Anzeige ---

  function render() {
    for (const group of groups) for (const tab of group.tabs) while (items && !exists(tab.path)) tab.path = parentOf(tab.path);
    path = current().path;
    const query = searchBox.value.trim();
    const item = fileAt(path);
    const folder = item ? parentOf(path) : path;

    folderButton.disabled = busy || !items || Boolean(query);
    uploadButton.disabled = busy || !items || Boolean(query) || !folder;
    uploadButton.title = folder ? `In „${label(folder)}“ hochladen` : 'Zum Hochladen zuerst einen Ordner öffnen';
    adminButton.disabled = busy || !items;
    adminButton.title = lock ? 'Admin-Modus beenden' : 'Admin-Modus';
    adminButton.setAttribute('aria-label', adminButton.title);
    adminButton.setAttribute('aria-pressed', String(Boolean(lock)));
    if (!items) return;
    for (const p of selected) if (!exists(p)) selected.delete(p);
    for (const [id, view] of views) {
      const tab = groups.flatMap(g => g.tabs).find(t => t.id === id);
      const file = tab && fileAt(tab.path);
      if (!file || view.key !== viewKey(file)) dropView(id);
    }

    swap(tree, branch(''), ...selectionBar());

    const parents = [];
    if (path && !query) for (let p = parentOf(path); ; p = parentOf(p)) {
      parents.unshift(p);
      if (!p) break;
    }
    swap(crumbs, ...parents.map(p =>
      el('button', { type: 'button', 'data-key': p, textContent: p ? label(p) : 'Alle Bereiche', onclick: () => open(p), ...dropTarget(p) })));
    title.textContent = query ? `Suche nach „${query}“` : path ? label(path) : 'Alle Bereiche';

    const inFolder = i => (deep ? !folder || i.path.startsWith(folder + '/') : parentOf(i.path) === folder);
    const scope = search(items, query).filter(i => query || inFolder(i));
    const types = Map.groupBy(scope, i => extension(i.name));
    if (!types.has(type)) type = null;

    const focused = item && !query ? showFile(item, current())
      : query || type !== null ? showFiles(type === null ? scope : types.get(type))
        : showFolder(folder);
    groups.forEach((group, index) => {
      const tab = activeTab(group);
      const file = fileAt(tab.path);
      renderGroup(group, index, index === focus ? focused : file ? showFile(file, tab) : showFolder(tab.path));
    });
    const wanted = groups.flatMap((g, i) => (i ? [g.sizer, g.el] : [g.el]));
    // Nur bei Änderung neu einhängen, sonst lädt ein PDF jedes Mal neu.
    if (body.children.length !== wanted.length || wanted.some((n, i) => body.children[i] !== n)) body.replaceChildren(...wanted);
    root.classList.toggle('split', groups.length > 1);

    const below = !query && search(items, '').some(i => (!folder || i.path.startsWith(folder + '/')) && parentOf(i.path) !== folder);
    renderSide(query ? null : item, query ? '' : path, types, below);
  }

  function makeGroup(group) {
    group.bar = el('div', { className: 'tabs' });
    group.content = el('div', { className: 'content' });
    group.el = el('section', { className: 'pane' }, group.bar, group.content);
    // Ein Tab lässt sich auf eine andere Ansicht ziehen; Dateien und Ordner auf die Tab-Leiste öffnen dort einen Tab.
    const accepts = event => event.dataTransfer.types.includes(DRAG_TAB) || (event.dataTransfer.types.includes(DRAG) && group.bar.contains(event.target));
    group.el.ondragover = event => {
      if (!accepts(event)) return;
      event.preventDefault();
      group.el.classList.add('target');
    };
    group.el.ondragleave = event => !group.el.contains(event.relatedTarget) && group.el.classList.remove('target');
    group.el.ondrop = event => {
      group.el.classList.remove('target');
      if (!accepts(event)) return;
      event.preventDefault();
      const to = groups.indexOf(group);
      const tab = event.dataTransfer.getData(DRAG_TAB);
      if (tab) {
        const [from, id] = JSON.parse(tab);
        return moveTab(from, id, to);
      }
      for (const p of JSON.parse(event.dataTransfer.getData(DRAG))) addTab(to, p);
      selected.clear();
      render();
    };
    // Ein Klick in eine andere Ansicht wählt sie zuerst aus. Capture: Das Ereignis erreicht sein Ziel trotzdem.
    group.el.addEventListener('click', () => {
      const at = groups.indexOf(group);
      if (at !== focus) showTab(at, group.active);
    }, true);
    group.sizer = dragHandle(el('div', { className: 'pane-sizer', role: 'separator', 'aria-orientation': 'vertical', title: 'Ziehen, um die Breite zu ändern' }), event => {
      const at = groups.indexOf(group);
      const left = groups[at - 1];
      const box = left.el.getBoundingClientRect();
      const total = box.width + group.el.getBoundingClientRect().width;
      const share = clamp(event.clientX - box.left, 160, total - 160) / total;
      const sum = left.size + group.size;
      left.size = sum * share;
      group.size = sum - left.size;
      left.el.style.flexGrow = left.size;
      group.el.style.flexGrow = group.size;
    });
  }

  function renderGroup(group, index, content) {
    if (!group.el) makeGroup(group);
    group.el.classList.toggle('focused', index === focus);
    group.el.style.flexGrow = group.size;
    const tabs = group.tabs.map(tab => {
      const name = tab.path ? label(tab.path) : 'Alle Bereiche';
      const file = fileAt(tab.path);
      return el('div', { className: 'tab', draggable: true, ondragstart: event => event.dataTransfer.setData(DRAG_TAB, JSON.stringify([groups.indexOf(group), tab.id])) },
        el('button', {
          type: 'button', className: 'tab-name', title: pretty(tab.path) || name, 'data-key': 'tab ' + tab.id, 'aria-current': String(tab.id === group.active),
          onclick: () => showTab(groups.indexOf(group), tab.id),
          onmousedown: event => event.button === 1 && event.preventDefault(),
          onauxclick: event => event.button === 1 && closeTab(groups.indexOf(group), tab.id),
        }, icon(file ? iconFor(extension(file.name)) : tab.path === ADMIN ? 'lock' : 'folder'), el('span', { textContent: name })),
        iconButton('close', `Tab „${name}“ schließen`, { className: 'tab-close', 'data-key': 'close ' + tab.id, onclick: () => closeTab(groups.indexOf(group), tab.id) }));
    });
    swap(group.bar, ...tabs,
      iconButton('plus', 'Neuer Tab', {
        className: 'tab-add', 'data-key': 'add',
        onclick: () => {
          addTab(groups.indexOf(group), activeTab(group).path);
          render();
        },
      }),
      iconButton('split', 'Rechts daneben öffnen (Tabs lassen sich auch hierher ziehen)', {
        className: 'tab-split', 'data-key': 'split',
        onclick: () => {
          focus = groups.indexOf(group);
          split();
        },
        ondragover: event => {
          if (!event.dataTransfer.types.includes(DRAG_TAB)) return;
          event.preventDefault();
          event.stopPropagation();
        },
        ondrop: event => {
          const tab = event.dataTransfer.getData(DRAG_TAB);
          if (!tab) return;
          event.preventDefault();
          event.stopPropagation();
          group.el.classList.remove('target');
          const [from, id] = JSON.parse(tab);
          moveTab(from, id, groups.length);
        },
      }));
    // Eine fertige Vorschau nur einsetzen, wenn sie neu ist, sonst lädt ein PDF jedes Mal neu.
    if (content.length === 1 && content[0].classList.contains('preview')) {
      if (group.content.firstChild !== content[0] || group.content.children.length !== 1) group.content.replaceChildren(content[0]);
    } else swap(group.content, ...content);
  }

  function branch(folder) {
    const { folders, files } = listFolder(items, folder);
    const link = (target, name, iconName, isFolder) => {
      const node = button(selected.has(target) ? 'check' : iconName, name, { className: 'link', title: name, 'data-key': target, ...entry(target, isFolder) });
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
          swap(tree, branch(''), ...selectionBar());
        },
      }, icon('chevron'));
      return el('li', {}, el('div', { className: 'row' }, toggle, link(target, label(target), target === ADMIN ? 'lock' : 'folder', true)), ...(isOpen ? [branch(target)] : []));
    };
    const fileEntry = item => el('li', {}, el('div', { className: 'row' }, link(item.path, item.name, iconFor(extension(item.name)), false)));
    return el('ul', {}, ...folders.map(folderEntry), ...files.map(fileEntry));
  }

  // Unten in der linken Leiste: was ausgewählt ist, mit den Aktionen dazu.
  const selectionBar = () => (selected.size ? [el('div', { className: 'chosen' },
    el('strong', { textContent: `${selected.size} ausgewählt` }),
    button('move', 'Verschieben', { 'data-key': 'chosen move', disabled: busy, onclick: () => move([...selected]) }),
    button('remove', 'Löschen', { 'data-key': 'chosen remove', disabled: busy, onclick: () => remove([...selected]) }),
    iconButton('close', 'Auswahl aufheben', { 'data-key': 'chosen close', onclick: () => {
      selected.clear();
      render();
    } }))] : []);

  const checkbox = (target, name) => el('input', {
    type: 'checkbox', className: 'pick', checked: selected.has(target), 'data-key': 'pick ' + target, 'aria-label': `„${name}“ auswählen`,
    onchange: () => toggleSelect(target),
  });

  function fileRow(item, showPath) {
    const name = el('span', { textContent: item.name });
    if (showPath) name.append(el('small', { textContent: pretty(parentOf(item.path)).replaceAll('/', ' › ') }));
    return el('li', { className: selected.has(item.path) ? 'selected' : '' }, checkbox(item.path, item.name),
      el('button', { type: 'button', 'data-key': item.path, ...entry(item.path, false) },
        icon(iconFor(extension(item.name))), name, el('span', { className: 'size', textContent: formatSize(realSize(item)) })));
  }

  const showFiles = files => [files.length ? el('ul', { className: 'files' }, ...files.map(f => fileRow(f, true))) : note('Nichts gefunden.')];

  function showFolder(folder) {
    const { folders, files } = listFolder(items, folder);
    const card = name => {
      const target = join(folder, name);
      return el('li', { className: selected.has(target) ? 'selected' : '' }, checkbox(target, label(target)),
        el('button', { type: 'button', 'data-key': target, ...entry(target, true) },
          icon(target === ADMIN ? 'lock' : 'folder'), el('span', {}, label(target), el('small', { textContent: contents(listFolder(items, target)) }))));
    };
    const parts = [];
    if (folders.length) parts.push(el('ul', { className: 'cards' }, ...folders.map(card)));
    if (files.length) parts.push(el('ul', { className: 'files' }, ...files.map(f => fileRow(f, false))));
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
        else if (mine.url) URL.revokeObjectURL(mine.url);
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
    } else if (kind === 'docx') {
      // Abgeschotteter Rahmen (nur Skripte, fremder Ursprung): Er bekommt die Datei, sonst nichts von der Seite.
      const frame = el('iframe', { src: VIEWER, sandbox: 'allow-scripts', title: item.name });
      const data = await blob.arrayBuffer();
      frame.onload = () => frame.contentWindow.postMessage(data, '*');
      mine.node = el('div', { className: 'frame doc' }, frame);
    } else if (kind === 'doc') {
      await loadScript('cfb.js');
      const paragraphs = docParagraphs(new Uint8Array(await blob.arrayBuffer()), globalThis.CFB);
      mine.node = el('article', {}, el('p', { className: 'hint', textContent: 'Alte Word-Datei: nur der Text, ohne Formatierung und Bilder.' }),
        ...paragraphs.map(text => el('p', { textContent: text })));
    } else {
      mine.url = URL.createObjectURL(new Blob([blob], { type: MIME[ext] }));
      // PDF und Video stecken in einem Rahmen, den man unten länger ziehen kann; die Breite folgt der Ansicht.
      mine.node = kind === 'image' ? el('img', { src: mine.url, alt: item.name })
        : kind === 'audio' ? el('audio', { src: mine.url, controls: true })
        : el('div', { className: 'frame' }, kind === 'pdf' ? el('iframe', { src: mine.url, title: item.name }) : el('video', { src: mine.url, controls: true }));
    }
    mine.blob = blob;
  }

  // --- Rechte Spalte ---

  function renderSide(item, target, types, below) {
    const section = (name, className, ...children) => el('section', { className }, el('h2', { textContent: name }), ...children);
    const action = (name, label, onclick) => button(name, label, { 'data-key': name, disabled: busy, onclick });
    const sections = [];
    if (selected.size) sections.push(section(`${selected.size} ausgewählt`, 'actions',
      action('move', 'Verschieben', () => move([...selected])),
      action('remove', 'Löschen', () => remove([...selected])),
      action('close', 'Auswahl aufheben', () => {
        selected.clear();
        render();
      })));
    if (target === ADMIN) sections.push(section('Admin-Bereich', 'actions',
      el('p', { textContent: 'Alles hier ist mit dem Admin-Passwort verschlüsselt.' }),
      action('lock', 'Passwort ändern', changePassword)));
    else if (target) sections.push(section(item ? 'Datei' : 'Ordner', 'actions',
      ...(item ? [el('p', { textContent: `${typeLabel(extension(item.name))}, ${formatSize(realSize(item))}` }), action('download', 'Herunterladen', () => download(item))] : []),
      action('rename', 'Umbenennen', () => rename(target)),
      action('move', 'Verschieben', () => move([target])),
      action('remove', 'Löschen', () => remove([target]))));
    if (!item && groups[focus].content.querySelector('.pick')) sections.push(section('Auswahl', 'actions',
      el('p', { textContent: 'Auch mit Strg-Klick und Umschalt-Klick.' }),
      action('check', 'Alle auswählen', () => {
        groups[focus].content.querySelectorAll('[data-path]').forEach(n => selected.add(n.getAttribute('data-path')));
        render();
      })));

    const view = views.get(current().id);
    const headings = item && view?.node.matches('article') ? [...view.node.querySelectorAll('h2, h3')] : [];
    if (headings.length > 1) sections.push(section('Auf dieser Seite', 'outline', ...headings.map((h, i) =>
      el('button', { type: 'button', className: h.localName, 'data-key': 'heading ' + i, textContent: h.textContent, onclick: () => h.scrollIntoView() }))));

    const typeButton = ext => el('button', {
      type: 'button', 'data-key': 'type ' + ext, 'aria-pressed': String(type === ext),
      onclick: () => {
        const next = type === ext ? null : ext;
        if (item) open(parentOf(item.path));
        type = next;
        render();
      },
    }, icon(iconFor(ext)), el('span', { textContent: typeLabel(ext) }), el('span', { className: 'size', textContent: types.get(ext).length }));
    const deepBox = el('label', { className: 'deep' }, el('input', {
      type: 'checkbox', checked: deep, 'data-key': 'deep',
      onchange: event => {
        deep = event.target.checked;
        render();
      },
    }), 'Mit Unterordnern');
    if (types.size || below || deep) sections.push(section('Dateitypen', 'types',
      ...(below || deep ? [deepBox] : []),
      ...(types.size ? [...types.keys()].sort().map(typeButton) : [el('p', { textContent: 'Keine Dateien direkt hier.' })])));
    swap(side, ...sections);
  }

  function open(target, fromHistory = false, inNewTab = false) {
    if (!fromHistory && target !== path) history.pushState({ path: target }, '');
    const stayInTree = tree.contains(document.activeElement) && !menuOpen();
    if (inNewTab) addTab(focus, target);
    else current().path = target;
    type = null;
    selected.clear();
    searchBox.value = '';
    for (let p = fileAt(target) ? parentOf(target) : target; p; p = parentOf(p)) expanded.add(p);
    showMenu(false);
    if (!busy) say('');
    render();
    groups[focus].content.scrollTop = 0;
    if (!stayInTree) title.focus({ preventScroll: true });
  }

  // Nach Umbenennen oder Verschieben zeigen alle Tabs dorthin, wo das Geöffnete jetzt ist.
  function follow(from, to) {
    for (const tab of groups.flatMap(g => g.tabs))
      if (tab.path === from || tab.path.startsWith(from + '/')) tab.path = to + tab.path.slice(from.length);
    for (let p = parentOf(to); p; p = parentOf(p)) expanded.add(p);
    history.replaceState({ path: current().path }, '');
  }

  // --- Vorgänge ---

  function showItems() {
    const before = JSON.stringify(items);
    items = all.filter(i => (lock ? i.path !== KEY_FILE : !i.path.startsWith(ADMIN)));
    if (JSON.stringify(items) !== before) render();
  }

  // Nach einer Änderung kennt der Client den neuen Stand schon. Alles neu lesen nur beim Öffnen und bei F5.
  function refresh() {
    all = client.items();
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
      const paths = await client.upload(files, target, (done, total) => {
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

  // Fragt nach und liefert den Wert des Feldes (ohne Feld: true) oder null bei Abbruch.
  function ask({ title, text, field, confirm, danger }) {
    return new Promise(resolve => {
      // Nicht auf das close-Ereignis warten, es kann verspätet kommen.
      const finish = answer => {
        resolve(answer);
        dialog.close();
        dialog.remove();
      };
      const form = el('form', {},
        el('h2', { textContent: title }),
        ...(text ? [el('p', { textContent: text })] : []),
        ...(field ? [field] : []),
        el('div', { className: 'bar' },
          el('button', { type: 'button', textContent: 'Abbrechen', onclick: () => finish(null) }),
          el('button', { type: 'submit', className: danger ? 'danger' : 'primary', textContent: confirm })));
      const dialog = el('dialog', { 'aria-label': title }, form);
      form.onsubmit = event => {
        event.preventDefault();
        if (dialog.open) finish(field ? field.value : true);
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
    const name = await ask({ title: 'Neuer Ordner', field: el('input', { required: true, 'aria-label': 'Name des Ordners' }), confirm: 'Anlegen' });
    if (name !== null) run('Ordner wird angelegt …', async () => {
      await client.createFolder(parent, name);
      // Danach den neuen Ordner zeigen, wenn inzwischen niemand woanders hingegangen ist.
      if (tab.path !== before) return;
      tab.path = join(parent, cleanName(name));
      history.pushState({ path: tab.path }, '');
      for (let p = parent; p; p = parentOf(p)) expanded.add(p);
    }, { done: 'Ordner ist angelegt.' });
  }

  async function rename(path) {
    const name = await ask({ title: 'Umbenennen', field: el('input', { required: true, value: baseName(path), 'aria-label': 'Neuer Name' }), confirm: 'Umbenennen' });
    if (name !== null) run('Wird umbenannt …', async () => {
      await client.move(path, parentOf(path), name);
      follow(path, join(parentOf(path), cleanName(name)));
    }, { done: 'Umbenannt.' });
  }

  function moveItems(paths, target) {
    if (paths.every(p => parentOf(p) === target)) return;
    if (!target && paths.some(p => fileAt(p))) return say('Dateien brauchen einen Ordner. Bitte einen Ordner als Ziel wählen.', true);
    const what = paths.length === 1 ? `„${label(paths[0])}“` : `${paths.length} Einträge`;
    run(`${what} wird nach „${target ? label(target) : 'Alle Bereiche'}“ verschoben …`, async () => {
      await client.move(paths, target);
      for (const p of paths) follow(p, join(target, baseName(p)));
      selected.clear();
    }, { done: 'Verschoben.' });
  }

  async function move(paths) {
    const blocked = f => paths.some(p => f === p || f.startsWith(p + '/') || isAdmin(f) !== isAdmin(p));
    const targets = allFolders(items).filter(f => !blocked(f) && !paths.every(p => parentOf(p) === f));
    const options = targets.map(f => el('option', { value: f, textContent: pretty(f).replaceAll('/', ' › ') }));
    if (paths.every(p => !fileAt(p) && parentOf(p) && !isAdmin(p))) options.unshift(el('option', { value: '', textContent: 'Alle Bereiche (oberste Ebene)' }));
    if (!options.length) return say('Es gibt keinen anderen Ordner als Ziel.', true);
    const what = paths.length === 1 ? `„${baseName(paths[0])}“` : `${paths.length} Einträge`;
    const target = await ask({ title: `${what} verschieben nach`, field: el('select', { 'aria-label': 'Zielordner' }, ...options), confirm: 'Verschieben' });
    if (target !== null) moveItems(paths, target);
  }

  async function remove(paths) {
    const inside = items.filter(i => paths.some(p => i.path.startsWith(p + '/')) && i.name !== KEEP).length;
    const files = paths.filter(p => fileAt(p)).length + inside;
    const what = paths.length === 1 ? `„${baseName(paths[0])}“` : `${paths.length} Einträge`;
    const text = paths.length === 1 && fileAt(paths[0]) ? 'Die Datei wird für alle gelöscht.' : `Das wird für alle gelöscht (${countFiles(files)}).`;
    // Tabs mit Gelöschtem zeigen danach von selbst den nächsten Ordner darüber.
    if (await ask({ title: `${what} löschen?`, text, confirm: 'Löschen', danger: true })) run('Wird gelöscht …', async () => {
      await client.remove(paths);
      selected.clear();
    }, { done: 'Gelöscht.' });
  }

  // --- Ereignisse ---

  searchBox.oninput = () => {
    type = null;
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
