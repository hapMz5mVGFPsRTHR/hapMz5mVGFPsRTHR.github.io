// Oberfläche: links der Ordnerbaum, in der Mitte Ordner oder Datei, rechts Aktionen und Dateitypen.
// Dateinamen und Inhalte kommen nur als Text in die Seite, nie als HTML:
// fremdes HTML könnte sonst den Schlüssel aus dem Link auslesen.
import { ADMIN, AUDIOS, IMAGES, KEEP, KEY_FILE, MB, VIDEOS, allFolders, baseName, cleanName, extension, isAdmin, join, listFolder, parentOf, previewKind, search } from './tree.js';
import { parseMarkdown } from './markdown.js';
import { createKeyFile, unlock } from './lock.js';

const ICONS = {
  folder: 'M3 6h6l2 2h10v11H3z',
  file: 'M6 3h8l4 4v14H6zM14 3v4h4',
  pdf: 'M6 3h8l4 4v14H6zM14 3v4h4M9 12h6M9 16h6',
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
};
const MIME = {
  pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif', mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm',
  ogv: 'video/ogg', mov: 'video/quicktime', mp3: 'audio/mpeg', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg',
  opus: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac', flac: 'audio/flac',
};
const FILE_ICONS = {
  pdf: ['pdf'],
  image: IMAGES,
  media: [...VIDEOS, ...AUDIOS],
  code: ['java', 'js', 'ts', 'py', 'c', 'cpp', 'h', 'cs', 'json', 'xml', 'html', 'css'],
  archive: ['zip', 'rar', '7z', 'tar', 'gz', 'jar'],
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

export function startApp(client, root) {
  let all = null; // alles von GitHub
  let items = null; // davon sichtbar: ohne Passwort nichts aus dem Admin-Bereich
  let lock = null; // offener Admin-Bereich
  let keySha = null; // Stand der Schlüsseldatei beim Öffnen
  let path = ''; // geöffneter Ordner oder geöffnete Datei
  let type = null; // gewählter Dateityp
  let view = null; // Vorschau der geöffneten Datei
  let deep = false; // Dateitypen auch aus Unterordnern
  let busy = false;
  let sayTimer;
  const expanded = new Set();
  const asText = new Set(); // Dateien, die jemand als Text sehen wollte

  const menuButton = el('button', { type: 'button', className: 'menu', 'aria-label': 'Ordner anzeigen', 'aria-expanded': 'false', 'aria-controls': 'tree', onclick: () => showMenu(!menuOpen()) }, icon('menu'));
  const searchBox = el('input', { type: 'search', placeholder: 'Suchen, z. B. SE Games', 'aria-label': 'Dateien suchen' });
  const picker = el('input', { type: 'file', multiple: true, hidden: true });
  const uploadButton = button('upload', 'Hochladen', { className: 'primary', onclick: () => picker.click() });
  const folderButton = button('add', 'Neuer Ordner', { className: 'new', 'aria-label': 'Neuer Ordner', onclick: newFolder });
  const adminButton = el('button', { type: 'button', className: 'admin', onclick: toggleAdmin }, icon('lock'));
  const tree = el('nav', { id: 'tree', 'aria-label': 'Ordner' });
  const sizer = el('div', { className: 'sizer', role: 'separator', tabIndex: 0, 'aria-orientation': 'vertical', 'aria-label': 'Breite der Ordnerleiste', title: 'Ziehen, um die Breite zu ändern' });
  const crumbs = el('nav', { className: 'crumbs', 'aria-label': 'Pfad' });
  const title = el('h1', { tabIndex: -1 });
  const body = el('div', { className: 'body' });
  const side = el('aside', { 'aria-label': 'Aktionen und Dateitypen' });
  const page = el('main', {}, el('div', { className: 'head' }, crumbs, title), side, body);
  const status = el('p', { className: 'status', role: 'status' });
  const progress = el('progress', { hidden: true, max: 1, 'aria-label': 'Fortschritt' });
  root.classList.add('app');
  root.replaceChildren(
    el('header', {}, menuButton, el('button', { type: 'button', className: 'brand', textContent: 'Dateiablage', onclick: () => open('') }), searchBox, adminButton, folderButton, uploadButton, picker),
    tree, sizer, page, el('div', { className: 'toast' }, status, progress),
  );

  // Breite der linken Leiste: ziehen oder Pfeiltasten. Gemerkt wird nur die Breite, nie der Schlüssel.
  function setWidth(px) {
    const width = Math.round(Math.min(Math.max(px, 160), innerWidth * 0.6));
    root.style.setProperty('--tree', width + 'px');
    localStorage.setItem('ablage-leiste', width);
  }
  if (localStorage.getItem('ablage-leiste')) setWidth(Number(localStorage.getItem('ablage-leiste')));
  sizer.onpointerdown = event => {
    sizer.setPointerCapture(event.pointerId);
    sizer.onpointermove = move => setWidth(move.clientX - root.getBoundingClientRect().left);
  };
  sizer.onpointerup = () => (sizer.onpointermove = null);
  sizer.onkeydown = event => {
    const step = { ArrowLeft: -16, ArrowRight: 16 }[event.key];
    if (step) setWidth(tree.offsetWidth + step);
  };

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

  // --- Anzeige ---

  const openItem = () => items?.find(i => i.path === path);
  const currentFolder = () => (openItem() ? parentOf(path) : path);

  function render() {
    while (items && path && !items.some(i => i.path === path || i.path.startsWith(path + '/'))) path = parentOf(path);
    const query = searchBox.value.trim();
    const item = openItem();
    const folder = currentFolder();

    folderButton.disabled = busy || !items || Boolean(query);
    uploadButton.disabled = busy || !items || Boolean(query) || !folder;
    uploadButton.title = folder ? `In „${label(folder)}“ hochladen` : 'Zum Hochladen zuerst einen Ordner öffnen';
    adminButton.disabled = busy || !items;
    adminButton.title = lock ? 'Admin-Modus beenden' : 'Admin-Modus';
    adminButton.setAttribute('aria-label', adminButton.title);
    adminButton.setAttribute('aria-pressed', String(Boolean(lock)));
    if (!items) return;
    if (!item) dropView();

    swap(tree, branch(''));

    const parents = [];
    if (path && !query) for (let p = parentOf(path); ; p = parentOf(p)) {
      parents.unshift(p);
      if (!p) break;
    }
    swap(crumbs, ...parents.map(p =>
      el('button', { type: 'button', 'data-key': p, textContent: p ? label(p) : 'Alle Bereiche', onclick: () => open(p) })));
    title.textContent = query ? `Suche nach „${query}“` : path ? label(path) : 'Alle Bereiche';

    const inFolder = i => (deep ? !folder || i.path.startsWith(folder + '/') : parentOf(i.path) === folder);
    const scope = search(items, query).filter(i => query || inFolder(i));
    const types = Map.groupBy(scope, i => extension(i.name));
    if (!types.has(type)) type = null;

    if (item && !query) showFile(item);
    else if (query || type !== null) showFiles(type === null ? scope : types.get(type));
    else showFolder(folder);
    const below = !query && search(items, '').some(i => (!folder || i.path.startsWith(folder + '/')) && parentOf(i.path) !== folder);
    renderSide(query ? null : item, query ? '' : path, types, below);
  }

  function branch(folder) {
    const { folders, files } = listFolder(items, folder);
    const link = (target, name, iconName) => {
      const node = button(iconName, name, { className: 'link', title: name, 'data-key': target, onclick: () => open(target) });
      if (target === path) node.setAttribute('aria-current', 'page');
      return node;
    };
    const folderEntry = name => {
      const target = join(folder, name);
      const isOpen = expanded.has(target);
      const toggle = el('button', {
        type: 'button', className: 'toggle', 'data-key': 'toggle ' + target, 'aria-expanded': String(isOpen), 'aria-label': `Inhalt von ${name}`,
        onclick: () => {
          if (!expanded.delete(target)) expanded.add(target);
          swap(tree, branch(''));
        },
      }, icon('chevron'));
      return el('li', {}, el('div', { className: 'row' }, toggle, link(target, label(target), target === ADMIN ? 'lock' : 'folder')), ...(isOpen ? [branch(target)] : []));
    };
    const fileEntry = item => el('li', {}, el('div', { className: 'row' }, link(item.path, item.name, iconFor(extension(item.name)))));
    return el('ul', {}, ...folders.map(folderEntry), ...files.map(fileEntry));
  }

  function fileRow(item, showPath) {
    const name = el('span', { textContent: item.name });
    if (showPath) name.append(el('small', { textContent: pretty(parentOf(item.path)).replaceAll('/', ' › ') }));
    return el('li', {}, el('button', { type: 'button', 'data-key': item.path, onclick: () => open(item.path) },
      icon(iconFor(extension(item.name))), name, el('span', { className: 'size', textContent: formatSize(realSize(item)) })));
  }

  function showFiles(files) {
    swap(body, files.length ? el('ul', { className: 'files' }, ...files.map(f => fileRow(f, true))) : note('Nichts gefunden.'));
  }

  function showFolder(folder) {
    const { folders, files } = listFolder(items, folder);
    const card = name => {
      const target = join(folder, name);
      return el('li', {}, el('button', { type: 'button', 'data-key': target, onclick: () => open(target) },
        icon(target === ADMIN ? 'lock' : 'folder'), el('span', {}, label(target), el('small', { textContent: contents(listFolder(items, target)) }))));
    };
    const parts = [];
    if (folders.length) parts.push(el('ul', { className: 'cards' }, ...folders.map(card)));
    if (files.length) parts.push(el('ul', { className: 'files' }, ...files.map(f => fileRow(f, false))));
    if (!parts.length) parts.push(note(folder
      ? 'Dieser Ordner ist leer. Zieh Dateien hierher oder klick auf „Hochladen“.'
      : 'Noch nichts da. Leg zuerst einen Ordner an, zum Beispiel „SE“.'));
    swap(body, ...parts);
  }

  // --- Datei in der Mitte ---

  const viewKey = item => JSON.stringify([item.path, item.blobs.map(b => b.sha)]);

  function dropView() {
    if (view?.url) URL.revokeObjectURL(view.url);
    view = null;
  }

  function showFile(item) {
    if (view?.key !== viewKey(item)) {
      dropView();
      const mine = { key: viewKey(item), node: note('Wird geladen …') };
      view = mine;
      loadView(item, mine).catch(error => {
        const retry = () => {
          dropView();
          render();
        };
        mine.node = note(error.message, el('button', { type: 'button', textContent: 'Noch einmal versuchen', onclick: retry }));
      }).then(() => {
        // Inzwischen kann schon etwas anderes geöffnet sein.
        if (view === mine) render();
        else if (mine.url) URL.revokeObjectURL(mine.url);
      });
    }
    // Nur bei Änderung einsetzen, sonst lädt ein PDF jedes Mal neu.
    if (body.firstChild !== view.node) body.replaceChildren(view.node);
  }

  async function loadView(item, mine) {
    const ext = extension(item.name);
    const kind = asText.has(item.path) ? 'text' : previewKind(item.name, item.size);
    if (!kind || (kind === 'pdf' && navigator.pdfViewerEnabled === false)) {
      const showText = () => {
        asText.add(item.path);
        dropView();
        render();
      };
      mine.node = note('Diese Datei kann hier nicht angezeigt werden.', el('div', { className: 'bar' },
        button('download', 'Herunterladen', { className: 'primary', onclick: () => download(item) }),
        ...(item.size <= MB ? [button('file', 'Als Text anzeigen', { onclick: showText })] : [])));
      return;
    }
    const blob = await client.download(item);
    if (kind === 'text') {
      const text = await blob.text();
      mine.node = ext === 'md' ? el('article', {}, ...parseMarkdown(text).map(fromMarkdown)) : el('pre', { tabIndex: 0, textContent: text });
    } else {
      mine.url = URL.createObjectURL(new Blob([blob], { type: MIME[ext] }));
      // PDF und Video stecken in einem Rahmen, den man an der Ecke größer und kleiner ziehen kann.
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
    if (target === ADMIN) sections.push(section('Admin-Bereich', 'actions',
      el('p', { textContent: 'Alles hier ist mit dem Admin-Passwort verschlüsselt.' }),
      action('lock', 'Passwort ändern', changePassword)));
    else if (target) sections.push(section(item ? 'Datei' : 'Ordner', 'actions',
      ...(item ? [el('p', { textContent: `${typeLabel(extension(item.name))}, ${formatSize(realSize(item))}` }), action('download', 'Herunterladen', () => download(item))] : []),
      action('rename', 'Umbenennen', () => rename(target)),
      action('move', 'Verschieben', () => move(target, !item)),
      action('remove', 'Löschen', () => remove(target, !item))));

    const headings = item && view.node.matches('article') ? [...view.node.querySelectorAll('h2, h3')] : [];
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

  function open(target, fromHistory = false) {
    if (!fromHistory && target !== path) history.pushState({ path: target }, '');
    const stayInTree = tree.contains(document.activeElement) && !menuOpen();
    path = target;
    type = null;
    searchBox.value = '';
    for (let p = currentFolder(); p; p = parentOf(p)) expanded.add(p);
    showMenu(false);
    if (!busy) say('');
    render();
    page.scrollTop = 0;
    if (!stayInTree) title.focus({ preventScroll: true });
  }

  // Nach einer Änderung dort weitermachen, wo das Geöffnete jetzt ist.
  function follow(from, to) {
    if (path !== from) return;
    path = to;
    for (let p = parentOf(to); p; p = parentOf(p)) expanded.add(p);
    history.replaceState({ path }, '');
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

  function upload(files) {
    if (!files.length || busy) return;
    const target = currentFolder();
    if (!target || searchBox.value.trim()) return say('Zum Hochladen zuerst einen Ordner öffnen.', true);
    run('Wird hochgeladen …', async () => {
      progress.value = 0;
      progress.hidden = false;
      const paths = await client.upload(files, target, (done, total) => {
        progress.value = total ? done / total : 1;
        say(`Wird hochgeladen … ${formatSize(done)} von ${formatSize(total)}`);
      });
      return paths.length === 1 ? `„${baseName(paths[0])}“ ist hochgeladen.` : `${paths.length} Dateien sind hochgeladen.`;
    });
  }

  function save(blob, name) {
    const url = URL.createObjectURL(blob);
    el('a', { href: url, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }

  function download(item) {
    const loaded = view?.key === viewKey(item) && view.blob;
    run(`„${item.name}“ wird geladen …`, async () => save(loaded || await client.download(item), item.name), { reload: false });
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
    const before = path;
    const parent = currentFolder();
    const name = await ask({ title: 'Neuer Ordner', field: el('input', { required: true, 'aria-label': 'Name des Ordners' }), confirm: 'Anlegen' });
    if (name !== null) run('Ordner wird angelegt …', async () => {
      await client.createFolder(parent, name);
      if (path === before) history.pushState({ path }, '');
      follow(before, join(parent, cleanName(name)));
    }, { done: 'Ordner ist angelegt.' });
  }

  const moveTo = (from, parent, name) => async () => {
    await client.move(from, parent, name);
    follow(from, join(parent, cleanName(name)));
  };

  async function rename(path) {
    const name = await ask({ title: 'Umbenennen', field: el('input', { required: true, value: baseName(path), 'aria-label': 'Neuer Name' }), confirm: 'Umbenennen' });
    if (name !== null) run('Wird umbenannt …', moveTo(path, parentOf(path), name), { done: 'Umbenannt.' });
  }

  async function move(path, isFolder) {
    const targets = allFolders(items).filter(f => f !== parentOf(path) && f !== path && !f.startsWith(path + '/') && isAdmin(f) === isAdmin(path));
    const options = targets.map(f => el('option', { value: f, textContent: pretty(f).replaceAll('/', ' › ') }));
    if (isFolder && parentOf(path) && !isAdmin(path)) options.unshift(el('option', { value: '', textContent: 'Alle Bereiche (oberste Ebene)' }));
    if (!options.length) return say('Es gibt keinen anderen Ordner als Ziel.', true);
    const target = await ask({ title: `„${baseName(path)}“ verschieben nach`, field: el('select', { 'aria-label': 'Zielordner' }, ...options), confirm: 'Verschieben' });
    if (target !== null) run('Wird verschoben …', moveTo(path, target, baseName(path)), { done: 'Verschoben.' });
  }

  async function remove(path, isFolder) {
    const count = items.filter(i => i.path.startsWith(path + '/') && i.name !== KEEP).length;
    const text = isFolder ? `Der Ordner und alles darin wird für alle gelöscht (${countFiles(count)}).` : 'Die Datei wird für alle gelöscht.';
    if (await ask({ title: `„${baseName(path)}“ löschen?`, text, confirm: 'Löschen', danger: true })) run('Wird gelöscht …', async () => {
      await client.remove(path);
      follow(path, parentOf(path));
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
    if (event.key !== 'Escape' || !menuOpen()) return;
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
    if ([...event.dataTransfer.items].some(i => i.webkitGetAsEntry?.()?.isDirectory))
      return say('Ganze Ordner gehen so nicht. Bitte die Dateien darin auswählen oder den Ordner als ZIP hochladen.', true);
    upload([...event.dataTransfer.files]);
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
