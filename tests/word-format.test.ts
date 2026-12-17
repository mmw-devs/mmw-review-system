import assert from 'node:assert/strict';
import test from 'node:test';
import { convertWord } from '../src/word-to-json/convert';
import { R } from '../src/word-to-json/xml';
import { makeDocx } from './helpers/docx';

const prefix = '<w:p><w:r><w:t>攻略</w:t></w:r></w:p>' +
  '<w:p><w:pPr><w:outlineLvl w:val="0"/></w:pPr><w:r><w:t>P1</w:t></w:r></w:p>';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

function convert(body: string) {
  const document = makeDocx(prefix + body, { 'word/media/a.png': png },
    `<Relationship Id="i" Type="${R}/image" Target="media/a.png"/>`);
  return convertWord({ document, submission: { duty: 'test', name: '副本' }, profile: { title: 'first-text' } });
}

function picture(rectangle: string) {
  return '<w:p><w:r><w:drawing><wp:inline><wp:extent cx="9525" cy="9525"/>' +
    '<a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="i"/>' + rectangle +
    '</pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>';
}

function cell(shading: string) {
  return `<w:tc><w:tcPr><w:shd ${shading}/></w:tcPr><w:p><w:r><w:t>等级</w:t></w:r></w:p></w:tc>`;
}

test('空裁剪、四边全零和省略裁剪框生成相同的原图与正文', async () => {
  const original = await convert(picture(''));
  assert.equal(original.status, 'candidate');
  for (const rect of ['<a:srcRect/>', '<a:srcRect l="0" b="0" t="0" r="0"/>', '<a:srcRect r="0.0%"/>']) {
    const result = await convert(picture(rect));
    assert.equal(result.status, 'candidate');
    assert.deepEqual(result.strategy, original.strategy);
    assert.deepEqual(result.resources[0]?.bytes, png);
  }
});

test('有实际裁剪或参数无法识别时停止交付并提示图片位置', async () => {
  for (const rect of ['<a:srcRect l="1"/>', '<a:srcRect b="-5%"/>', '<a:srcRect r=""/>', '<a:srcRect/><a:srcRect/>']) {
    const result = await convert(picture(rect));
    assert.equal(result.status, 'failed');
    assert.equal(result.issues[0]?.code, 'E_DRAWING');
    assert.match(result.issues[0]!.source[0]!, /drawing/);
  }
});

test('solid 覆盖背景色，clear 保留背景色，两格颜色可分别追溯', async () => {
  const result = await convert('<w:tbl><w:tr>' +
    cell('w:val="solid" w:color="99CC00" w:fill="FFFFFF"') +
    cell('w:val="clear" w:color="99CC00" w:fill="FFF5EB"') + '</w:tr></w:tbl>');
  assert.equal(result.status, 'candidate');
  const { tokens, nodes } = result.strategy;
  const ids = Object.keys(tokens.colors);
  assert.deepEqual(Object.values(tokens.colors), [{ value: '#99CC00' }, { value: '#FFF5EB' }]);
  const html = ids.map(id => `<td class="guide-background-${id}"><p>等级</p></td>`).join('');
  assert.deepEqual(nodes['test-p1-content01'], { content: `<table><tbody><tr>${html}</tr></tbody></table>` });
});

test('未解析的前景色、主题色和图案底纹不允许静默退化为纯背景色', async () => {
  for (const attrs of ['w:val="solid"', 'w:val="solid" w:color="auto"',
    'w:val="solid" w:color="99CC00" w:themeColor="accent1"', 'w:val="pct20" w:color="99CC00"']) {
    const result = await convert('<w:tbl><w:tr>' + cell(attrs + ' w:fill="FFFFFF"') + '</w:tr></w:tbl>');
    assert.equal(result.status, 'failed');
    assert.equal(result.issues[0]?.code, 'E_TABLE_STYLE');
  }
});
