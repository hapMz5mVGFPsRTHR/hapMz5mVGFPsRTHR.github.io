// Text aus alten Word-Dateien (.doc, Word 97–2003), nach Microsofts Beschreibung [MS-DOC].
// shortcut: nur der Text in Absätzen, ohne Formatierung, Bilder und Tabellenlinien; für mehr .docx nehmen.
// CFB (vendor/cfb.js) öffnet den Container, in dem eine .doc ihre Teile ablegt.

const broken = () => new Error('Die Datei ist kaputt oder keine Word-Datei.');

export function docParagraphs(bytes, CFB) {
  let file;
  try {
    file = CFB.read(bytes, { type: 'array' });
  } catch {
    throw broken();
  }
  const stream = name => {
    const content = CFB.find(file, name)?.content;
    return content && new Uint8Array(content);
  };
  const word = stream('WordDocument');
  if (!word || word.length < 512) throw broken();
  const w = new DataView(word.buffer);
  if (w.getUint16(0, true) !== 0xa5ec) throw broken();
  const flags = w.getUint16(10, true);
  if (flags & 0x0100) throw new Error('Die Word-Datei ist mit einem Passwort geschützt.');
  const table = stream(flags & 0x0200 ? '1Table' : '0Table');
  if (!table) throw broken();
  // Der Kopf hat drei Blöcke variabler Länge; danach stehen Länge des Haupttextes und Lage der Stückliste.
  const csw = w.getUint16(32, true);
  const lw = 34 + csw * 2;
  const textLength = w.getInt32(lw + 2 + 3 * 4, true);
  const fcLcb = lw + 2 + w.getUint16(lw, true) * 4 + 2;
  let pos = w.getUint32(fcLcb + 33 * 8, true);
  const t = new DataView(table.buffer);
  if (pos >= table.length) throw broken();
  while (t.getUint8(pos) === 1) pos += 3 + t.getUint16(pos + 1, true);
  if (t.getUint8(pos) !== 2) throw broken();
  // Der Text liegt in Stücken, je 8-Bit (Windows-1252) oder 16-Bit (UTF-16).
  const pieces = (t.getUint32(pos + 1, true) - 4) / 12;
  const plc = pos + 5;
  let text = '';
  for (let i = 0; i < pieces && text.length < textLength; i++) {
    const count = t.getUint32(plc + (i + 1) * 4, true) - t.getUint32(plc + i * 4, true);
    const fc = t.getUint32(plc + (pieces + 1) * 4 + i * 8 + 2, true);
    if (fc & 0x40000000) {
      const start = (fc & 0x3fffffff) / 2;
      text += new TextDecoder('windows-1252').decode(word.subarray(start, start + count));
    } else text += new TextDecoder('utf-16le').decode(word.subarray(fc, fc + count * 2));
  }
  text = text.slice(0, textLength);
  // Felder (Seitenzahlen, Verweise): \x13 Befehl \x14 Ergebnis \x15 – nur das Ergebnis bleibt, auch verschachtelt.
  for (let before = ''; before !== text;) {
    before = text;
    text = text.replace(/\x13[^\x13\x14\x15]*\x15/g, '').replace(/\x13[^\x13\x14\x15]*\x14([^\x13\x14\x15]*)\x15/g, '$1');
  }
  return text
    .replace(/\x07/g, '\t').replace(/[\x0b\x0c]/g, '\n').replace(/\x1e/g, '-')
    .replace(/[\x00-\x08\x0e-\x1f]/g, '')
    .split('\r').map(p => p.trimEnd()).filter(Boolean);
}
