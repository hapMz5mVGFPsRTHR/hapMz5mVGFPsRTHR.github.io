import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MB, toItems, listFolder, search, cleanName, uniquePath, makeBatches, previewKind, tagsOf, plainName, withTags, allTags, parseTags, sameFolders, searchFolders, linkPath, readLinks, realFolder, realEntry, expandLinks } from '../js/tree.js';

const b = (path, size = 1) => ({ path, sha: path, size });

test('Teile werden eine Datei', () => {
  const [i] = toItems('data-1', [b('SE/a.zip.~parts/002', 5), b('SE/a.zip.~parts/001', 25)]);
  assert.equal(i.path, 'SE/a.zip');
  assert.equal(i.name, 'a.zip');
  assert.equal(i.size, 30);
  assert.deepEqual(i.blobs.map(x => x.sha), ['SE/a.zip.~parts/001', 'SE/a.zip.~parts/002']);
});

test('Ordner aus mehreren Repos', () => {
  const items = [
    ...toItems('data-1', [b('README.md'), b('SE/x.txt')]),
    ...toItems('data-2', [b('SE/Neu/.gitkeep'), b('TE/y.txt')]),
  ];
  assert.deepEqual(listFolder(items, ''), { folders: ['SE', 'TE'], files: [] });
  assert.deepEqual(listFolder(items, 'SE').folders, ['Neu']);
  assert.deepEqual(listFolder(items, 'SE').files.map(f => f.name), ['x.txt']);
  assert.deepEqual(listFolder(items, 'SE/Neu').files, []);
});

test('Suche findet alle Wörter im Pfad, aber keine .gitkeep', () => {
  const items = toItems('data-1', [b('SE/Games/X-Game.zip'), b('TE/x.txt'), b('SE/Games/.gitkeep')]);
  assert.deepEqual(search(items, 'se x-game').map(i => i.name), ['X-Game.zip']);
  assert.equal(search(items, 'games').length, 1);
});

test('Suche findet Umlaute in beiden Schreibweisen', () =>
  assert.equal(search(toItems('data-1', [b('SE/Übung.pdf')]), 'übung').length, 1));

test('Namen', () => {
  assert.equal(uniquePath('SE/neu.pdf', ['SE/alt.pdf']), 'SE/neu.pdf');
  assert.equal(uniquePath('SE/Skript.pdf', ['SE/skript.pdf', 'SE/Skript (2).pdf']), 'SE/Skript (3).pdf');
  assert.equal(uniquePath('SE.alt/Makefile', ['SE.alt/Makefile']), 'SE.alt/Makefile (2)');
  assert.equal(uniquePath('SE/Üb.pdf', ['SE/Üb.pdf']), 'SE/Üb (2).pdf');
  assert.equal(uniquePath('SE/Skript (2).pdf', ['SE/Skript.pdf', 'SE/Skript (2).pdf']), 'SE/Skript (3).pdf');
  assert.equal(uniquePath('SE/Version (2024).pdf', []), 'SE/Version (2024).pdf');
  assert.equal(cleanName(' Üb.pdf '), 'Üb.pdf');
  for (const n of ['', 'a/b', 'a\\b', '.', '..', '.git', '.GIT', '.gitkeep', 'a.~parts', '.admin', '.Admin.key']) assert.throws(() => cleanName(n), undefined, n);
});

test('Gruppen', () => {
  const f = mb => ({ name: 'f' + mb, size: mb * MB });
  assert.deepEqual(makeBatches([f(300), f(300), f(100)]).map(g => g.length), [1, 2]);
  assert.throws(() => makeBatches([f(501)]), /f501/);
});

test('Vorschau', () => {
  assert.equal(previewKind('a.PDF', 1), 'pdf');
  assert.equal(previewKind('a.jpg', 1), 'image');
  assert.equal(previewKind('a.svg', 1), 'image');
  assert.equal(previewKind('a.gif', 1), 'image');
  assert.equal(previewKind('a.MP4', 30 * MB), 'video');
  assert.equal(previewKind('a.mp3', 1), 'audio');
  assert.equal(previewKind('a.webm', 201 * MB), null);
  assert.equal(previewKind('a.html', 1), 'text');
  assert.equal(previewKind('a.zip', 1), null);
  assert.equal(previewKind('Bericht.DOCX', 5 * MB), 'docx');
  assert.equal(previewKind('Noten.xlsx', MB), 'xlsx');
  assert.equal(previewKind('Vortrag.pptx', MB), 'pptx');
  assert.equal(previewKind('alt.doc', 1), null);
  assert.equal(previewKind('a.pdf', 26 * MB), null);
  assert.equal(previewKind('a.txt', 2 * MB), null);
});

test('Tags stehen im Namen', () => {
  assert.deepEqual(tagsOf('CN [AIB] [SPO4]'), ['AIB', 'SPO4']);
  assert.deepEqual(tagsOf('Liste [alt und neu]'), []);
  assert.equal(plainName('Skript [SPO4].pdf'), 'Skript.pdf');
  assert.equal(plainName('[SPO4]'), '[SPO4]');
  assert.equal(withTags('CN [AIB]', ['SEB', 'AIB']), 'CN [SEB] [AIB]');
  assert.equal(withTags('Skript [SPO4].pdf', ['SPO5'], true), 'Skript [SPO5].pdf');
  assert.equal(withTags('Mathe 1.5 [A]', []), 'Mathe 1.5');
  assert.deepEqual(parseTags('aib, SPO 4;[neu], Neu', ['AIB', 'SPO4']), ['AIB', 'SPO4', 'Neu']);
});

test('Gleiche Ordner und Ordnersuche achten auf Tags', () => {
  const items = toItems('data-1', [b('SE/CN [AIB] [SEB]/a.pdf'), b('TE/CNC/b.pdf'), b('TE/x [aib].pdf')]);
  assert.deepEqual(sameFolders(items, ' cn [XY]'), ['SE/CN [AIB] [SEB]']);
  assert.deepEqual(sameFolders(items, ''), []);
  assert.deepEqual(allTags(items), ['AIB', 'SEB']);
  assert.deepEqual(searchFolders(items, '[aib]'), ['SE/CN [AIB] [SEB]']);
  assert.deepEqual(search(items, '[SEB]').map(i => i.name), ['a.pdf']);
});

test('Verknüpfter Ordner zeigt den Inhalt des Originals', () => {
  const items = toItems('data-1', [b('SEB/CN/a.pdf'), b('SEB/CN/Übung/b.pdf'), b(linkPath('AIB/Netze', 'SEB/CN')), b(linkPath('Alle/AIB', 'AIB')), b('AIB/x.txt')]);
  const links = readLinks(items);
  const shown = expandLinks(items, links);
  assert.deepEqual(listFolder(shown, 'AIB/Netze').files.map(f => f.name), ['a.pdf']);
  assert.deepEqual(listFolder(shown, 'AIB/Netze').folders, ['Übung']);
  assert.deepEqual(listFolder(shown, 'Alle/AIB/Netze').files.map(f => f.name), ['a.pdf']);
  assert.equal(realFolder(links, 'AIB/Netze/Übung'), 'SEB/CN/Übung');
  assert.equal(realFolder(links, 'Alle/AIB/Netze'), 'SEB/CN');
  assert.equal(realEntry(links, 'AIB/Netze'), 'AIB/Netze');
  assert.equal(realEntry(links, 'Alle/AIB/Netze/a.pdf'), 'SEB/CN/a.pdf');
  assert.throws(() => cleanName('.~link~x'));
});

test('Verknüpfungen im Kreis hängen die Seite nicht auf', () => {
  const items = toItems('data-1', [b(linkPath('A/x', 'B')), b(linkPath('B/y', 'A')), b('A/1.txt')]);
  const links = readLinks(items);
  assert.ok(expandLinks(items, links).length < 30);
  assert.equal(typeof realFolder(links, 'A/x/y/x'), 'string');
});
