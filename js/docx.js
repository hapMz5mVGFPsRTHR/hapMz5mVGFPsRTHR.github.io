// Einfache Vorschau für Word-Dateien (.docx): Überschriften, Absätze, fett/kursiv, Listen, Tabellen.
// shortcut: keine Bilder, Links nur als Text, Listen ohne Nummern und Einrückung; reicht zum Lesen, für mehr eine Bibliothek nehmen.
// Liefert Knoten { tag, props, children } wie parseMarkdown, die Seite baut daraus DOM ohne HTML.

const LIMIT = 50 * 1024 * 1024;

// Holt eine Datei aus einer ZIP (eine DOCX ist eine ZIP) und liefert ihren Text.
export async function readZipText(bytes, name) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('Die Datei ist kaputt oder keine Word-Datei.');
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
      if (method === 0) return data.text();
      if (method !== 8) break;
      return new Response(data.stream().pipeThrough(new DecompressionStream('deflate-raw'))).text();
    }
    pos += 46 + nameLength + view.getUint16(pos + 30, true) + view.getUint16(pos + 32, true);
  }
  throw new Error('Die Datei ist kaputt oder keine Word-Datei.');
}

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const decode = text => text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, e) =>
  e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENTITIES[e] ?? all);

// Kleiner XML-Leser: Elemente mit Attributen und Text, mehr braucht document.xml nicht.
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

const kids = (node, name) => node.children.filter(c => typeof c !== 'string' && c.name === name);
const kid = (node, name) => kids(node, name)[0];
const on = flag => flag && !['0', 'false', 'off'].includes(flag.attrs['w:val']);
const make = (tag, children) => ({ tag, props: {}, children });

function runs(node) {
  const out = [];
  for (const child of node.children) {
    if (typeof child === 'string') continue;
    if (child.name === 'w:hyperlink' || child.name === 'w:ins' || child.name === 'w:smartTag') out.push(...runs(child));
    if (child.name !== 'w:r') continue;
    const props = kid(child, 'w:rPr') ?? { children: [] };
    const parts = [];
    for (const part of child.children) {
      if (part.name === 'w:t') parts.push(part.children.join(''));
      else if (part.name === 'w:tab') parts.push('\t');
      else if (part.name === 'w:br' || part.name === 'w:cr') parts.push(make('br', []));
    }
    let nodes = parts;
    if (on(kid(props, 'w:i'))) nodes = [make('em', nodes)];
    if (on(kid(props, 'w:b'))) nodes = [make('strong', nodes)];
    out.push(...nodes);
  }
  return out;
}

function blocks(node) {
  const out = [];
  let list = null;
  for (const child of node.children) {
    if (child.name === 'w:tbl') {
      list = null;
      out.push(make('table', [make('tbody', kids(child, 'w:tr').map(row =>
        make('tr', kids(row, 'w:tc').map(cell => make('td', blocks(cell))))))]));
    } else if (child.name === 'w:sdt') {
      out.push(...blocks(kid(child, 'w:sdtContent') ?? { children: [] }));
    } else if (child.name === 'w:p') {
      const props = kid(child, 'w:pPr') ?? { children: [] };
      const content = runs(child);
      if (kid(props, 'w:numPr')) {
        if (!list) out.push(list = make('ul', []));
        list.children.push(make('li', content));
        continue;
      }
      list = null;
      if (!content.length) continue;
      // Formatvorlagen heißen je nach Sprache „Heading1“ oder „berschrift1“ (Überschrift ohne Ü).
      const style = /^(?:heading|berschrift|title|titel)\s*(\d?)$/i.exec(kid(props, 'w:pStyle')?.attrs['w:val'] ?? '');
      out.push(make(style ? 'h' + Math.min(6, Number(style[1] || 1) + 1) : 'p', content));
    }
  }
  return out;
}

export async function parseDocx(bytes) {
  const body = kid(kid(parseXml(await readZipText(bytes, 'word/document.xml')), 'w:document') ?? { children: [] }, 'w:body');
  if (!body) throw new Error('Die Datei ist kaputt oder keine Word-Datei.');
  return blocks(body);
}
