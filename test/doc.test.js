import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { docParagraphs } from '../js/doc.js';

// cfb.js ist ein klassisches Browser-Skript; so geladen wie im Browser.
const CFB = vm.runInThisContext(readFileSync(new URL('../vendor/cfb.js', import.meta.url), 'utf8') + '\n;CFB');

// Baut eine .doc nach [MS-DOC]: Kopf im Strom WordDocument, Stückliste im Strom 1Table.
function makeDoc(pieces, mainLength) {
  const word = new Uint8Array(4096);
  const w = new DataView(word.buffer);
  w.setUint16(0, 0xa5ec, true);
  w.setUint16(10, 0x0200, true); // Stückliste in 1Table
  w.setUint16(32, 14, true); // csw
  w.setUint16(62, 22, true); // cslw
  w.setInt32(76, mainLength, true); // ccpText
  w.setUint16(152, 93, true); // cbRgFcLcb
  const cps = [0];
  const pcds = [];
  let at = 1024;
  for (const [text, eightBit] of pieces) {
    cps.push(cps.at(-1) + text.length);
    if (eightBit) {
      word.set(Uint8Array.from(text, c => c.charCodeAt(0)), at);
      pcds.push(0x40000000 | (at * 2));
      at += text.length;
    } else {
      for (const [i, c] of [...text].entries()) w.setUint16(at + i * 2, c.charCodeAt(0), true);
      pcds.push(at);
      at += text.length * 2;
    }
  }
  const table = new Uint8Array(200);
  const t = new DataView(table.buffer);
  t.setUint8(0, 1); // ein Prc-Eintrag, der übersprungen werden muss
  t.setUint16(1, 2, true);
  t.setUint8(5, 2);
  t.setUint32(6, 4 + pieces.length * 12, true);
  cps.forEach((cp, i) => t.setUint32(10 + i * 4, cp, true));
  pcds.forEach((fc, i) => t.setUint32(10 + cps.length * 4 + i * 8 + 2, fc, true));
  w.setUint32(154 + 33 * 8, 0, true); // fcClx
  const file = CFB.utils.cfb_new();
  CFB.utils.cfb_add(file, '/WordDocument', word);
  CFB.utils.cfb_add(file, '/1Table', table);
  return new Uint8Array(CFB.write(file, { type: 'array' }));
}

test('Alte Word-Datei: Text aus 8- und 16-Bit-Stücken, Felder, Tabelle, ohne Fußzeile', () => {
  const main = ['Hallo Welt\r', 'Größe 5 € – Seite \x13 PAGE \x143\x15 von\x13 NUMPAGES \x15\rA\x07B\x07\x07\r'];
  const bytes = makeDoc([[main[0], true], [main[1], false], ['Fußzeile\r', false]], main.join('').length);
  assert.deepEqual(docParagraphs(bytes, CFB), ['Hallo Welt', 'Größe 5 € – Seite 3 von', 'A\tB']);
});

test('Alte Word-Datei: Fremdes gibt eine verständliche Meldung', () => {
  assert.throws(() => docParagraphs(new TextEncoder().encode('kein doc'), CFB), /keine Word-Datei/);
  const file = CFB.utils.cfb_new();
  CFB.utils.cfb_add(file, '/Workbook', new Uint8Array(600));
  assert.throws(() => docParagraphs(new Uint8Array(CFB.write(file, { type: 'array' })), CFB), /keine Word-Datei/);
});
