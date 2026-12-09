// Test gegen das echte GitHub, nur mit dem Repo "test-live".
// Es beginnt nicht mit "data-", die echte Seite sieht es also nie. Hier wird es als Speicher ausgegeben.
// Aufruf: GH_TOKEN setzen, dann `node test/live.js`. Der Schlüssel wird nie ausgegeben.
import { createHash, randomBytes } from 'node:crypto';
import { createClient } from '../js/github.js';
import { MB } from '../js/tree.js';

const token = process.env.GH_TOKEN;
// Ohne Schlüssel (z. B. bei `node --test`) nichts tun.
if (!token) {
  console.log('Live-Test übersprungen: GH_TOKEN fehlt.');
  process.exit(0);
}

// Nur test-live sichtbar machen, damit echte Speicher-Repos nie berührt werden.
let requests = 0;
async function fetchOnlyTest(url, options) {
  const { cache, ...rest } = options; // Node kennt die Cache-Einstellung des Browsers nicht
  requests++;
  const response = await fetch(url, rest);
  if (!url.includes('/user/repos?')) return response;
  const repos = (await response.json()).filter(r => r.name === 'test-live').map(r => ({ ...r, name: 'data-test' }));
  return new Response(JSON.stringify(repos), { status: response.status, headers: response.headers });
}

const client = () => createClient({ token, fetch: fetchOnlyTest });
const hash = async blob => createHash('sha256').update(new Uint8Array(await blob.arrayBuffer())).digest('hex');
const file = (name, size) => new File([randomBytes(size)], name);
const results = [];

async function check(name, test) {
  const start = Date.now();
  try {
    await test();
    results.push(`PASS ${name} (${Math.round((Date.now() - start) / 1000)} s)`);
  } catch (error) {
    results.push(`FAIL ${name}: ${error.message}`);
  }
  console.log(results.at(-1));
}

async function roundTrip(size) {
  const c = client();
  const original = file(`zufall-${size / MB}mb.bin`, size);
  const [path] = await c.upload([original], 'live');
  const item = (await c.load()).find(i => i.path === path);
  if (!item) throw new Error('nach dem Hochladen nicht gefunden');
  if ((await hash(await c.download(item))) !== (await hash(original))) throw new Error('Inhalt anders');
  return item;
}

await check('3 MB hoch und runter, identisch', () => roundTrip(3 * MB));
await check('110 MB hoch und runter, identisch (in Teilen)', async () => {
  const item = await roundTrip(110 * MB);
  if (item.blobs.length !== 5) throw new Error(`${item.blobs.length} statt 5 Teile`);
});
await check('zwei gleichzeitige Uploads mit gleichem Namen, beide da', async () => {
  const [a, b] = [file('gleich.txt', 1000), file('gleich.txt', 1000)];
  await Promise.all([client().upload([a], 'live'), client().upload([b], 'live')]);
  const items = (await client().load()).filter(i => i.path.startsWith('live/gleich'));
  const found = await Promise.all(items.map(async i => hash(await client().download(i))));
  if (!found.includes(await hash(a)) || !found.includes(await hash(b))) throw new Error(`gefunden: ${items.map(i => i.name).join(', ')}`);
});
await check('Ordner anlegen, umbenennen, verschieben, löschen', async () => {
  const c = client();
  await c.createFolder('live', 'Ordner');
  await c.move('live/gleich.txt', 'live/Ordner', 'umbenannt.txt');
  const paths = (await c.load()).map(i => i.path);
  if (!paths.includes('live/Ordner/umbenannt.txt')) throw new Error('Datei nicht verschoben');
  await c.remove('live');
  if ((await c.load()).some(i => i.path.startsWith('live/'))) throw new Error('nicht gelöscht');
});

await check('Admin-Bereich: verschlüsselt hoch und runter, falsches Passwort scheitert', async () => {
  const { createKeyFile, unlock } = await import('../js/lock.js');
  const c = client();
  const existing = await c.readKey();
  const password = 'live-test-passwort';
  if (existing) c.setLock(await unlock(existing.text, password));
  else {
    const { text, lock } = await createKeyFile(password);
    await c.writeKey(text);
    c.setLock(lock);
  }
  const original = file('geheim.bin', 30 * MB);
  const [path] = await c.upload([original], '.admin');
  const item = (await c.load()).find(i => i.path === path);
  if ((await hash(await c.download(item))) !== (await hash(original))) throw new Error('Inhalt anders');
  const stored = await (await fetchOnlyTest(`https://api.github.com/repos/${item.repo}/git/blobs/${item.blobs[0].sha}`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github.raw+json' } })).arrayBuffer();
  if (Buffer.from(stored).subarray(12, 1000).equals(Buffer.from(await original.slice(0, 988).arrayBuffer()))) throw new Error('liegt unverschlüsselt bei GitHub');
  await unlock((await c.readKey()).text, 'falsch').then(() => { throw new Error('falsches Passwort wurde angenommen'); }, () => {});
  await c.remove(path);
});

await check('Nach dem Laden: neuer Ordner und kleine Datei mit je höchstens 2 Anfragen', async () => {
  const c = client();
  await c.load();
  for (const [name, task] of [['Ordner', () => c.createFolder('', 'schnell')], ['Datei', () => c.upload([file('x.txt', 10)], 'schnell')]]) {
    const before = requests;
    await task();
    if (requests - before > 2) throw new Error(`${name}: ${requests - before} Anfragen`);
  }
  if (!c.items().some(i => i.path === 'schnell/x.txt')) throw new Error('Datei fehlt im bekannten Stand');
  await c.remove('schnell');
});

const failed = results.filter(r => r.startsWith('FAIL')).length;
console.log(failed ? `${failed} Prüfung(en) fehlgeschlagen.` : 'Alles bestanden.');
process.exitCode = failed ? 1 : 0;
