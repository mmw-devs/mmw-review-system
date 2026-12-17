import assert from 'node:assert/strict';
import test from 'node:test';
import { readDocx } from '../src/word-to-json/docx-package';
import { makeDocx, makeZip } from './helpers/docx';

const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const image = (target: string) => `<Relationship Id="i1" Type="${rel}/image" Target="${target}"/>`;

test('从包关系定位主文档，解析相对、根路径和外部链接，缓存 XML', async () => {
  const bytes = Buffer.of(1, 2, 3);
  const doc = await readDocx(makeDocx('<w:p/>', {
    'media/图.png': bytes,
    'word/styles.xml': '<styles/>',
  }, `${image('../media/图.png')}
    <Relationship Id="s1" Type="${rel}/styles" Target="/word/styles.xml"/>
    <Relationship Id="l1" Type="${rel}/hyperlink" TargetMode="External" Target="https://example.org/"/>`));
  assert.equal(doc.main, 'word/document.xml');
  assert.equal(doc.xml(doc.main).localName, 'document');
  assert.equal(doc.xml(doc.main), doc.xml(doc.main));
  assert.equal(doc.types.get('media/图.png'), 'image/png');
  assert.deepEqual(doc.files.get('media/图.png'), bytes);
  const links = doc.relations.get(doc.main);
  assert.equal(links?.get('i1')?.target, 'media/图.png');
  assert.equal(links?.get('s1')?.target, 'word/styles.xml');
  assert.deepEqual(links?.get('l1'), {
    type: rel + '/hyperlink', target: 'https://example.org/', external: true,
  });
});

test('拒绝损坏文件、重名条目、危险路径、加密、校验和及解压大小不匹配', async () => {
  for (const bytes of [
    Buffer.of(1, 2, 3),
    makeZip([['a', ''], ['A', '']]),
    makeZip([['../a', '']]),
    makeZip([['a\\b', '']]),
    makeZip([['a/%2e%2E/b', '']]),
  ]) {
    await assert.rejects(readDocx(bytes), { code: 'E_DOCX_PACKAGE' });
  }
  for (const [field, value] of [[8, 1], [16, 0], [24, 3], [24, 70_000_000]] as const) {
    const bytes = makeDocx('<w:p/>');
    const central = bytes.readUInt32LE(bytes.length - 6);
    if (field === 8) bytes.writeUInt16LE(value, central + field);
    else bytes.writeUInt32LE(value, central + field);
    await assert.rejects(readDocx(bytes), { code: value > 64 * 1024 ** 2 ? 'E_DOCX_LIMIT' : 'E_DOCX_PACKAGE' });
  }
});

test('拒绝越界关系、重名关系、外部图片及缺失目标', async () => {
  for (const target of ['../../logo.png', '//example.org/a.png', 'C:/logo.png', '%2e%2e/a.png']) {
    await assert.rejects(readDocx(makeDocx('', {}, image(target))), { code: 'E_DOCX_PACKAGE' });
  }
  const duplicate = image('a.png').repeat(2);
  await assert.rejects(readDocx(makeDocx('', { 'word/a.png': '' }, duplicate)), { code: 'E_DOCX_PACKAGE' });
  const external = `<Relationship Id="i1" Type="${rel}/image" TargetMode="External" Target="https://example.org/a.png"/>`;
  await assert.rejects(readDocx(makeDocx('', {}, external)), { code: 'E_EXTERNAL_RESOURCE' });
  await assert.rejects(readDocx(makeDocx('', {}, image('a.png'))), { code: 'E_ASSET_MISSING' });
});

test('拒绝宏、未声明的部件及不支持的命名空间', async () => {
  const cases: Record<string, string>[] = [
    { 'word/vbaProject.xml': '<macro/>' },
    { 'word/unknown.xyz': '' },
    { 'word/document.xml': '<document/>' },
    { '[Content_Types].xml': '<Types/>' },
    { '_rels/.rels': '<Relationships/>' },
  ];
  for (const extra of cases) {
    await assert.rejects(readDocx(makeDocx('', extra)), { code: 'E_DOCX_PACKAGE' });
  }
});

test('拒绝 XML 错误、DTD 及过深嵌套，提供包内定位', async () => {
  const source = 'word/document.xml';
  await assert.rejects(readDocx(makeDocx('<w:p>')), { code: 'E_DOCX_XML', source });
  const dtd = '<!DOCTYPE document [<!ENTITY x "X">]><document>&x;</document>';
  await assert.rejects(readDocx(makeDocx('', { [source]: dtd })), { code: 'E_DOCX_PACKAGE', source });
  await assert.rejects(readDocx(makeDocx('', { 'word/comments.xml': dtd })), {
    code: 'E_DOCX_PACKAGE', source: 'word/comments.xml',
  });
  const nested = '<w:p>'.repeat(150) + '</w:p>'.repeat(150);
  await assert.rejects(readDocx(makeDocx(nested)), { code: 'E_DOCX_LIMIT', source });
});

test('保留 UTF-16 文本，拒绝声明编码与实际不符的 XML', async () => {
  const text = '\uFEFF<?xml version="1.0" encoding="UTF-16"?><styles>名称</styles>';
  const doc = await readDocx(makeDocx('', { 'word/styles.xml': Buffer.from(text, 'utf16le') }));
  assert.equal(doc.xml('word/styles.xml').textContent, '名称');
  await assert.rejects(readDocx(makeDocx('', { 'word/styles.xml': text })), {
    code: 'E_DOCX_PACKAGE', source: 'word/styles.xml',
  });
});
