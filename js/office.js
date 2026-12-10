// Eigene Vorschau für Excel (.xlsx) und PowerPoint (.pptx), ohne fremde Bibliothek.
// shortcut: Excel zeigt gespeicherte Werte ohne Zahlenformat (Datum erscheint als Zahl), keine Farben oder verbundenen Zellen;
// PowerPoint zeigt Text und Bilder jeder Folie untereinander statt an ihrer Position. Reicht zum Reinschauen.
import { find, kid, kids, make, parseXml, unzip } from './docx.js';

const broken = () => new Error('Die Datei ist kaputt oder hat ein unbekanntes Format.');
const MAX_ROWS = 2000;
const MAX_COLS = 100;
const IMAGE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp' };

const xml = async (bytes, name) => {
  const file = await unzip(bytes, name);
  return file ? parseXml(await file.text()) : null;
};
const text = node => (typeof node === 'string' ? node : node.children.map(text).join(''));

// Ziel einer Beziehung, relativ zum Ordner der Datei, die darauf zeigt („../media/bild.png“).
function resolve(from, target) {
  if (target.startsWith('/')) return target.slice(1);
  const parts = from.split('/').slice(0, -1);
  for (const part of target.split('/')) {
    if (part === '..') parts.pop();
    else if (part !== '.') parts.push(part);
  }
  return parts.join('/');
}

async function relations(bytes, file) {
  const at = file.lastIndexOf('/');
  const rels = await xml(bytes, `${file.slice(0, at)}/_rels/${file.slice(at + 1)}.rels`);
  return new Map(kids(kid(rels ?? { children: [] }, 'Relationships') ?? { children: [] }, 'Relationship')
    .map(r => [r.attrs.Id, { target: resolve(file, r.attrs.Target ?? ''), external: r.attrs.TargetMode === 'External' }]));
}

// „C12“ → Spalte 2 (0-basiert)
const column = ref => [...ref.replace(/\d+$/, '')].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0) - 1;
const letters = n => (n >= 26 ? letters(Math.floor(n / 26) - 1) : '') + String.fromCharCode(65 + (n % 26));

export async function parseXlsx(bytes) {
  const book = kid(await xml(bytes, 'xl/workbook.xml') ?? { children: [] }, 'workbook');
  if (!book) throw broken();
  const rels = await relations(bytes, 'xl/workbook.xml');
  const shared = kids(kid(await xml(bytes, 'xl/sharedStrings.xml') ?? { children: [] }, 'sst') ?? { children: [] }, 'si').map(si =>
    [...kids(si, 't'), ...kids(si, 'r').map(r => kid(r, 't')).filter(Boolean)].map(text).join(''));
  const nodes = [];
  let cut = false;
  for (const sheet of kids(kid(book, 'sheets') ?? { children: [] }, 'sheet')) {
    const target = rels.get(sheet.attrs['r:id'])?.target;
    const data = target && kid(kid(await xml(bytes, target) ?? { children: [] }, 'worksheet') ?? { children: [] }, 'sheetData');
    const rows = [];
    let width = 0;
    for (const row of kids(data ?? { children: [] }, 'row')) {
      const r = Number(row.attrs.r ?? rows.length + 1) - 1;
      if (r >= MAX_ROWS) {
        cut = true;
        break;
      }
      const cells = (rows[r] = []);
      kids(row, 'c').forEach((c, i) => {
        const at = c.attrs.r ? column(c.attrs.r) : i;
        if (at >= MAX_COLS) return (cut = true);
        const value = text(kid(c, 'v') ?? { children: [] });
        cells[at] = c.attrs.t === 's' ? shared[Number(value)] ?? ''
          : c.attrs.t === 'inlineStr' ? text(kid(c, 'is') ?? { children: [] })
          : c.attrs.t === 'b' ? (value === '1' ? 'WAHR' : 'FALSCH')
          : c.attrs.t === 'e' || c.attrs.t === 'str' ? value
          : value && !Number.isNaN(Number(value)) ? Number(value).toLocaleString('de', { maximumFractionDigits: 10, useGrouping: false }) : value;
        width = Math.max(width, at + 1);
      });
    }
    nodes.push(make('h2', [sheet.attrs.name ?? 'Tabelle']));
    if (!rows.length) {
      nodes.push(make('p', ['Leer.']));
      continue;
    }
    const head = make('tr', [make('th', []), ...Array.from({ length: width }, (_, i) => make('th', [letters(i)]))]);
    const body = Array.from({ length: rows.length }, (_, r) =>
      make('tr', [make('th', [String(r + 1)]), ...Array.from({ length: width }, (_, i) => make('td', rows[r]?.[i] ? [rows[r][i]] : []))]));
    nodes.push(make('div', [make('table', [make('thead', [head]), make('tbody', body)])], { className: 'grid' }));
  }
  if (cut) nodes.push(make('p', [`Gekürzt: Die Vorschau zeigt höchstens ${MAX_ROWS} Zeilen und ${MAX_COLS} Spalten.`]));
  return { nodes, urls: [] };
}

export async function parsePptx(bytes) {
  const deck = kid(await xml(bytes, 'ppt/presentation.xml') ?? { children: [] }, 'p:presentation');
  if (!deck) throw broken();
  const rels = await relations(bytes, 'ppt/presentation.xml');
  const nodes = [];
  const urls = [];
  let number = 0;
  for (const id of kids(kid(deck, 'p:sldIdLst') ?? { children: [] }, 'p:sldId')) {
    const file = rels.get(id.attrs['r:id'])?.target;
    const slide = file && kid(await xml(bytes, file) ?? { children: [] }, 'p:sld');
    if (!slide) continue;
    const links = await relations(bytes, file);
    const parts = [];
    // Formen in Lesereihenfolge, auch in Gruppen.
    const walk = async node => {
      for (const shape of node.children) {
        if (typeof shape === 'string') continue;
        if (shape.name === 'p:grpSp') await walk(shape);
        else if (shape.name === 'p:sp' && kid(shape, 'p:txBody')) {
          const type = find(shape, 'p:ph')?.attrs.type;
          const title = type === 'title' || type === 'ctrTitle';
          for (const p of kids(kid(shape, 'p:txBody'), 'a:p')) {
            const runs = p.children.filter(c => typeof c !== 'string').flatMap(c =>
              c.name === 'a:br' ? [make('br', [])] : c.name === 'a:r' || c.name === 'a:fld' ? [text(kid(c, 'a:t') ?? { children: [] })] : []);
            if (runs.some(r => typeof r !== 'string' || r.trim())) parts.push(make(title ? 'h3' : 'p', runs));
          }
        } else if (shape.name === 'p:pic') {
          const link = links.get(find(shape, 'a:blip')?.attrs['r:embed']);
          const mime = link && !link.external && IMAGE_TYPES[link.target.split('.').pop().toLowerCase()];
          const blob = mime && await unzip(bytes, link.target);
          if (blob) {
            const url = URL.createObjectURL(new Blob([blob], { type: mime }));
            urls.push(url);
            parts.push(make('img', [], { src: url, alt: find(shape, 'p:cNvPr')?.attrs.descr ?? '' }));
          }
        }
      }
    };
    await walk(kid(kid(slide, 'p:cSld') ?? { children: [] }, 'p:spTree') ?? { children: [] });
    nodes.push(make('section', [make('small', [`Folie ${++number}`]), ...parts], { className: 'slide' }));
  }
  if (!nodes.length) throw broken();
  return { nodes, urls };
}
