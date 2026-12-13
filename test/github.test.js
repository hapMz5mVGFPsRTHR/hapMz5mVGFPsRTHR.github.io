import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomFillSync } from 'node:crypto';
import { createClient } from '../js/github.js';
import { MB, REPO_LIMIT, readLinks } from '../js/tree.js';
import { createKeyFile } from '../js/lock.js';
import { unzip } from '../js/docx.js';
import { fakeGitHub } from './fake-github.js';

const TOKEN = 'geheimer-schluessel';
const setup = repos => {
  const gh = fakeGitHub(repos);
  return { gh, client: createClient({ token: TOKEN, fetch: gh.fetch }) };
};
const randomFile = (name, size) => {
  const data = new Uint8Array(size);
  for (let i = 0; i < size; i += 65536) randomFillSync(data, i, Math.min(65536, size - i));
  return new File([data], name);
};
const bytes = async blob => Buffer.from(await blob.arrayBuffer());
const paths = async client => (await client.load()).map(i => i.path).filter(p => !p.endsWith('.gitkeep')).sort();
const find = async (client, path) => (await client.load()).find(i => i.path === path);
const textOf = async (client, path) => (await client.download(await find(client, path))).text();

test('Upload und Download sind byte-gleich', async () => {
  const { client } = setup({ 'data-1': {} });
  const file = randomFile('a.bin', 3 * MB + 1);
  assert.deepEqual(await client.upload([file], 'SE'), ['SE/a.bin']);
  assert.ok((await bytes(await client.download(await find(client, 'SE/a.bin')))).equals(await bytes(file)));
});

test('Leere Datei', async () => {
  const { client } = setup({ 'data-1': {} });
  await client.upload([new File([], 'leer.txt')], 'SE');
  assert.equal(await textOf(client, 'SE/leer.txt'), '');
});

test('Große Datei wird zerlegt und zusammengesetzt', async () => {
  const { client } = setup({ 'data-1': {} });
  const file = randomFile('gross.zip', 60 * MB);
  const progress = [];
  await client.upload([file], 'SE', (done, total) => progress.push(done / total));
  const item = await find(client, 'SE/gross.zip');
  assert.equal(item.blobs.length, 3);
  assert.equal(progress.at(-1), 1);
  assert.ok((await bytes(await client.download(item))).equals(await bytes(file)));
});

test('Mehrere Dateien teilen sich einen Commit', async () => {
  const { gh, client } = setup({ 'data-1': {} });
  await client.upload([new File(['1'], 'a.txt'), new File(['2'], 'a.txt'), new File(['3'], 'b.txt')], 'SE');
  assert.deepEqual(await paths(client), ['SE/a (2).txt', 'SE/a.txt', 'SE/b.txt']);
  assert.equal(gh.log.filter(l => l.startsWith('PATCH')).length, 1);
});

test('Gleichzeitiger Upload mit gleichem Namen verliert nichts', async () => {
  const { gh, client } = setup({ 'data-1': {} });
  const other = createClient({ token: TOKEN, fetch: gh.fetch });
  gh.beforeNextRefUpdate(() => other.upload([new File(['andere'], 'Skript.pdf')], 'SE'));
  assert.deepEqual(await client.upload([new File(['meine'], 'Skript.pdf')], 'SE'), ['SE/Skript (2).pdf']);
  assert.equal(await textOf(client, 'SE/Skript.pdf'), 'andere');
  assert.equal(await textOf(client, 'SE/Skript (2).pdf'), 'meine');
});

test('Datei bekommt nicht den Namen eines Ordners', async () => {
  const { client } = setup({ 'data-1': { 'SE/Games/x.txt': 'x' } });
  assert.deepEqual(await client.upload([new File(['1'], 'Games')], 'SE'), ['SE/Games (2)']);
  assert.equal(await textOf(client, 'SE/Games/x.txt'), 'x');
});

test('Abgebrochener Upload hinterlässt keine halbe Datei', async () => {
  const { gh, client } = setup({ 'data-1': { 'SE/x.txt': 'x' } });
  gh.failNext('/git/blobs', 500, { after: 2 });
  await assert.rejects(client.upload([randomFile('gross.zip', 60 * MB)], 'SE'), /GitHub-Fehler 500/);
  assert.deepEqual(await paths(client), ['SE/x.txt']);
});

test('Volles Repo: nächstes wird genommen, sonst Meldung', async () => {
  const { gh, client } = setup({ 'data-10': {}, 'data-2': {}, 'data-1': {} });
  gh.repo('data-1').size = REPO_LIMIT / 1024;
  await client.upload([new File(['1'], 'a.txt')], 'SE');
  assert.equal((await find(client, 'SE/a.txt')).repo, 'demo/data-2');
  gh.repo('data-2').size = gh.repo('data-10').size = REPO_LIMIT / 1024;
  await client.load(); // Größenänderungen von außen sieht die Seite erst nach dem Neuladen
  await assert.rejects(client.upload([new File(['1'], 'b.txt')], 'SE'), /Der Speicher ist voll/);
});

test('Neues leeres Repo wird ohne Eintragen übernommen', async () => {
  const { gh, client } = setup({ 'data-1': {}, drive: { 'index.html': 'x' } });
  gh.repo('data-1').size = REPO_LIMIT / 1024;
  gh.addRepo('data-2');
  assert.deepEqual(await paths(client), []);
  await client.upload([new File(['1'], 'a.txt')], 'SE');
  assert.equal((await find(client, 'SE/a.txt')).repo, 'demo/data-2');
});

test('Mehr als 100 Repos im Account', async () => {
  const many = Object.fromEntries(Array.from({ length: 100 }, (_, i) => ['x' + i, {}]));
  const { client } = setup({ ...many, 'data-1': { 'SE/a.txt': 'a' } });
  assert.deepEqual(await paths(client), ['SE/a.txt']);
});

test('Kein Daten-Repo: Meldung sagt, was zu tun ist', async () => {
  const { client } = setup({ drive: {} });
  await assert.rejects(client.load(), /data-1/);
});

test('Neuer Ordner', async () => {
  const { client } = setup({ 'data-1': null });
  await client.createFolder('', 'SE');
  assert.ok(await find(client, 'SE/.gitkeep'));
  await assert.rejects(client.createFolder('', 'se'), /gibt es schon/);
});

test('Ordner verschieben, auch über mehrere Repos und mit geteilter Datei', async () => {
  const { client } = setup({
    'data-1': { 'SE/Alt/a.txt': 'a', 'SE/Alt/g.zip.~parts/001': 'g1', 'SE/Alt/g.zip.~parts/002': 'g2', 'SE/Alter.txt': 'bleibt' },
    'data-2': { 'SE/Alt/b.txt': 'b' },
  });
  await client.move('SE/Alt', 'TE', 'Neu');
  assert.deepEqual(await paths(client), ['SE/Alter.txt', 'TE/Neu/a.txt', 'TE/Neu/b.txt', 'TE/Neu/g.zip']);
  assert.equal(await textOf(client, 'TE/Neu/g.zip'), 'g1g2');
});

test('Datei verschieben und umbenennen', async () => {
  const { client } = setup({ 'data-1': { 'SE/a.txt': 'a', 'SE/g.zip.~parts/001': 'g' }, 'data-2': { 'TE/a.txt': 'alt' } });
  await client.move('SE/a.txt', 'TE', 'a.txt');
  assert.equal(await textOf(client, 'TE/a (2).txt'), 'a');
  assert.equal(await textOf(client, 'TE/a.txt'), 'alt');
  await client.move('TE/a.txt', 'TE', 'A.txt');
  assert.equal(await textOf(client, 'TE/A.txt'), 'alt');
  await client.move('SE/g.zip', 'SE', 'h.zip');
  assert.equal(await textOf(client, 'SE/h.zip'), 'g');
});

test('Mehreres auf einmal verschieben: ein Commit pro Repo', async () => {
  const { gh, client } = setup({
    'data-1': { 'SE/a.txt': 'a', 'SE/Alt/b.txt': 'b', 'SE/Alt/c.txt': 'c', 'TE/a.txt': 'alt' },
    'data-2': { 'SE/Alt/d.txt': 'd' },
  });
  await client.load();
  const before = gh.log.filter(l => l.startsWith('PATCH')).length;
  // SE/Alt/b.txt liegt im ebenfalls gewählten Ordner und zieht mit ihm um.
  await client.move(['SE/a.txt', 'SE/Alt', 'SE/Alt/b.txt'], 'TE');
  assert.deepEqual(await paths(client), ['TE/Alt/b.txt', 'TE/Alt/c.txt', 'TE/Alt/d.txt', 'TE/a (2).txt', 'TE/a.txt']);
  assert.equal(gh.log.filter(l => l.startsWith('PATCH')).length - before, 2);
  await assert.rejects(client.move(['TE/a.txt', 'TE/Alt'], 'TE/Alt'), /in sich selbst/);
  assert.equal(await textOf(client, 'TE/a.txt'), 'alt');
});

test('Verbotene Ordner-Ziele ändern nichts', async () => {
  const { client } = setup({ 'data-1': { 'SE/a/x.txt': 'x', 'SE/b/y.txt': 'y' } });
  await assert.rejects(client.move('SE', 'SE', 'x'), /in sich selbst/);
  await assert.rejects(client.move('SE/a', 'SE', 'b'), /gibt es schon/);
  assert.deepEqual(await paths(client), ['SE/a/x.txt', 'SE/b/y.txt']);
});

test('Schrägstrich im Namen wird abgelehnt', async () => {
  const { client } = setup({ 'data-1': { 'SE/a.txt': 'a' } });
  await assert.rejects(client.createFolder('SE', 'x/y'), /geht nicht als Name/);
  await assert.rejects(client.move('SE/a.txt', 'SE', 'x/y.txt'), /geht nicht als Name/);
  assert.deepEqual(await paths(client), ['SE/a.txt']);
});

test('Löschen trifft nur das Gemeinte', async () => {
  const { client } = setup({ 'data-1': { 'SE/a/x.txt': 'x', 'SE/ab.txt': 'ab', 'SE/g.zip.~parts/001': 'g' } });
  await client.remove('SE/a');
  await client.remove('SE/g.zip');
  assert.deepEqual(await paths(client), ['SE/ab.txt']);
  await assert.rejects(client.remove('SE/a'), /gibt es nicht mehr/);
});

test('Mehreres auf einmal löschen: ein Commit pro Repo', async () => {
  const { gh, client } = setup({ 'data-1': { 'SE/a.txt': 'a', 'SE/b.txt': 'b', 'SE/c.txt': 'c' }, 'data-2': { 'SE/Ordner/d.txt': 'd' } });
  await client.load();
  const before = gh.log.filter(l => l.startsWith('PATCH')).length;
  await client.remove(['SE/a.txt', 'SE/b.txt', 'SE/Ordner']);
  assert.deepEqual(await paths(client), ['SE/c.txt']);
  assert.equal(gh.log.filter(l => l.startsWith('PATCH')).length - before, 2);
});

test('Abgeschnittene Dateiliste ist ein Fehler', async () => {
  const { gh, client } = setup({ 'data-1': {} });
  gh.repo('data-1').truncated = true;
  await assert.rejects(client.load(), /zu viele Dateien/);
});

test('Meldungen sind verständlich und ohne Schlüssel', async () => {
  const cases = [
    [401, {}, /Link ist ungültig/],
    [429, {}, /zu viele Anfragen/],
    [403, { headers: { 'x-ratelimit-remaining': '0' } }, /zu viele Anfragen/],
    [403, { message: 'You have exceeded a secondary rate limit' }, /zu viele Anfragen/],
    [403, {}, /GitHub-Fehler 403/],
  ];
  for (const [status, options, pattern] of cases) {
    const { gh, client } = setup({ 'data-1': {} });
    gh.failNext('/user/repos', status, options);
    await assert.rejects(client.load(), e => pattern.test(e.message) && !e.message.includes(TOKEN));
  }
  const offline = createClient({ token: TOKEN, fetch: () => Promise.reject(new TypeError('Failed to fetch')) });
  await assert.rejects(offline.load(), /Keine Verbindung/);
});

test('Admin-Bereich: verschlüsselt auf GitHub, lesbar nur mit Schlüssel', async () => {
  const { createKeyFile, unlock } = await import('../js/lock.js');
  const { gh, client } = setup({ 'data-1': { 'SE/a.txt': 'offen' } });
  await assert.rejects(client.upload([new File(['x'], 'x.txt')], '.admin'), /gesperrt/);
  assert.equal(await client.readKey(), null);

  const { text, lock } = await createKeyFile('admin-passwort');
  const sha = await client.writeKey(text);
  await assert.rejects(client.writeKey(text), /gibt es schon/);
  client.setLock(lock);
  const file = randomFile('geheim.bin', 3 * MB);
  await client.upload([file], '.admin');
  const item = await find(client, '.admin/geheim.bin');
  assert.deepEqual(await bytes(await client.download(item)), await bytes(file));

  // Was bei GitHub liegt, ist nicht der Inhalt.
  const stored = await bytes(await (await gh.fetch(`https://api.github.com/repos/${item.repo}/git/blobs/${item.blobs[0].sha}`, { headers: { Accept: 'application/vnd.github.raw+json' } })).blob());
  assert.notDeepEqual(stored.subarray(12, 100), (await bytes(file)).subarray(0, 88));
  const other = createClient({ token: TOKEN, fetch: gh.fetch });
  await assert.rejects(other.download(item), /gesperrt/);
  other.setLock(await unlock((await other.readKey()).text, 'admin-passwort'));
  assert.deepEqual(await bytes(await other.download(item)), await bytes(file));

  await assert.rejects(client.move('.admin/geheim.bin', 'SE', 'geheim.bin'), /Admin-Bereich/);
  await assert.rejects(client.move('SE/a.txt', '.admin', 'a.txt'), /Admin-Bereich/);
  await assert.rejects(client.createFolder('', '.admin'), /geht nicht als Name/);

  const changed = await client.writeKey(await lock.reseal('neues-passwort'), sha);
  await assert.rejects(client.writeKey(text, sha), /woanders geändert/);
  await unlock((await client.readKey()).text, 'neues-passwort');
  assert.equal((await client.readKey()).sha, changed);
});

test('Admin-Datei über 25 MB wird in Teilen verschlüsselt', async () => {
  const { createKeyFile } = await import('../js/lock.js');
  const { client } = setup({ 'data-1': {} });
  const { text, lock } = await createKeyFile('admin-passwort');
  await client.writeKey(text);
  client.setLock(lock);
  const file = randomFile('gross.bin', 30 * MB);
  await client.upload([file], '.admin');
  const item = await find(client, '.admin/gross.bin');
  assert.equal(item.blobs.length, 2);
  assert.deepEqual(await bytes(await client.download(item)), await bytes(file));
});

test('Admin-Dateien landen in data-admin, normale nie', async () => {
  const { createKeyFile } = await import('../js/lock.js');
  const { client } = setup({ 'data-1': {}, 'data-admin': {} });
  const { text, lock } = await createKeyFile('admin-passwort');
  await client.writeKey(text);
  client.setLock(lock);
  await client.upload([new File(['a'], 'a.txt')], '.admin');
  await client.createFolder('.admin', 'Ordner');
  await client.upload([new File(['b'], 'b.txt')], 'SE');
  const repoOf = async path => (await find(client, path)).repo;
  assert.equal(await repoOf('.admin.key'), 'demo/data-admin');
  assert.equal(await repoOf('.admin/a.txt'), 'demo/data-admin');
  assert.equal(await repoOf('.admin/Ordner/.gitkeep'), 'demo/data-admin');
  assert.equal(await repoOf('SE/b.txt'), 'demo/data-1');
});

test('Die README ganz oben im Repo bleibt unberührt', async () => {
  const { client } = setup({ 'data-1': { 'README.md': 'Speicher', 'SE/README.md': 'eigene' } });
  await assert.rejects(client.createFolder('', 'readme.md'), /gibt es schon/);
  await client.upload([new File(['neu'], 'README.md')], '');
  await client.move('SE/README.md', '', 'README.md');
  assert.deepEqual(await paths(client), ['README (2).md', 'README (3).md']);
});

test('Nach dem Laden: neuer Ordner und kleine Datei mit je höchstens 2 Anfragen', async () => {
  const repos = Object.fromEntries(Array.from({ length: 9 }, (_, i) => ['data-' + (i + 1), {}]));
  const { gh, client } = setup({ ...repos, 'data-1': { 'SE/x.txt': 'x' } });
  await client.load();
  const count = async task => {
    const before = gh.log.length;
    await task();
    return gh.log.slice(before);
  };
  assert.ok((await count(() => client.createFolder('SE', 'Neu'))).length <= 2);
  assert.ok((await count(() => client.upload([new File(['1'], 'a.txt')], 'SE'))).length <= 2);
  const moved = await count(() => client.move('SE/a.txt', 'SE/Neu', 'a.txt'));
  assert.ok(!moved.some(l => l.includes('/user/repos')), moved.join('\n'));
  assert.deepEqual(client.items().map(i => i.path).filter(p => !p.endsWith('.gitkeep')).sort(), ['SE/Neu/a.txt', 'SE/x.txt']);
});

test('Gelöschtes steht im Verlauf und lässt sich wiederherstellen, ohne etwas zu überschreiben', async () => {
  const { client } = setup({ 'data-1': { 'SE/X/a.txt': 'alt', 'SE/X/gross.zip.~parts/001': '1', 'SE/X/gross.zip.~parts/002': '2', 'SE/b.txt': 'b' }, 'data-2': null });
  await client.load();
  await client.remove('SE/X');
  await client.upload([new File(['neu'], 'a.txt')], 'SE/X');
  const entry = (await client.history()).find(c => c.message === 'Löschen: SE/X');
  assert.deepEqual((await client.changes(entry)).lost.sort(), ['SE/X/a.txt', 'SE/X/gross.zip']);
  assert.deepEqual((await client.restore(entry)).sort(), ['SE/X/a (2).txt', 'SE/X/gross.zip']);
  assert.equal(await textOf(client, 'SE/X/a.txt'), 'neu');
  assert.equal(await textOf(client, 'SE/X/a (2).txt'), 'alt');
  assert.equal(await textOf(client, 'SE/X/gross.zip'), '12');
});

test('Verschobenes zählt im Verlauf nicht als gelöscht', async () => {
  const { client } = setup({ 'data-1': { 'SE/a.txt': 'a' } });
  await client.load();
  await client.move('SE/a.txt', 'TE', 'a.txt');
  const [entry] = await client.history();
  assert.equal(entry.message, 'Verschieben: SE/a.txt → TE/a.txt');
  assert.deepEqual(await client.changes(entry), { added: ['TE/a.txt'], removed: ['SE/a.txt'], lost: [] });
});

test('Verlauf verrät ohne Passwort nichts aus dem Admin-Bereich', async () => {
  const { client } = setup({ 'data-1': { '.admin/geheim.txt': 'x', 'SE/a.txt': 'a' } });
  await client.load();
  await client.remove('.admin/geheim.txt');
  const [entry] = await client.history();
  assert.equal(entry.message, 'Löschen');
  assert.deepEqual(await client.changes(entry), { added: [], removed: [], lost: [] });
});

test('Datum der letzten Änderung, über 100 Dateien hinweg und nur einmal gefragt', async () => {
  const { gh, client } = setup({ 'data-1': Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`SE/${i}.txt`, 'x' + i])) });
  await client.load();
  await client.upload([new File(['neu'], 'neu.txt')], 'SE');
  const items = client.items();
  const dates = await client.dates(items);
  assert.equal(dates.size, 151);
  assert.ok(dates.get('SE/neu.txt') > dates.get('SE/149.txt') && dates.get('SE/149.txt') > 0);
  await client.dates(items);
  assert.equal(gh.log.filter(l => l === 'POST /graphql').length, 2);
});

const archived = gh => {
  const tree = gh.blobs('archiv');
  return { paths: [...tree.keys()].filter(p => p !== 'README.md').map(p => p.replace(/^\d{4}-\d\d-\d\d \d\d-\d\d-\d\d\//, '')), of: end => tree.get([...tree.keys()].find(p => p.endsWith(end))) };
};

test('Löschen legt vorher eine Kopie ins Archiv: eine Datei einzeln, ein Ordner als ZIP', async () => {
  const { gh, client } = setup({ 'data-1': { 'SE/a.txt': 'A', 'SE/X/b.txt': 'B', 'SE/X/g.zip.~parts/001': '1', 'SE/X/g.zip.~parts/002': '2' }, archiv: {} });
  assert.ok((await paths(client)).every(p => p.startsWith('SE/')));
  assert.equal(await client.remove('SE/a.txt'), true);
  // Von jemand anderem nach dem Laden dazugelegt, muss auch ins Archiv
  await createClient({ token: TOKEN, fetch: gh.fetch }).upload([new File(['C'], 'c.txt')], 'SE/X');
  await client.remove('SE/X');
  assert.deepEqual(archived(gh).paths, ['SE/a.txt', 'X.zip']);
  assert.equal(new TextDecoder().decode(archived(gh).of('a.txt')), 'A');
  const text = async name => (await unzip(archived(gh).of('X.zip'), name)).text();
  assert.deepEqual([await text('SE/X/b.txt'), await text('SE/X/g.zip'), await text('SE/X/c.txt')], ['B', '12', 'C']);
  assert.deepEqual(await paths(client), []);
});

test('Admin-Dateien bleiben im Archiv verschlüsselt', async () => {
  const { gh, client } = setup({ 'data-1': {}, archiv: {} });
  client.setLock((await createKeyFile('ein langes Passwort')).lock);
  await client.upload([new File(['geheim'], 'a.txt')], '.admin');
  await client.load();
  await client.remove('.admin/a.txt');
  assert.deepEqual(archived(gh).paths, ['.admin/a.txt']);
  assert.ok(!new TextDecoder().decode(archived(gh).of('a.txt')).includes('geheim'));
});

test('Klappt die Kopie nicht, wird nichts gelöscht', async () => {
  const { gh, client } = setup({ 'data-1': { 'SE/a.txt': 'A' }, archiv: {} });
  await client.load();
  gh.failNext('archiv/git/blobs', 500);
  await assert.rejects(client.remove('SE/a.txt'), /500/);
  assert.deepEqual(await paths(client), ['SE/a.txt']);
});

test('Verknüpfung folgt dem Original beim Umbenennen und verschwindet mit ihm, über Repos hinweg', async () => {
  const { client } = setup({ 'data-1': { 'AIB/x.txt': 'x' }, 'data-2': { 'SEB/CN/a.txt': 'a', 'SEB/CN/Ü/b.txt': 'b' } });
  await client.load();
  await client.linkFolder('SEB/CN', 'AIB', 'CN');
  const target = (name = 'CN') => readLinks(client.items()).get('AIB/' + name);
  assert.equal(target(), 'SEB/CN');
  await assert.rejects(client.linkFolder('SEB/CN', 'AIB', 'cn'), /gibt es hier schon/);
  await assert.rejects(client.linkFolder('SEB', 'SEB/CN', 'SEB'), /in sich selbst/);
  await client.move('SEB/CN', 'SEB', 'Netze [SPO4]');
  assert.equal(target('Netze [SPO4]'), 'SEB/Netze [SPO4]');
  // Ein eigener Name der Verknüpfung bleibt.
  await client.move('AIB/Netze [SPO4]', 'AIB', 'CN');
  await client.move('SEB/Netze [SPO4]', 'SEB', 'Netze');
  assert.equal(target(), 'SEB/Netze');
  await client.move(['SEB'], 'Archiviert');
  assert.equal(target(), 'Archiviert/SEB/Netze');
  await client.remove('Archiviert/SEB/Netze');
  assert.equal(target(), undefined);
  assert.deepEqual(await paths(client), ['AIB/x.txt']);
});

test('Verknüpfung löschen lässt das Original stehen', async () => {
  const { gh, client } = setup({ 'data-1': { 'SEB/CN/a.txt': 'a' }, archiv: {} });
  await client.load();
  await client.linkFolder('SEB/CN', 'AIB', 'CN');
  await client.remove('AIB/CN');
  assert.deepEqual(await paths(client), ['SEB/CN/a.txt']);
  assert.deepEqual(archived(gh).paths, []);
});
