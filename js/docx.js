// Eigene Vorschau für Word-Dateien (.docx), ohne fremde Bibliothek.
// Kann: Überschriften, Absätze mit Ausrichtung, fett/kursiv/unterstrichen/durchgestrichen, Schriftfarbe und -größe,
// Listen, Tabellen, Bilder und Links (nur http/https).
// Seiten: Word merkt sich, wo es zuletzt umgebrochen hat (lastRenderedPageBreak); daraus werden einzelne Blätter.
// shortcut: keine Schriftarten, Kopf-/Fußzeilen, Textfelder oder Listennummern; reicht zum Lesen.
// Liefert Knoten { tag, props, children } wie parseMarkdown, die Seite baut daraus DOM ohne HTML.

const LIMIT = 50 * 1024 * 1024;
const broken = () => new Error('Die Datei ist kaputt oder keine Word-Datei.');

// Sucht eine Datei in der ZIP (eine DOCX ist eine ZIP) und liefert sie entpackt als Blob, oder null.
async function unzip(bytes, name) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw broken();
  let pos = view.getUint32(end + 16, true);
  for (let i = view.getUint16(end + 10, true); i > 0 && pos + 46 <= bytes.length; i--) {
    if (view.getUint32(pos, true) !== 0x02014b50) break;
    const nameLength = view.getUint16(pos + 28, true);
    if (new TextDecoder().decode(bytes.subarray(pos + 46, pos + 46 + nameLength)) === name) {
      const method = view.getUint16(pos + 10, true);
      const size = view.getUint32(pos + 20, true);
      if (view.getUint32(pos + 24, true) > LIMIT) throw new Error('Die Word-Datei ist zu groß für die Vorschau.');
      const local = view.getUint32(pos + 42, true);
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const data = new Blob([bytes.subarray(start, start + size)]);
      if (method === 0) return data;
      if (method !== 8) throw broken();
      return new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).blob();
    }
    pos += 46 + nameLength + view.getUint16(pos + 30, true) + view.getUint16(pos + 32, true);
  }
  return null;
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = text => text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, e) =>
  e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e] ?? all);

// Kleiner XML-Leser: Elemente mit Attributen und Text, mehr braucht Word nicht.
function parseXml(xml) {
  const root = { name: '', attrs: {}, children: [] };
  const stack = [root];
  const tokens = /<!--[\s\S]*?-->|<[?!][^>]*>|<(\/?)([\w:.-]+)([^>]*?)(\/?)>|([^<]+)/g;
  for (const [, close, name, attrText, selfClose, text] of xml.matchAll(tokens)) {
    const top = stack.at(-1);
    if (text !== undefined) top.children.push(decode(text));
    else if (close) {
      if (stack.length > 1) stack.pop();
    } else if (name) {
      const attrs = Object.fromEntries([...attrText.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map(([, k, a, b]) => [k, decode(a ?? b)]));
      const node = { name, attrs, children: [] };
      top.children.push(node);
      if (!selfClose) stack.push(node);
    }
  }
  return root;
}

const NONE = { name: '', attrs: {}, children: [] };
const kids = (node, name) => node.children.filter(c => typeof c !== 'string' && c.name === name);
const kid = (node, name) => kids(node, name)[0];
const find = (node, name) => kid(node, name) ?? node.children.reduce((hit, c) => hit ?? (typeof c === 'string' ? undefined : find(c, name)), undefined);
const val = node => node?.attrs['w:val'];
const on = flag => flag && !['0', 'false', 'off', 'none'].includes(val(flag));
const make = (tag, children, props = {}) => ({ tag, props, children });
const BREAK = make('page', []); // Seitenumbruch, taucht nie in der Seite auf
const ALIGN = { center: 'center', right: 'right', end: 'right', both: 'justify', distribute: 'justify' };

// Nur geprüfte Werte kommen in Stilangaben: Farbe als Hex, Größe als Zahl.
function runStyle(props) {
  const style = [];
  const color = val(kid(props, 'w:color'));
  if (/^[0-9a-f]{6}$/i.test(color ?? '')) style.push(`color: #${color}`);
  const size = Number(val(kid(props, 'w:sz')));
  if (size >= 2 && size <= 400) style.push(`font-size: ${size / 2}pt`);
  const lines = [on(kid(props, 'w:u')) && 'underline', (on(kid(props, 'w:strike')) || on(kid(props, 'w:dstrike'))) && 'line-through'].filter(Boolean);
  if (lines.length) style.push(`text-decoration: ${lines.join(' ')}`);
  return style.join('; ');
}

function content(node, doc) {
  const out = [];
  for (const child of node.children) {
    if (typeof child === 'string') continue;
    if (child.name === 'w:hyperlink') {
      const href = doc.links.get(child.attrs['r:id']);
      const inner = content(child, doc);
      out.push(...(/^https?:\/\//i.test(href ?? '') ? [make('a', inner.filter(n => n !== BREAK), { href })] : inner));
    } else if (['w:ins', 'w:smartTag', 'w:sdt', 'w:sdtContent', 'w:fldSimple'].includes(child.name)) out.push(...content(child, doc));
    else if (child.name === 'w:r') out.push(...run(child, doc));
  }
  return out;
}

function run(node, doc) {
  const props = kid(node, 'w:rPr') ?? NONE;
  const parts = [];
  for (const part of node.children) {
    if (part.name === 'w:t') parts.push(part.children.join(''));
    else if (part.name === 'w:tab') parts.push('\t');
    else if (part.name === 'w:lastRenderedPageBreak' || (part.name === 'w:br' && part.attrs['w:type'] === 'page')) parts.push(BREAK);
    else if (part.name === 'w:br' || part.name === 'w:cr') parts.push(make('br', []));
    else if (part.name === 'w:drawing' || part.name === 'w:pict') {
      const image = picture(part, doc);
      if (image) parts.push(image);
    }
  }
  return split(parts).flatMap((nodes, i) => [...(i ? [BREAK] : []), ...(nodes.length ? format(nodes, props) : [])]);
}

// Teilt eine Liste an den Seitenumbrüchen.
function split(nodes) {
  const out = [[]];
  for (const node of nodes) node === BREAK ? out.push([]) : out.at(-1).push(node);
  return out;
}

function format(nodes, props) {
  const style = runStyle(props);
  if (style) nodes = [make('span', nodes, { style })];
  if (on(kid(props, 'w:i'))) nodes = [make('em', nodes)];
  if (on(kid(props, 'w:b'))) nodes = [make('strong', nodes)];
  return nodes;
}

function picture(node, doc) {
  const blip = find(node, 'a:blip') ?? find(node, 'v:imagedata');
  const image = doc.images.get(blip?.attrs['r:embed'] ?? blip?.attrs['r:id']);
  if (!image) return null;
  const extent = find(node, 'wp:extent');
  // Word misst in EMU: 9525 EMU sind ein Bildschirmpixel.
  const width = Math.round(Number(extent?.attrs.cx) / 9525);
  return make('img', [], { src: image, alt: find(node, 'wp:docPr')?.attrs.descr ?? '', ...(width > 0 ? { style: `width: ${width}px` } : {}) });
}

function blocks(node, doc) {
  const out = [];
  let list = null;
  for (const child of node.children) {
    if (child.name === 'w:tbl') {
      list = null;
      out.push(make('table', [make('tbody', kids(child, 'w:tr').map(row =>
        make('tr', kids(row, 'w:tc').map(cell => make('td', blocks(cell, doc).filter(n => n !== BREAK))))))]));
    } else if (child.name === 'w:sdt') {
      out.push(...blocks(kid(child, 'w:sdtContent') ?? NONE, doc));
    } else if (child.name === 'w:p') {
      const props = kid(child, 'w:pPr') ?? NONE;
      const [inner, ...later] = split(content(child, doc));
      if (on(kid(props, 'w:pageBreakBefore'))) {
        list = null;
        out.push(BREAK);
      }
      if (kid(props, 'w:numPr')) {
        [inner, ...later].forEach((part, i) => {
          if (i) {
            list = null;
            out.push(BREAK);
            if (!part.length) return;
          } else if (later.length && !part.length) return;
          if (!list) out.push(list = make('ul', []));
          list.children.push(make('li', part));
        });
        continue;
      }
      list = null;
      const align = ALIGN[val(kid(props, 'w:jc'))];
      // Leere Absätze sind in Word Abstand; eine leere Zeile hält ihn.
      if (!inner.length && !later.length) {
        out.push(make('p', [make('br', [])]));
        continue;
      }
      // Formatvorlagen heißen je nach Sprache „Heading1“ oder „berschrift1“ (Überschrift ohne Ü).
      const style = /^(?:heading|berschrift|title|titel)\s*(\d?)$/i.exec(val(kid(props, 'w:pStyle')) ?? '');
      const tag = style ? 'h' + Math.min(6, Number(style[1] || 1) + 1) : 'p';
      [inner, ...later].forEach((part, i) => {
        if (i) out.push(BREAK);
        if (part.length) out.push(make(tag, part, align ? { style: `text-align: ${align}` } : {}));
      });
    }
  }
  return out;
}

// Liefert ein Blatt (section) je Seite, ob die Umbrüche von Word stammen (paged) und die Bild-Adressen (blob:), die die Seite wieder freigeben muss.
export async function parseDocx(bytes) {
  const text = async name => (await unzip(bytes, name))?.text();
  const xml = await text('word/document.xml');
  if (!xml) throw broken();
  const body = kid(kid(parseXml(xml), 'w:document') ?? NONE, 'w:body');
  if (!body) throw broken();
  const doc = { links: new Map(), images: new Map() };
  const urls = [];
  const rels = parseXml(await text('word/_rels/document.xml.rels') ?? '');
  for (const rel of kids(kid(rels, 'Relationships') ?? NONE, 'Relationship')) {
    const { Id: id, Target: target = '', Type: type = '' } = rel.attrs;
    if (type.endsWith('/hyperlink')) doc.links.set(id, target);
    if (type.endsWith('/image')) {
      const blob = await unzip(bytes, target.startsWith('/') ? target.slice(1) : 'word/' + target);
      const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp' }[target.split('.').pop().toLowerCase()];
      // Nur Bildformate, die der Browser sicher anzeigt; WMF/EMF aus alten Vorlagen fallen weg.
      if (blob && mime) {
        const url = URL.createObjectURL(new Blob([blob], { type: mime }));
        urls.push(url);
        doc.images.set(id, url);
      }
    }
  }
  const pages = split(blocks(body, doc)).filter(page => page.length);
  return { nodes: pages.map(page => make('section', page, { className: 'a4' })), urls, paged: xml.includes('<w:lastRenderedPageBreak') };
}

// Excel und PowerPoint sind innen genauso gebaut (ZIP mit XML); js/office.js nutzt diese Leser mit.
export { unzip, parseXml, kids, kid, find, make };
