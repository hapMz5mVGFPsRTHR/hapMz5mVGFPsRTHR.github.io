// Macht aus Markdown einen Baum aus { tag, props, children }, nie HTML-Text.
// shortcut: nur die üblichen Teile von Markdown, bei mehr Bedarf eine fertige Bibliothek nehmen.
const node = (tag, children = [], props = {}) => ({ tag, props, children });

const FENCE = /^\s{0,3}(```+|~~~+)/;
const HEADING = /^(#{1,6})\s+(.*)$/;
const RULE = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>\s?/;
const LIST = /^(\s*)([-*+]|\d{1,9}[.)])\s+(?=\S)/;
const DIVIDER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const INLINE = /\\([\\`*_{}[\]()#+.!|>~-])|(`+)(.{1,2000}?)\2(?!`)|!?\[([^\]]{0,500})\]\(([^)\s]{1,2000})[^)]{0,200}\)|(\*\*|__)(?=\S)(.{1,2000}?)\6|(?<!\w)([*_])(?=\S)(.{1,2000}?)\8(?!\w)|(https?:\/\/[^\s<>)]+)/gs;

const isTable = (lines, i) => lines[i].includes('|') && lines[i + 1]?.includes('|') && DIVIDER.test(lines[i + 1]);
const startsBlock = (lines, i) => [FENCE, HEADING, RULE, QUOTE, LIST].some(r => r.test(lines[i])) || isTable(lines, i);

function inline(text) {
  const out = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    if (m.index > last) out.push(text.slice(last, m.index));
    last = m.index + m[0].length;
    const [, escaped, , code, label, target, , bold, , italic, url] = m;
    if (escaped) out.push(escaped);
    else if (code) out.push(node('code', [code]));
    else if (target) out.push(...(/^https?:\/\//i.test(target) ? [node('a', [label || target], { href: target })] : [label]));
    else if (bold) out.push(node('strong', inline(bold)));
    else if (italic) out.push(node('em', inline(italic)));
    else out.push(node('a', [url], { href: url }));
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

const row = (line, tag) => node('tr', line.trim().replace(/^\||\|$/g, '').split('|').map(cell => node(tag, inline(cell.trim()))));

function blocks(lines) {
  const out = [];
  let i = 0;
  const takeWhile = test => {
    const start = i;
    while (i < lines.length && test(lines[i])) i++;
    return lines.slice(start, i);
  };
  while (i < lines.length) {
    const line = lines[i];
    let m;
    if (!line.trim()) i++;
    else if ((m = FENCE.exec(line))) {
      i++;
      out.push(node('pre', [node('code', [takeWhile(l => !l.trim().startsWith(m[1])).join('\n')])]));
      i++;
    } else if ((m = HEADING.exec(line))) {
      out.push(node('h' + Math.min(6, m[1].length + 1), inline(m[2].replace(/\s+#+\s*$/, ''))));
      i++;
    } else if (RULE.test(line)) {
      out.push(node('hr'));
      i++;
    } else if (QUOTE.test(line)) {
      out.push(node('blockquote', blocks(takeWhile(l => QUOTE.test(l)).map(l => l.replace(QUOTE, '')))));
    } else if ((m = LIST.exec(line))) {
      out.push(list(m));
    } else if (isTable(lines, i)) {
      i += 2;
      out.push(node('table', [node('thead', [row(line, 'th')]), node('tbody', takeWhile(l => l.includes('|')).map(l => row(l, 'td')))]));
    } else {
      const start = i++;
      while (i < lines.length && lines[i].trim() && !startsBlock(lines, i)) i++;
      out.push(node('p', inline(lines.slice(start, i).join('\n').trim())));
    }
  }
  return out;

  function list(first) {
    const indent = first[1].length;
    const ordered = /\d/.test(first[2]);
    const entries = [];
    let m;
    while (i < lines.length && (m = LIST.exec(lines[i])) && m[1].length === indent && /\d/.test(m[2]) === ordered && !RULE.test(lines[i])) {
      const own = [lines[i++].slice(m[0].length)];
      own.push(...takeWhile(l => !l.trim() || l.search(/\S/) > indent).map(l => l.slice(Math.min(m[0].length, Math.max(0, l.search(/\S/))))));
      const [head, ...rest] = blocks(own);
      entries.push(node('li', head?.tag === 'p' ? [...head.children, ...rest] : [head, ...rest].filter(Boolean)));
    }
    return node(ordered ? 'ol' : 'ul', entries, ordered ? { start: parseInt(first[2], 10) } : {});
  }
}

export const parseMarkdown = text => blocks(text.replace(/\r\n?/g, '\n').replaceAll('\t', '    ').split('\n'));
