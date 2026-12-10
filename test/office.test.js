import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parsePptx, parseXlsx } from '../js/office.js';
import { zip } from './zip.js';

const html = n => (typeof n === 'string' ? n : `<${n.tag}>${n.children.map(html).join('')}</${n.tag}>`);
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const rels = list => `<Relationships>${list.map(([id, target]) => `<Relationship Id="${id}" Type="${REL}/x" Target="${target}"/>`).join('')}</Relationships>`;

test('Excel: Blätter, geteilte Texte, Zahlen, Lücken und Wahrheitswerte', async () => {
  const { nodes } = await parseXlsx(zip([
    ['xl/workbook.xml', '<workbook><sheets><sheet name="Noten" r:id="r1"/><sheet name="Leer" r:id="r2"/></sheets></workbook>', 8],
    ['xl/_rels/workbook.xml.rels', rels([['r1', 'worksheets/sheet1.xml'], ['r2', '/xl/worksheets/sheet2.xml']]), 8],
    ['xl/sharedStrings.xml', '<sst><si><t>Name</t></si><si><r><t>Al</t></r><r><t>i &amp; Bo</t></r></si></sst>', 8],
    ['xl/worksheets/sheet1.xml', '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1"><v>2024</v></c></row>'
      + '<row r="3"><c r="A3" t="s"><v>1</v></c><c r="B3"><v>1.5</v></c><c r="C3" t="b"><v>1</v></c></row></sheetData></worksheet>', 8],
    ['xl/worksheets/sheet2.xml', '<worksheet><sheetData/></worksheet>', 0],
  ]));
  assert.equal(nodes.map(html).join('\n'), [
    '<h2>Noten</h2>',
    '<div><table><thead><tr><th></th><th>A</th><th>B</th><th>C</th></tr></thead><tbody>'
      + '<tr><th>1</th><td>Name</td><td></td><td>2024</td></tr><tr><th>2</th><td></td><td></td><td></td></tr>'
      + '<tr><th>3</th><td>Ali & Bo</td><td>1,5</td><td>WAHR</td></tr></tbody></table></div>',
    '<h2>Leer</h2>',
    '<p>Leer.</p>',
  ].join('\n'));
});

test('PowerPoint: Folien in Reihenfolge, Titel, Text, Gruppen und Bilder', async () => {
  const shape = (body, ph = '') => `<p:sp><p:nvSpPr>${ph}</p:nvSpPr><p:txBody>${body}</p:txBody></p:sp>`;
  const { nodes, urls } = await parsePptx(zip([
    ['ppt/presentation.xml', '<p:presentation><p:sldIdLst><p:sldId r:id="r2"/><p:sldId r:id="r1"/></p:sldIdLst></p:presentation>', 8],
    ['ppt/_rels/presentation.xml.rels', rels([['r1', 'slides/slide1.xml'], ['r2', 'slides/slide2.xml']]), 8],
    ['ppt/slides/slide2.xml', `<p:sld><p:cSld><p:spTree>${shape('<a:p><a:r><a:t>Start</a:t></a:r></a:p>', '<p:ph type="ctrTitle"/>')}`
      + `<p:grpSp>${shape('<a:p><a:r><a:t>Eins</a:t></a:r><a:br/><a:r><a:t>Zwei</a:t></a:r></a:p><a:p></a:p>')}</p:grpSp></p:spTree></p:cSld></p:sld>`, 8],
    ['ppt/slides/slide1.xml', '<p:sld><p:cSld><p:spTree><p:pic><p:blipFill><a:blip r:embed="i"/></p:blipFill></p:pic></p:spTree></p:cSld></p:sld>', 8],
    ['ppt/slides/_rels/slide1.xml.rels', rels([['i', '../media/bild.png']]), 8],
    ['ppt/media/bild.png', 'PNG', 0],
  ]));
  assert.equal(nodes.map(html).join('\n'), [
    '<section><small>Folie 1</small><h3>Start</h3><p>Eins<br></br>Zwei</p></section>',
    '<section><small>Folie 2</small><img></img></section>',
  ].join('\n'));
  assert.equal(await (await fetch(urls[0])).text(), 'PNG');
});

test('Excel und PowerPoint: fremde Datei', async () => {
  const other = zip([['word/document.xml', '<w:document/>', 8]]);
  await assert.rejects(parseXlsx(other), /kaputt/);
  await assert.rejects(parsePptx(other), /kaputt/);
});
