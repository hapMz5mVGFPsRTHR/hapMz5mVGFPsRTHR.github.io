import test from 'node:test';
import assert from 'node:assert/strict';
import { parseMarkdown } from '../js/markdown.js';

// Kurzschreibweise, damit die Erwartungen lesbar bleiben.
const show = n => (typeof n === 'string' ? n : `<${n.tag}${n.props.href ? ' ' + n.props.href : ''}>${n.children.map(show).join('')}</${n.tag}>`);
const md = text => parseMarkdown(text).map(show).join('');

test('Überschriften rutschen unter den Seitentitel', () => assert.equal(md('# A\n## B ##'), '<h2>A</h2><h3>B</h3>'));

test('Absätze und Auszeichnung', () => {
  assert.equal(md('a **b** *c* `*d*`\n\ne'), '<p>a <strong>b</strong> <em>c</em> <code>*d*</code></p><p>e</p>');
  assert.equal(md('snake_case_name \\*kein\\*'), '<p>snake_case_name *kein*</p>');
});

test('Listen, auch verschachtelt', () => {
  assert.equal(md('- a\n  - b\n- c'), '<ul><li>a<ul><li>b</li></ul></li><li>c</li></ul>');
  assert.equal(md('1. a\n2. b\n\nText'), '<ol><li>a</li><li>b</li></ol><p>Text</p>');
});

test('Code bleibt unverändert, auch ohne Ende', () => {
  assert.equal(md('```java\n# a **b**\n```\nx'), '<pre><code># a **b**</code></pre><p>x</p>');
  assert.equal(md('```\na'), '<pre><code>a</code></pre>');
});

test('Zitat, Linie, Tabelle', () => {
  assert.equal(md('> a\n\n---'), '<blockquote><p>a</p></blockquote><hr></hr>');
  assert.equal(md('|a|b|\n|-|-|\n|1|2|'), '<table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table>');
});

test('Nur Weblinks werden Links, HTML bleibt Text', () => {
  assert.equal(md('[a](https://x.de)'), '<p><a https://x.de>a</a></p>');
  assert.equal(md('[a](javascript:alert)'), '<p>a</p>');
  assert.deepEqual(parseMarkdown('<img src=x onerror=alert(1)>')[0].children, ['<img src=x onerror=alert(1)>']);
});

test('Jede Eingabe kommt zum Ende', () => {
  for (const t of ['', '-', '- ', '>', '#', '|', '```', '1.', '\t- a', '  x', '**', '- a\n\n\n']) parseMarkdown(t);
});
