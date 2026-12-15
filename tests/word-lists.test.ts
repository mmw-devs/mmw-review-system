import { DOMParser } from '@xmldom/xmldom';
import assert from 'node:assert/strict';
import test from 'node:test';
import { readDocx } from '../src/word-to-json/docx-package';
import { Numbering, renderBlocks, verifyLists } from '../src/word-to-json/lists';
import type { Block } from '../src/word-to-json/model';
import { R, W } from '../src/word-to-json/xml';
import { makeDocx } from './helpers/docx';

async function createList() {
  const xml = `<w:numbering xmlns:w="${W}">
    <w:abstractNum w:abstractNumId="0">
      <w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl>
      <w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%2."/></w:lvl>
      <w:lvl w:ilvl="2"><w:numFmt w:val="bullet"/><w:lvlText w:val="•"/></w:lvl>
      <w:lvl w:ilvl="3"><w:numFmt w:val="decimal"/><w:lvlText w:val="%3.%4"/></w:lvl>
    </w:abstractNum>
    <w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>
    <w:num w:numId="2"><w:abstractNumId w:val="0"/>
      <w:lvlOverride w:ilvl="0"><w:startOverride w:val="5"/></w:lvlOverride>
      <w:lvlOverride w:ilvl="1">
        <w:lvl w:ilvl="1"><w:start w:val="3"/><w:numFmt w:val="decimal"/><w:lvlRestart w:val="0"/></w:lvl>
      </w:lvlOverride>
    </w:num>
  </w:numbering>`;
  const rel = `<Relationship Id="n" Type="${R}/numbering" Target="numbering.xml"/>`;
  const doc = await readDocx(makeDocx('', { 'word/numbering.xml': xml }, rel));
  const numbers = new Numbering(doc);
  return (text: string, depth?: number, id = 1): Block => {
    const source = 'word/document.xml/p';
    const props = `<w:numPr xmlns:w="${W}"><w:ilvl w:val="${depth}"/><w:numId w:val="${id}"/></w:numPr>`;
    const input = depth === undefined ? undefined : new DOMParser().parseFromString(props, 'application/xml').documentElement!;
    const list = numbers.next(input, source);
    return { kind: 'paragraph', text, source, list, inline: text, html: '<p>' + text + '</p>' };
  };
}

test('有序列表内嵌无序列表，回到父级时按上级编号重启', async () => {
  const p = await createList();
  const blocks = [p('甲', 0), p('一', 1), p('点', 2), p('二', 1), p('乙', 0), p('重启', 1)];
  assert.deepEqual(blocks.map(b => b.list?.value), [1, 1, 0, 2, 2, 1]);
  assert.equal(renderBlocks(blocks),
    '<ol><li><p>甲</p><ol><li><p>一</p><ul><li><p>点</p></li></ul></li><li><p>二</p></li></ol></li>' +
    '<li><p>乙</p><ol><li><p>重启</p></li></ol></li></ol>');
});

test('同一抽象列表的实例独立计数，支持起始覆盖和跨父级连续编号', async () => {
  const p = await createList();
  const blocks = [p('甲', 0, 2), p('一', 1, 2), p('乙', 0, 2), p('二', 1, 2), p('丙', 0), p('正文'), p('丁', 0)];
  assert.equal(renderBlocks(blocks),
    '<ol start="5"><li><p>甲</p><ol start="3"><li><p>一</p></li></ol></li>' +
    '<li><p>乙</p><ol start="4"><li><p>二</p></li></ol></li></ol>' +
    '<ol><li><p>丙</p></li></ol><p>正文</p><ol start="2"><li><p>丁</p></li></ol>');
  assert.equal(renderBlocks([p('取消编号', 0, 0)]), '<p>取消编号</p>');
});

test('无法表达的复合编号、缺失定义或没有上级时停止交付', async () => {
  const p = await createList();
  const issue = { code: 'E_NUMBERING', source: 'word/document.xml/p' };
  assert.throws(() => p('复合', 3), issue);
  assert.throws(() => p('缺失', 0, 3), issue);
  assert.throws(() => renderBlocks([p('跳级', 2)]), issue);
});

test('独立核对表格内列表的起始值、项数、顺序和嵌套层级', () => {
  const source = 'word/document.xml/tbl';
  const items = [
    { id: 'a', tag: 'ol', depth: 0, value: 5 },
    { id: 'a', tag: 'ul', depth: 1, value: 0 },
    { id: 'a', tag: 'ol', depth: 0, value: 6 },
  ] as const;
  const nested = '<ul><li>步骤</li></ul>';
  const html = `<ol start="5"><li>甲${nested}</li><li>乙</li></ol>`;
  verifyLists(`<table><tbody><tr><td>${html}</td></tr></tbody></table>`, items, source);
  for (const broken of [
    html.replace('5', '6'),
    html.replace(nested, '') + nested,
    html.replace(nested, '<ol><li>步骤</li></ol>'),
    html.replace('<li>乙</li>', ''),
    html.replace('<li>乙', '<li value="4">乙'),
    html + '<li>额外</li>',
    html + '<ul></ul>',
  ]) {
    assert.throws(() => verifyLists(broken, items, source), { code: 'E_CONTENT_LOSS', source });
  }
  assert.throws(() => verifyLists(html, [], source), { code: 'E_CONTENT_LOSS', source });
});
