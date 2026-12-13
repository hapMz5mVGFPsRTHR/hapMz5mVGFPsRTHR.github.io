// Liest und schreibt Dateien über die GitHub-API, direkt aus dem Browser.
import {
  ADMIN, KEEP, KEY_FILE, MB, PARTS, PART_SIZE, REPO_LIMIT,
  baseName, isAdmin, cleanName, isTaken, isWithin, join, linkPath, linkTarget, makeBatches, parentOf, takenPaths, toItems, uniquePath,
} from './tree.js';
import { makeZip } from './zip.js';

const API = 'https://api.github.com';
const REPO_PREFIX = 'data-';
const ADMIN_REPO = 'data-admin';
// Hierhin kommt eine Kopie von allem, was gelöscht wird. Beginnt nicht mit „data-“, die Seite zeigt es also nie an.
const ARCHIVE_REPO = 'archiv';
const ARCHIVE_FILES = 1000;
const ARCHIVE_SIZE = 1024 * MB;
// Was geändert wurde, steht im Verlauf. Namen aus dem Admin-Bereich nicht.
const describe = (verb, paths) => (paths.some(isAdmin) ? verb : `${verb}: ${paths.slice(0, 5).join(', ')}${paths.length > 5 ? ` und ${paths.length - 5} weitere` : ''}`);
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function toBase64(blob) {
  const data = new Uint8Array(await blob.arrayBuffer());
  const step = 0x8001; // durch 3 teilbar, damit sich die Stücke aneinanderhängen lassen
  const out = [];
  for (let i = 0; i < data.length; i += step) out.push(btoa(String.fromCharCode(...data.subarray(i, i + step))));
  return out.join('');
}

async function toError(response) {
  const { message = '' } = await response.json().catch(() => ({}));
  const limited = response.status === 429 || (response.status === 403 &&
    (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after') || /rate limit/i.test(message)));
  const text = response.status === 401 ? 'Der Link ist ungültig oder wurde ersetzt.'
    : limited ? 'Gerade zu viele Anfragen. Bitte später noch einmal versuchen.'
    : `GitHub-Fehler ${response.status}`;
  return Object.assign(new Error(text), { status: response.status });
}

export function createClient({ token, fetch = (...args) => globalThis.fetch(...args) }) {
  let lock = null; // offener Admin-Bereich, siehe lock.js
  // Stand vom letzten Laden. Alle Repos werden nur bei load() gelesen (Seite öffnen, F5),
  // nach einer Änderung nur das geänderte Repo. Gespeichert wird trotzdem immer gegen den frischen Stand.
  let repos = null;
  let archive = null;
  const needLock = () => {
    if (!lock) throw new Error('Der Admin-Bereich ist gesperrt.');
    return lock;
  };

  async function request(method, path, body, accept = 'application/vnd.github+json') {
    let response;
    try {
      response = await fetch(API + path, {
        method,
        // no-cache fragt immer nach; unveränderte Antworten (304) zählen bei GitHub nicht zum Limit
        cache: 'no-cache',
        headers: { Authorization: `Bearer ${token}`, Accept: accept },
        body: body && JSON.stringify(body),
      });
    } catch {
      throw new Error('Keine Verbindung zu GitHub.');
    }
    if (!response.ok) throw await toError(response);
    return response;
  }
  const api = async (...args) => (await request(...args)).json();
  const git = (repo, method, path, body) => api(method, `/repos/${repo.full_name}/git/${path}`, body);

  async function readTree(repo, ref) {
    const { tree, truncated } = await git(repo, 'GET', `trees/${encodeURIComponent(ref)}?recursive=1`);
    if (truncated) throw new Error(`In ${repo.name} sind zu viele Dateien für eine vollständige Liste.`);
    return tree.filter(e => e.type === 'blob');
  }

  const setBlobs = (repo, blobs) => Object.assign(repo, { blobs, items: toItems(repo.full_name, blobs), empty: false });

  // Jedes Repo, dessen Name mit "data-" beginnt, ist automatisch Speicher.
  async function readRepos() {
    const found = [];
    archive = null;
    for (let page = 1, list; page === 1 || list.length === 100; page++) {
      list = await api('GET', `/user/repos?affiliation=owner&per_page=100&page=${page}`);
      found.push(...list.filter(r => r.name.startsWith(REPO_PREFIX)));
      archive ??= list.find(r => r.name === ARCHIVE_REPO) ?? null;
    }
    if (!found.length) throw new Error('Kein Speicher gefunden. Bitte im GitHub-Account ein privates Repo mit dem Namen „data-1“ anlegen.');
    found.sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));
    repos = await Promise.all(found.map(async repo => {
      try {
        return setBlobs({ ...repo }, await readTree(repo, repo.default_branch));
      } catch (error) {
        if (error.status !== 409) throw error; // 409: Repo ist noch ganz leer
        return { ...repo, blobs: [], items: [], empty: true };
      }
    }));
    return repos;
  }
  const cached = async () => repos ?? readRepos();
  const allItems = () => (repos ?? []).flatMap(r => r.items);
  const gone = path => new Error(`„${baseName(path)}“ gibt es nicht mehr. Bitte die Seite neu laden.`);

  // Kurzer Weg für eine einzelne Datei: eine Anfrage. Ist der Name inzwischen vergeben, wird hochgezählt.
  async function putFile(repo, path, blob) {
    const taken = takenPaths(allItems());
    for (let attempt = 1; ; attempt++) {
      const target = uniquePath(path, taken);
      try {
        const { commit } = await api('PUT', `/repos/${repo.full_name}/contents/${target.split('/').map(encodeURIComponent).join('/')}`,
          { message: describe('Upload', [target]), content: await toBase64(blob) });
        setBlobs(repo, await readTree(repo, commit.tree.sha));
        return target;
      } catch (error) {
        // 422: Name schon vergeben, 409: jemand hat gleichzeitig etwas geändert
        if (![409, 422].includes(error.status) || attempt === 5) throw error;
        if (error.status === 422) taken.push(target);
        await sleep(Math.random() * 300 * attempt);
      }
    }
  }

  // Admin-Dateien kommen in „data-admin“, falls es das gibt. Normale Dateien nie dorthin.
  function pickRepo(repos, size, admin = false) {
    const used = r => Math.max(r.size * 1024, r.blobs.reduce((sum, b) => sum + b.size, 0));
    const own = repos.filter(r => r.name === ADMIN_REPO);
    const pool = admin && own.length ? own : repos.filter(r => r.name !== ADMIN_REPO);
    const repo = pool.find(r => used(r) + size <= REPO_LIMIT);
    if (!repo) throw new Error('Der Speicher ist voll. Bitte im GitHub-Account ein weiteres privates Repo anlegen, zum Beispiel „data-' + (repos.length + 1) + '“.');
    return repo;
  }

  // Die Git-API lehnt ganz leere Repos ab, deshalb kommt zuerst eine README hinein.
  async function initRepo(repo) {
    if (!repo.empty) return;
    try {
      await api('PUT', `/repos/${repo.full_name}/contents/README.md`, { message: 'Start', content: btoa('Speicher der Dateiablage. Bitte nicht von Hand aendern.\n') });
    } catch (error) {
      if (![409, 422].includes(error.status)) throw error; // jemand anderes war schneller
    }
  }

  // build(blobs) bekommt den frischen Stand und liefert die Änderungen dazu.
  async function commit(repo, message, build) {
    for (let attempt = 1; ; attempt++) {
      const head = (await git(repo, 'GET', `ref/heads/${repo.default_branch}`)).object.sha;
      const base = (await git(repo, 'GET', `commits/${head}`)).tree.sha;
      const entries = build(await readTree(repo, base));
      const tree = await git(repo, 'POST', 'trees', { base_tree: base, tree: entries.map(e => ({ mode: '100644', type: 'blob', ...e })) });
      const next = await git(repo, 'POST', 'commits', { message, tree: tree.sha, parents: [head] });
      try {
        await git(repo, 'PATCH', `refs/heads/${repo.default_branch}`, { sha: next.sha, force: false });
      } catch (error) {
        // 409/422: Jemand war schneller. Mit dem neuen Stand noch einmal.
        if (![409, 422].includes(error.status)) throw error;
        if (attempt === 5) throw new Error('Gerade ändern zu viele Leute gleichzeitig etwas. Bitte noch einmal versuchen.');
        await sleep(Math.random() * 300 * attempt);
        continue;
      }
      // Den neuen Stand dieses einen Repos lesen, damit die Seite ihn ohne Neuladen kennt.
      setBlobs(repo, await readTree(repo, tree.sha));
      return;
    }
  }

  const otherItems = (repos, repo) => repos.filter(r => r !== repo).flatMap(r => r.items);
  const belongsTo = path => blob => blob.path === path || blob.path.startsWith(path + '/') || blob.path.startsWith(path + PARTS + '/');

  async function uploadBatch(files, folder, onBytes) {
    const repos = await cached();
    const repo = pickRepo(repos, files.reduce((sum, f) => sum + f.size, 0), isAdmin(folder));
    const [file] = files;
    if (files.length === 1 && file.size <= PART_SIZE) {
      const path = await putFile(repo, join(folder, cleanName(file.name)), isAdmin(folder) ? await needLock().encrypt(file) : file);
      onBytes(file.size);
      return [path];
    }
    await initRepo(repo);
    const uploads = [];
    for (const file of files) {
      const shas = [];
      for (let start = 0; start === 0 || start < file.size; start += PART_SIZE) {
        const part = file.slice(start, start + PART_SIZE);
        const data = isAdmin(folder) ? await needLock().encrypt(part) : part;
        shas.push((await git(repo, 'POST', 'blobs', { content: await toBase64(data), encoding: 'base64' })).sha);
        onBytes(part.size);
      }
      uploads.push({ name: cleanName(file.name), shas });
    }
    let paths;
    await commit(repo, describe('Upload', files.map(f => join(folder, cleanName(f.name)))), blobs => {
      const taken = takenPaths([...otherItems(repos, repo), ...toItems(repo.full_name, blobs)]);
      paths = [];
      return uploads.flatMap(({ name, shas }) => {
        const path = uniquePath(join(folder, name), taken);
        taken.push(path);
        paths.push(path);
        if (shas.length === 1) return [{ path, sha: shas[0] }];
        return shas.map((sha, i) => ({ path: `${path}${PARTS}/${String(i + 1).padStart(3, '0')}`, sha }));
      });
    });
    return paths;
  }

  const readBlob = async (repo, sha) => (await request('GET', `/repos/${repo}/git/blobs/${sha}`, undefined, 'application/vnd.github.raw+json')).blob();

  // Kopiert Dateien vor dem Löschen ins Archiv, bei einem Fehler wird nicht gelöscht.
  // Mehrere kommen zusammen in eine ZIP: GitHub erlaubt nur etwa 80 neue Dateien pro Minute.
  // Admin-Dateien bleiben, wie sie sind: verschlüsselt. Sonst könnte sie jeder mit dem Link im Archiv lesen.
  async function copyToArchive(items, name, onProgress) {
    if (items.length > ARCHIVE_FILES || items.reduce((sum, i) => sum + i.size, 0) > ARCHIVE_SIZE)
      throw new Error(`Zu viel auf einmal fürs Archiv. Bitte in Teilen löschen, höchstens ${ARCHIVE_FILES} Dateien und 1 GB.`);
    const files = items.flatMap(i => i.blobs.map(b => ({ repo: i.repo, ...b, item: i })));
    const waiting = [...files];
    let done = 0;
    await Promise.all(Array.from({ length: 4 }, async () => {
      for (let file; (file = waiting.shift());) {
        file.blob = await readBlob(file.repo, file.sha);
        onProgress(++done / files.length / 2);
      }
    }));
    let uploads = files.map(f => ({ path: f.path, blob: f.blob }));
    if (items.length > 1) {
      // In der ZIP sind große Dateien wieder ganz. Verschlüsselte Teile lassen sich nicht aneinanderhängen.
      const whole = items.flatMap(i => (isAdmin(i.path) ? files.filter(f => f.item === i).map(f => ({ name: f.path, blob: f.blob }))
        : [{ name: i.path, blob: new Blob(files.filter(f => f.item === i).map(f => f.blob)) }]));
      const zip = await makeZip(whole);
      uploads = [];
      for (let start = 0; start < zip.size; start += PART_SIZE)
        uploads.push({ path: `${name}.zip${zip.size > PART_SIZE ? `${PARTS}/${String(uploads.length + 1).padStart(3, '0')}` : ''}`, blob: zip.slice(start, start + PART_SIZE) });
    }
    if (archive.size === 0) await initRepo({ ...archive, empty: true });
    const stamp = new Date().toISOString().slice(0, 19).replace('T', ' ').replaceAll(':', '-');
    const entries = [];
    for (const { path, blob } of uploads) {
      entries.push({ path: `${stamp}/${path}`, sha: (await git(archive, 'POST', 'blobs', { content: await toBase64(blob), encoding: 'base64' })).sha });
      onProgress(0.5 + entries.length / uploads.length / 2);
    }
    await commit(archive, describe('Gelöscht', items.map(i => i.path)), () => entries);
  }

  async function download(item) {
    const parts = [];
    for (const { sha } of item.blobs) parts.push(await readBlob(item.repo, sha));
    const blob = new Blob(parts);
    if (blob.size !== item.size) throw new Error(`„${item.name}“ kam nicht vollständig an. Bitte noch einmal versuchen.`);
    if (!isAdmin(item.path)) return blob;
    const plain = [];
    for (const part of parts) plain.push(await needLock().decrypt(part));
    return new Blob(plain);
  }

  const dates = new Map(); // Zeitpunkt der letzten Änderung, je Datei und Inhalt
  const dateKey = item => `${item.repo} ${item.blobs[0].path} ${item.blobs[0].sha}`;

  // Vergleicht den Stand vor und nach einer Änderung. Verschobenes ist kein Verlust: Derselbe Inhalt liegt danach woanders.
  async function difference({ repo, parent, sha }) {
    const visible = b => b.path !== KEY_FILE && (lock || !isAdmin(b.path));
    const [before, after] = (await Promise.all([parent ? readTree(repo, parent) : [], readTree(repo, sha)])).map(list => list.filter(visible));
    const [had, has] = [before, after].map(list => new Map(list.map(b => [b.path, b])));
    const added = after.filter(b => !had.has(b.path));
    const gained = new Set(added.map(b => b.sha));
    const removed = before.filter(b => !has.has(b.path));
    return { added, removed, lost: removed.filter(b => !gained.has(b.sha) || baseName(b.path) === KEEP) };
  }

  return {
    setLock(next) {
      lock = next;
    },

    // Liest alles neu von GitHub. Nur beim Öffnen der Seite und bei F5.
    async load() {
      await readRepos();
      return allItems();
    },

    // Der bekannte Stand, ohne Anfrage.
    items: allItems,

    async upload(files, folder, onProgress = () => {}) {
      files.forEach(f => cleanName(f.name));
      if (isAdmin(folder)) needLock();
      const batches = makeBatches(files);
      const total = files.reduce((sum, f) => sum + f.size, 0);
      let done = 0;
      const paths = [];
      for (const batch of batches) paths.push(...await uploadBatch(batch, folder, n => onProgress(done += n, total)));
      return paths;
    },

    download,

    async readKey() {
      const item = (await cached()).flatMap(r => r.items).find(i => i.path === KEY_FILE);
      return item ? { text: await (await download(item)).text(), sha: item.blobs[0].sha } : null;
    },

    // Legt den Schlüssel an (oldSha null) oder ersetzt ihn, aber nur, wenn ihn niemand inzwischen geändert hat.
    async writeKey(text, oldSha = null) {
      const repos = await cached();
      if (!oldSha && repos.some(r => r.blobs.some(b => b.path === KEY_FILE))) throw new Error('Den Admin-Bereich gibt es schon.');
      if (!oldSha && repos.some(r => r.blobs.some(b => isAdmin(b.path))))
        throw new Error('Es gibt schon Admin-Dateien, aber keinen Schlüssel. Ohne den alten Schlüssel lassen sie sich nicht mehr öffnen.');
      const repo = repos.find(r => r.blobs.some(b => b.path === KEY_FILE)) ?? pickRepo(repos, 0, true);
      await initRepo(repo);
      const { sha } = await git(repo, 'POST', 'blobs', { content: await toBase64(new Blob([text])), encoding: 'base64' });
      const { sha: empty } = await git(repo, 'POST', 'blobs', { content: '', encoding: 'base64' });
      await commit(repo, 'Admin-Schlüssel', blobs => {
        if ((blobs.find(b => b.path === KEY_FILE)?.sha ?? null) !== oldSha)
          throw new Error(oldSha ? 'Das Passwort wurde gerade woanders geändert. Bitte Admin-Modus beenden und neu anmelden.' : 'Den Admin-Bereich gibt es schon.');
        return oldSha ? [{ path: KEY_FILE, sha }] : [{ path: KEY_FILE, sha }, { path: join(ADMIN, KEEP), sha: empty }];
      });
      return sha;
    },

    async createFolder(parent, name) {
      const target = join(parent, cleanName(name));
      const repo = pickRepo(await cached(), 0, isAdmin(target));
      if (isTaken(target, takenPaths(allItems()))) throw new Error(`„${baseName(target)}“ gibt es schon.`);
      let tree = repo.default_branch;
      try {
        ({ commit: { tree: { sha: tree } } } = await api('PUT', `/repos/${repo.full_name}/contents/${join(target, KEEP).split('/').map(encodeURIComponent).join('/')}`, { message: describe('Neuer Ordner', [target]), content: '' }));
      } catch (error) {
        if (error.status !== 422) throw error; // 422: jemand hat genau diesen Ordner gerade auch angelegt
      }
      setBlobs(repo, await readTree(repo, tree));
    },

    // Zeigt den Ordner target zusätzlich in parent an, ohne ihn zu kopieren. Beide Pfade sind echte, keine verknüpften.
    async linkFolder(target, parent, name) {
      const folder = join(parent, cleanName(name));
      if (isAdmin(target) || isAdmin(folder)) throw new Error('Im Admin-Bereich gibt es keine Verknüpfungen.');
      if (isWithin(folder, target)) throw new Error('Ein Ordner kann nicht in sich selbst angezeigt werden.');
      const repos = await cached();
      if (!repos.some(r => r.blobs.some(b => b.path.startsWith(target + '/')))) throw gone(target);
      if (isTaken(folder, takenPaths(allItems()))) throw new Error(`„${baseName(folder)}“ gibt es hier schon.`);
      const repo = pickRepo(repos, 0);
      const { commit: { tree: { sha } } } = await api('PUT', `/repos/${repo.full_name}/contents/${linkPath(folder, target).split('/').map(encodeURIComponent).join('/')}`,
        { message: `Verknüpfung: ${folder} → ${target}`, content: '' });
      setBlobs(repo, await readTree(repo, sha));
    },

    // from: ein Pfad (mit neuem Namen) oder mehrere Pfade (behalten ihren Namen). Pro Repo ein Commit.
    async move(from, parent, name) {
      const many = Array.isArray(from);
      // Was in einem ebenfalls gewählten Ordner liegt, zieht mit dem Ordner um.
      const list = many ? from.filter(f => !from.some(o => f.startsWith(o + '/'))) : [from];
      const moves = list.map(f => ({ from: f, target: join(parent, cleanName(many ? baseName(f) : name)) })).filter(m => m.target !== m.from);
      for (const { from, target } of moves) {
        if (target.startsWith(from + '/')) throw new Error('Ein Ordner kann nicht in sich selbst verschoben werden.');
        // Sonst lägen unverschlüsselte Dateien im Admin-Bereich oder verschlüsselte außerhalb.
        if (isAdmin(from) !== isAdmin(target)) throw new Error('In den Admin-Bereich hinein und aus ihm heraus geht es nur über Herunterladen und neu Hochladen.');
      }
      const repos = await cached();
      for (const m of moves) {
        m.mine = belongsTo(m.from);
        m.isFile = repos.some(r => r.items.some(i => i.path === m.from));
        if (!repos.some(r => r.blobs.some(m.mine))) throw gone(m.from);
      }
      const mine = b => moves.some(m => m.mine(b));
      // Verknüpfungen auf etwas Verschobenes zeigen danach auf den neuen Ort, auch wenn sie in einem anderen Repo liegen.
      // Heißt die Verknüpfung wie das Original, übernimmt sie auch dessen neuen Namen, außer der ist dort schon vergeben.
      const before = takenPaths(allItems());
      const follow = path => {
        const old = linkTarget(path);
        const m = old !== null && moves.find(m => isWithin(old, m.from));
        if (!m) return path;
        const folder = parentOf(path);
        const renamed = join(parentOf(folder), baseName(m.target));
        const same = old === m.from && baseName(folder) === baseName(old) && (!isTaken(renamed, before) || isTaken(renamed, [folder]));
        return linkPath(same ? renamed : folder, m.target + old.slice(m.from.length));
      };
      const affected = [...repos.filter(r => r.blobs.some(mine)), ...repos.filter(r => !r.blobs.some(mine) && r.blobs.some(b => follow(b.path) !== b.path))];
      // Vorab geprüft und fest: Bei mehreren Repos ist das Ziel nach dem ersten Commit schon da.
      const others = new Map(affected.map(r => [r, otherItems(repos, r).filter(i => !mine(i))]));
      for (const repo of affected) {
        await commit(repo, describe('Verschieben', moves.map(m => m.from)) + (moves.some(m => isAdmin(m.from)) ? '' : ` → ${many ? parent || 'Alle Bereiche' : moves[0]?.target}`), blobs => {
          const taken = takenPaths([...others.get(repo), ...toItems(repo.full_name, blobs.filter(b => !mine(b)))]);
          const changes = moves.flatMap(({ from, target, mine, isFile }) => {
            const found = blobs.filter(mine);
            if (!found.length) return [];
            if (!isFile && isTaken(target, taken)) throw new Error(`„${baseName(target)}“ gibt es schon.`);
            const path = uniquePath(target, taken);
            taken.push(path);
            return found.flatMap(b => [{ path: follow(path + b.path.slice(from.length)), sha: b.sha }, { path: b.path, sha: null }]);
          });
          for (const b of blobs) if (!mine(b) && follow(b.path) !== b.path) changes.push({ path: follow(b.path), sha: b.sha }, { path: b.path, sha: null });
          if (!changes.length) throw gone(moves[0].from);
          return changes;
        });
      }
    },

    // Wann die Dateien zuletzt geändert (oder verschoben) wurden, als Map Pfad → Zeit. Bis zu 100 Dateien pro Anfrage.
    async dates(list) {
      for (const [repo, missing] of Map.groupBy(list.filter(i => !dates.has(dateKey(i))), i => i.repo)) {
        const [owner, name] = repo.split('/');
        for (let start = 0; start < missing.length; start += 100) {
          const part = missing.slice(start, start + 100);
          const query = `query($owner:String!,$name:String!,${part.map((_, i) => `$p${i}:String!`).join(',')}){repository(owner:$owner,name:$name){defaultBranchRef{target{...on Commit{${
            part.map((_, i) => `f${i}:history(first:1,path:$p${i}){nodes{committedDate}}`).join(' ')}}}}}}`;
          const { data } = await api('POST', '/graphql', { query, variables: { owner, name, ...Object.fromEntries(part.map((item, i) => ['p' + i, item.blobs[0].path])) } });
          const found = data?.repository?.defaultBranchRef?.target;
          part.forEach((item, i) => dates.set(dateKey(item), Date.parse(found?.[`f${i}`]?.nodes[0]?.committedDate) || 0));
        }
      }
      return new Map(list.map(i => [i.path, dates.get(dateKey(i))]));
    },

    // Die letzten Änderungen aus allen Repos, neueste zuerst.
    async history() {
      const lists = await Promise.all((await cached()).filter(r => !r.empty).map(async repo =>
        (await api('GET', `/repos/${repo.full_name}/commits?per_page=50`)).map(({ sha, parents, commit: { message, committer } }) =>
          ({ repo, sha, parent: parents[0]?.sha, message: message.split('\n')[0], time: Date.parse(committer.date) }))));
      return lists.flat().filter(c => c.parent && c.message !== 'Start').sort((a, b) => b.time - a.time).slice(0, 100);
    },

    // Was eine Änderung hinzugefügt und entfernt hat; lost ist wirklich gelöscht und lässt sich wiederherstellen.
    async changes(entry) {
      const { added, removed, lost } = await difference(entry);
      const names = blobs => toItems(entry.repo.full_name, blobs).map(i => i.path);
      return { added: names(added), removed: names(removed), lost: names(lost) };
    },

    // Holt Gelöschtes an den alten Ort zurück. Ist der Name inzwischen vergeben, wird hochgezählt, nie überschrieben.
    async restore(entry) {
      const { lost } = await difference(entry);
      const others = otherItems(await cached(), entry.repo);
      const paths = [];
      await commit(entry.repo, describe('Wiederhergestellt', toItems(entry.repo.full_name, lost).map(i => i.path)), blobs => {
        const now = [...others, ...toItems(entry.repo.full_name, blobs)];
        const taken = takenPaths(now);
        paths.length = 0;
        const changes = toItems(entry.repo.full_name, lost).flatMap(item => {
          if ((item.name === KEEP || linkTarget(item.path) !== null) && isTaken(item.path, taken)) return [];
          const parent = now.find(i => item.path.startsWith(i.path + '/'));
          if (parent) throw new Error(`„${parent.name}“ ist inzwischen eine Datei. Bitte zuerst umbenennen.`);
          const path = uniquePath(item.path, taken);
          taken.push(path);
          paths.push(path);
          return item.blobs.map(b => ({ path: path + b.path.slice(item.path.length), sha: b.sha }));
        });
        if (!changes.length) throw new Error('Das ist alles schon wieder da.');
        return changes;
      });
      return paths;
    },

    // path: ein Pfad oder mehrere. Vorher eine Kopie ins Archiv, dann pro Repo ein Commit. Liefert, ob es ein Archiv gab.
    async remove(path, onProgress = () => {}) {
      const list = [path].flat();
      // Verknüpfungen auf Gelöschtes verschwinden mit.
      const mine = b => list.some(p => belongsTo(p)(b) || isWithin(linkTarget(b.path) ?? '', p));
      const repos = await cached();
      const missing = list.find(p => !repos.some(r => r.blobs.some(belongsTo(p))));
      if (missing !== undefined) throw gone(missing);
      // Frisch lesen: Was andere inzwischen hineingelegt haben, gehört auch ins Archiv.
      if (archive) for (const repo of repos.filter(r => r.blobs.some(mine))) setBlobs(repo, await readTree(repo, repo.default_branch));
      const doomed = allItems().filter(i => i.name !== KEEP && linkTarget(i.path) === null && i.blobs.some(mine));
      if (archive && doomed.length) await copyToArchive(doomed, list.length === 1 ? baseName(list[0]) : 'Auswahl', onProgress);
      for (const repo of repos.filter(r => r.blobs.some(mine))) {
        await commit(repo, describe('Löschen', list), blobs => {
          const found = blobs.filter(mine);
          if (!found.length) throw gone(list[0]);
          return found.map(b => ({ path: b.path, sha: null }));
        });
      }
      return Boolean(archive);
    },
  };
}
