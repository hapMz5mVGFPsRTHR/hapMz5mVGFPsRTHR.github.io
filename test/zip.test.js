import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32 } from 'node:zlib';
import { makeZip } from '../js/zip.js';
import { unzip } from '../js/docx.js';

test('ZIP: Inhalt, Umlaute im Namen und Prüfsumme stimmen', async () => {
  const bytes = new Uint8Array(await (await makeZip([
    { name: 'SE/Übung.txt', blob: new Blob(['Hallo Welt']) },
    { name: 'leer.txt', blob: new Blob([]) },
  ])).arrayBuffer());
  assert.equal(await (await unzip(bytes, 'SE/Übung.txt')).text(), 'Hallo Welt');
  assert.equal((await unzip(bytes, 'leer.txt')).size, 0);
  assert.equal(new DataView(bytes.buffer).getUint32(14, true), crc32('Hallo Welt'));
});
