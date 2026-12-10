import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deflateRawSync } from 'node:zlib';
import { parseDocx } from '../js/docx.js';

// Baut eine minimale ZIP wie Word: Einträge mit lokalem Kopf, Verzeichnis am Ende.
function zip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const [name, text, method] of files) {
    const raw = Buffer.from(text);
    const data = method === 8 ? deflateRawSync(raw) : raw;
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(method, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBytes.length, 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(method, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(nameBytes.length, 28);
    entry.writeUInt32LE(offset, 42);
    locals.push(local, nameBytes, data);
    central.push(entry, nameBytes);
    offset += 30 + nameBytes.length + data.length;
  }
  const dir = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return new Uint8Array(Buffer.concat([...locals, dir, end]));
}

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const doc = body => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${W}><w:body>${body}</w:body></w:document>`;
const html = n => (typeof n === 'string' ? n : `<${n.tag}${Object.entries(n.props).filter(([k]) => k !== 'src').map(([k, v]) => ` ${k}="${v}"`).join('')}>${n.children.map(html).join('')}</${n.tag}>`);

test('Word: Überschrift, fett, kursiv, Liste, Tabelle', async () => {
  const body = '<w:p><w:pPr><w:pStyle w:val="berschrift1"/></w:pPr><w:r><w:t>Titel &amp; mehr</w:t></w:r></w:p>'
    + '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>fett</w:t></w:r><w:r><w:t xml:space="preserve"> und </w:t></w:r><w:r><w:rPr><w:i/><w:b w:val="0"/></w:rPr><w:t>kursiv</w:t></w:r><w:r><w:br/><w:t>Zeile</w:t></w:r></w:p>'
    + '<w:p/>'
    + '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/></w:numPr></w:pPr><w:r><w:t>eins</w:t></w:r></w:p>'
    + '<w:p><w:pPr><w:numPr><w:ilvl w:val="0"/></w:numPr></w:pPr><w:hyperlink r:id="rId1"><w:r><w:t>zwei</w:t></w:r></w:hyperlink></w:p>'
    + '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>A1</w:t></w:r></w:p></w:tc><w:tc><w:p><w:r><w:t>&lt;script&gt;</w:t></w:r></w:p></w:tc></w:tr></w:tbl>';
  const { nodes } = await parseDocx(zip([['[Content_Types].xml', '<Types/>', 0], ['word/document.xml', doc(body), 8]]));
  assert.equal(nodes.map(html).join('\n'), [
    '<h2>Titel & mehr</h2>',
    '<p><strong>fett</strong> und <em>kursiv</em><br></br>Zeile</p>',
    '<p><br></br></p>',
    '<ul><li>eins</li><li>zwei</li></ul>',
    '<table><tbody><tr><td><p>A1</p></td><td><p><script></p></td></tr></tbody></table>',
  ].join('\n'));
});

test('Word: Farbe, Größe, Ausrichtung, Link und Bild', async () => {
  const body = '<w:p><w:pPr><w:jc w:val="center"/></w:pPr><w:r><w:rPr><w:color w:val="C2362B"/><w:sz w:val="28"/><w:u w:val="single"/></w:rPr><w:t>rot</w:t></w:r>'
    + '<w:r><w:rPr><w:color w:val="red;background:url(x)"/></w:rPr><w:t>böse</w:t></w:r></w:p>'
    + '<w:p><w:hyperlink r:id="rLink"><w:r><w:t>Seite</w:t></w:r></w:hyperlink><w:hyperlink r:id="rBad"><w:r><w:t>Skript</w:t></w:r></w:hyperlink></w:p>'
    + '<w:p><w:r><w:drawing><wp:inline><wp:extent cx="952500" cy="476250"/><wp:docPr id="1" descr="Logo"/><a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="rImg"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
  const rels = '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
    + '<Relationship Id="rLink" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="https://example.org/a?b=1&amp;c=2" TargetMode="External"/>'
    + '<Relationship Id="rBad" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="javascript:alert(1)" TargetMode="External"/>'
    + '<Relationship Id="rImg" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/bild.png"/></Relationships>';
  const { nodes, urls } = await parseDocx(zip([['word/document.xml', doc(body), 8], ['word/_rels/document.xml.rels', rels, 8], ['word/media/bild.png', 'PNGDATEN', 0]]));
  assert.equal(nodes.map(html).join('\n'), [
    '<p style="text-align: center"><span style="color: #C2362B; font-size: 14pt; text-decoration: underline">rot</span>böse</p>',
    '<p><a href="https://example.org/a?b=1&c=2">Seite</a>Skript</p>',
    '<p><img alt="Logo" style="width: 100px"></img></p>',
  ].join('\n'));
  assert.equal(urls.length, 1);
  assert.equal(await (await fetch(urls[0])).text(), 'PNGDATEN');
});

test('Word: kaputte oder fremde Datei gibt eine verständliche Meldung', async () => {
  await assert.rejects(parseDocx(new TextEncoder().encode('kein zip')), /keine Word-Datei/);
  await assert.rejects(parseDocx(zip([['a.txt', 'x', 0]])), /keine Word-Datei/);
});
