// Liest und schreibt Dateien über die GitHub-API, direkt aus dem Browser.
import {
  ADMIN, KEEP, KEY_FILE, PARTS, PART_SIZE, REPO_LIMIT,
  baseName, isAdmin, cleanName, isTaken, join, makeBatches, takenPaths, toItems, uniquePath,
} from './tree.js';

const API = 'https://api.github.com';
const REPO_PREFIX = 'data-';
const ADMIN_REPO = 'data-admin';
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
    for (let page = 1, list; page === 1 || list.length === 100; page++) {
      list = await api('GET', `/user/repos?affiliation=owner&per_page=100&page=${page}`);
      found.push(...list.filter(r => r.name.startsWith(REPO_PREFIX)));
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
          { message: 'Upload', content: await toBase64(blob) });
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
    await commit(repo, 'Upload', blobs => {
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

  async function download(item) {
    const parts = [];
    for (const { sha } of item.blobs)
      parts.push(await (await request('GET', `/repos/${item.repo}/git/blobs/${sha}`, undefined, 'application/vnd.github.raw+json')).blob());
    const blob = new Blob(parts);
    if (blob.size !== item.size) throw new Error(`„${item.name}“ kam nicht vollständig an. Bitte noch einmal versuchen.`);
    if (!isAdmin(item.path)) return blob;
    const plain = [];
    for (const part of parts) plain.push(await needLock().decrypt(part));
    return new Blob(plain);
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
        ({ commit: { tree: { sha: tree } } } = await api('PUT', `/repos/${repo.full_name}/contents/${join(target, KEEP).split('/').map(encodeURIComponent).join('/')}`, { message: 'Neuer Ordner', content: '' }));
      } catch (error) {
        if (error.status !== 422) throw error; // 422: jemand hat genau diesen Ordner gerade auch angelegt
      }
      setBlobs(repo, await readTree(repo, tree));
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
      const affected = repos.filter(r => r.blobs.some(mine));
      // Vorab geprüft und fest: Bei mehreren Repos ist das Ziel nach dem ersten Commit schon da.
      const others = new Map(affected.map(r => [r, otherItems(repos, r).filter(i => !mine(i))]));
      for (const repo of affected) {
        await commit(repo, 'Verschieben', blobs => {
          const taken = takenPaths([...others.get(repo), ...toItems(repo.full_name, blobs.filter(b => !mine(b)))]);
          const changes = moves.flatMap(({ from, target, mine, isFile }) => {
            const found = blobs.filter(mine);
            if (!found.length) return [];
            if (!isFile && isTaken(target, taken)) throw new Error(`„${baseName(target)}“ gibt es schon.`);
            const path = uniquePath(target, taken);
            taken.push(path);
            return found.flatMap(b => [{ path: path + b.path.slice(from.length), sha: b.sha }, { path: b.path, sha: null }]);
          });
          if (!changes.length) throw gone(moves[0].from);
          return changes;
        });
      }
    },

    // path: ein Pfad oder mehrere. Pro Repo ein Commit.
    async remove(path) {
      const list = [path].flat();
      const mine = b => list.some(p => belongsTo(p)(b));
      const repos = await cached();
      const missing = list.find(p => !repos.some(r => r.blobs.some(belongsTo(p))));
      if (missing !== undefined) throw gone(missing);
      for (const repo of repos.filter(r => r.blobs.some(mine))) {
        await commit(repo, 'Löschen', blobs => {
          const found = blobs.filter(mine);
          if (!found.length) throw gone(list[0]);
          return found.map(b => ({ path: b.path, sha: null }));
        });
      }
    },
  };
}
