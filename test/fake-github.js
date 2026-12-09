// GitHub-Nachbau im Speicher. Läuft in Node (Tests) und im Browser (Demo).
// repos: {'data-1': {'SE/a.txt': 'Inhalt'}}; null = leeres Repo ohne README.
export function fakeGitHub(repos) {
  const objects = new Map();
  const state = new Map();
  const failures = [];
  const log = [];
  let counter = 0;
  let hook = null;

  const put = value => {
    const sha = 'sha' + ++counter;
    objects.set(sha, value);
    return sha;
  };
  const bytes = c => (typeof c === 'string' ? new TextEncoder().encode(c) : c);
  const commitTree = (tree, parents) => put({ tree: put(tree), parents });

  for (const [name, files] of Object.entries(repos)) {
    const repo = { head: null, size: 0 };
    if (files) {
      const tree = new Map([['README.md', put(bytes('x'))]]);
      for (const [path, content] of Object.entries(files)) tree.set(path, put(bytes(content)));
      repo.head = commitTree(tree, []);
    }
    state.set(name, repo);
  }

  const reply = (status, body, headers) => new Response(JSON.stringify(body), { status, headers });

  async function handle(method, url, body, headers) {
    const path = url.pathname;
    if (path === '/user/repos') {
      const page = Number(url.searchParams.get('page') ?? 1);
      const size = Number(url.searchParams.get('per_page') ?? 30);
      const all = [...state].map(([name, r]) => ({ name, full_name: 'demo/' + name, size: r.size, default_branch: 'main' }));
      return reply(200, all.slice((page - 1) * size, page * size));
    }
    const [, name, rest] = path.match(/^\/repos\/demo\/([^/]+)\/(.+)$/) ?? [];
    const repo = state.get(name);
    if (!repo) return reply(404, { message: 'Not Found' });

    // Kurzer Weg für eine Datei; ohne sha nur, wenn es den Pfad noch nicht gibt.
    if (method === 'PUT' && rest.startsWith('contents/')) {
      const file = rest.slice('contents/'.length).split('/').map(decodeURIComponent).join('/');
      const run = hook;
      hook = null;
      await run?.();
      const tree = new Map(repo.head ? objects.get(objects.get(repo.head).tree) : []);
      if (tree.has(file)) return reply(422, { message: 'sha required' });
      tree.set(file, put(Uint8Array.from(atob(body.content), c => c.charCodeAt(0))));
      repo.head = commitTree(tree, repo.head ? [repo.head] : []);
      return reply(201, { commit: { sha: repo.head, tree: { sha: objects.get(repo.head).tree } } });
    }
    if (!repo.head) return reply(409, { message: 'Git Repository is empty.' });

    if (method === 'POST' && rest === 'git/blobs')
      return reply(201, { sha: put(Uint8Array.from(atob(body.content), c => c.charCodeAt(0))) });
    if (method === 'POST' && rest === 'git/trees') {
      const tree = new Map(objects.get(body.base_tree));
      for (const e of body.tree) {
        if (e.sha === null && !tree.delete(e.path)) return reply(422, { message: 'GitRPC::BadObjectState' });
        if (e.sha !== null) tree.set(e.path, e.sha);
      }
      return reply(201, { sha: put(tree) });
    }
    if (method === 'POST' && rest === 'git/commits') return reply(201, { sha: put({ tree: body.tree, parents: body.parents }) });
    if (method === 'PATCH' && rest === 'git/refs/heads/main') {
      const run = hook;
      hook = null;
      await run?.();
      if (body.force || objects.get(body.sha).parents[0] !== repo.head) return reply(422, { message: 'Update is not a fast forward' });
      repo.head = body.sha;
      return reply(200, {});
    }
    const [, kind, id] = rest.match(/^git\/(ref\/heads|commits|trees|blobs)\/(.+)$/) ?? [];
    if (kind === 'ref/heads' && id === 'main') return reply(200, { object: { sha: repo.head } });
    if (kind === 'commits') return reply(200, { tree: { sha: objects.get(id).tree } });
    if (kind === 'trees') {
      const tree = objects.get(id === 'main' ? objects.get(repo.head).tree : id);
      return reply(200, {
        truncated: Boolean(repo.truncated),
        tree: [...tree].map(([p, sha]) => ({ path: p, type: 'blob', mode: '100644', sha, size: objects.get(sha).length })),
      });
    }
    if (kind === 'blobs' && headers.get('accept')?.includes('raw')) return new Response(objects.get(id));
    return reply(404, { message: 'Not Found' });
  }

  return {
    log,
    repo: name => state.get(name),
    addRepo: name => state.set(name, { head: null, size: 0 }),
    beforeNextRefUpdate: fn => (hook = fn),
    // after: so viele passende Anfragen gehen vorher noch durch
    failNext: (urlPart, status, { headers, message = 'Fehler', after = 0 } = {}) => failures.push({ urlPart, status, headers, message, after }),
    async fetch(input, init = {}) {
      const url = new URL(input);
      const method = init.method ?? 'GET';
      log.push(`${method} ${url.pathname}`);
      const i = failures.findIndex(f => url.pathname.includes(f.urlPart));
      if (i >= 0 && failures[i].after-- === 0) {
        const [f] = failures.splice(i, 1);
        return reply(f.status, { message: f.message }, f.headers);
      }
      return handle(method, url, init.body && JSON.parse(init.body), new Headers(init.headers));
    },
  };
}
