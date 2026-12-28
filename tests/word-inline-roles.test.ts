import assert from 'node:assert/strict';
import test from 'node:test';
import { validateStrategyJsonText } from '../src/content/strategy-validation';
import { convertWord } from '../src/word-to-json/convert';
import { verifyFragment } from '../src/word-to-json/coverage';
import { R, W } from '../src/word-to-json/xml';
import { makeDocx } from './helpers/docx';

const options = { submission: { duty: 'demo', name: '测试副本' }, profile: { title: 'first-text' } };
const run = (s: string, bold = false) =>
  '<w:r>' + (bold ? '<w:rPr><w:b/></w:rPr>' : '') + '<w:t>' + s + '</w:t></w:r>';
const p = (s: string, level = 0) => '<w:p>' +
  (level ? `<w:pPr><w:outlineLvl w:val="${level - 1}"/></w:pPr>` : '') + run(s) + '</w:p>';
const first = p('MT {T} 攻略') + p('P1', 1);

async function convert(document: Buffer) {
  const result = await convertWord({ ...options, document });
  assert.equal(result.status, 'candidate', JSON.stringify(result.issues));
  assert.deepEqual(validateStrategyJsonText(JSON.stringify(result.strategy)).issues, []);
  return result;
}

test('Word 正文按完整职能词转换，标题、人数和原有花括号保留原意', async () => {
  const { strategy, manifest } = await convert(makeDocx(p('MT {T} 攻略') + p('随机1T、1H、1D') +
    p('战前准备', 1) + p('MT ST H1 H2 D1 D2 D3 D4') + p('P1', 1) + p('T 机制', 2) +
    p('解法1 MT', 3) + p('H2 站位', 4) + p('由T接死刑，H治疗，由 D 引导。') + p('{role:tank} {MT} {{D3}}')));
  assert.equal(strategy.schema_version, '1.3.1');
  assert.deepEqual(strategy.nodes.demo, {
    name: '测试副本', title: 'MT {T} 攻略', introduction: '<p>随机1{role:tank}、1{role:healer}、1{role:dps}</p>',
    preparation: '<h1>战前准备</h1><p>{role:tank:MT} {role:tank:ST} {role:healer:H1} {role:healer:H2} ' +
      '{role:dps:D1} {role:dps:D2} {role:dps:D3} {role:dps:D4}</p>',
  });
  assert.deepEqual(strategy.nodes['demo-p1-m01'], { title: 'T 机制' });
  assert.deepEqual(strategy.nodes['demo-p1-m01-s01'], {
    title: '解法1 MT',
    content: '<h4>{role:healer:H2} 站位</h4><p>由{role:tank}接死刑，{role:healer}治疗，由 {role:dps} 引导。</p>' +
      '<p>{{role:tank}} {{MT}} {{{{D3}}}}</p>',
  });
  assert.ok(manifest.sources.filter(s => s.pointer.endsWith('/title')).every(s => !s.replacements?.length));
});

test('组合、排除条件、形状、英文、标点及网址不拆词，歧义保留并提示原段', async () => {
  const keep = 'TH、非T、紫球T、D3/4、T 字形、T形站位、DOT、MT1、D10、去 D 点、https://example.org/T/H1';
  const { strategy, issues } = await convert(makeDocx(first + p(keep) + p('前往 D 集合')));
  assert.deepEqual(strategy.nodes['demo-p1-m01-pr01'], { content: `<p>${keep}</p><p>前往 D 集合</p>` });
  assert.ok(issues.some(i => i.code === 'I_ROLE_AMBIGUOUS' && i.severity === 'info' &&
    i.source.includes('word/document.xml/body/p[4]')));
});

test('完整分工与人数可以分别引用，不拆开缩写编号或成对场地标点', async () => {
  const line = 'H1/H2、D3/D4、1T/1H/1D、D3/4、B/D、D/A。{https://example.org/T} MT';
  const { strategy } = await convert(makeDocx(first + p(line)));
  assert.deepEqual(strategy.nodes['demo-p1-m01-pr01'], {
    content: '<p>{role:healer:H1}/{role:healer:H2}、{role:dps:D3}/{role:dps:D4}、' +
      '1{role:tank}/1{role:healer}/1{role:dps}、D3/4、B/D、D/A。{{https://example.org/T}} {role:tank:MT}</p>',
  });
});

test('同格式拆分允许合并，跨格式的缩写或复合表达不能只转一半', async () => {
  const { strategy, issues } = await convert(makeDocx(first +
    '<w:p>' + run('M', true) + run('T', true) + '</w:p><w:p>' +
    run('M') + run('T', true) + run('、D') + run('3', true) + run('、') + run('D3', true) + run('/4') + '</w:p>'));
  const block = strategy.nodes['demo-p1-m01-pr01'];
  assert.ok(block && 'content' in block);
  assert.match(block.content, /<strong>\{role:tank:MT\}<\/strong>/u);
  assert.ok(block.content.endsWith('<p>M<strong>T</strong>、D<strong>3</strong>、<strong>D3</strong>/4</p>'));
  assert.ok(issues.some(i => i.code === 'I_ROLE_FORMAT' && i.severity === 'info'));
});

test('行内代码、网址和跨书签的字面示例不激活，段落之间的括号状态独立', async () => {
  const body = first + p('去 D 点，D 外侧安全，D 集合。A、B、C、D。') +
    '<w:p><w:r><w:rPr><w:rStyle w:val="Snippet"/></w:rPr><w:t>MT {D3}</w:t></w:r>' +
    run('，https://example.org/{T}/D，{role:tank:') + '<w:bookmarkStart w:name="测试"/>' +
    run('MT}，由H接。{例') + '</w:p>' + p('MT');
  const doc = makeDocx(body, {
    'word/styles.xml': '<w:styles xmlns:w="' + W + '"><w:style w:styleId="Snippet" w:type="character">' +
      '<w:name w:val="代码"/></w:style></w:styles>',
  }, '<Relationship Id="s" Type="' + R + '/styles" Target="styles.xml"/>');
  const { strategy, issues } = await convert(doc);
  const block = strategy.nodes['demo-p1-m01-pr01'];
  assert.ok(block && 'content' in block);
  assert.match(block.content, /<p>去 D 点，D 外侧安全，D 集合。A、B、C、D。<\/p>/u);
  assert.ok(block.content.includes('<code>MT {D3}</code>，https://example.org/{{T}}/D，{{role:tank:'));
  assert.ok(block.content.endsWith('</span>MT}}，由{role:healer}接。{{例</p><p>{role:tank:MT}</p>'));
  assert.equal(issues.filter(i => i.code === 'I_ROLE_AMBIGUOUS').length, 2);
});

test('未设置代码样式的斜杠命令只保护当前行，正文仍转义花括号', async () => {
  const { strategy } = await convert(makeDocx(first +
    '<w:p>' + run(' /p MT {D3} ') + run('H1', true) + '<w:r><w:br/></w:r>' + run('由T引导') + '</w:p>'));
  assert.deepEqual(strategy.nodes['demo-p1-m01-pr01'], {
    content: '<p> /p MT {{D3}} <strong>H1</strong><br>由{role:tank}引导</p>',
  });
});

test('复核按源词和原偏移逐项验证，不能以改动记录掩盖错位、改名或标记丢失', () => {
  const records = [{
    text:'MT{T}H1', images:[{ offset:2, id:'i' }], links:[], boundaries:['p:0','img:2','/p:7'],
    merged:[], lists:[],
  }];
  const mt = { offset:0, original:'MT', marker:'{role:tank:MT}' };
  const h1 = { offset:5, original:'H1', marker:'{role:healer:H1}' };
  const image = '<img data-asset="i" alt="T">';
  const html = '<p>' + mt.marker + image + '{{T}}' + h1.marker + '</p>';
  const check = (value: string, changes = [mt,h1]) => verifyFragment(value, records, '示例', false, [changes]);
  check(html);
  for (const changed of [
    html.replace(mt.marker, '{role:tank:ST}'),
    html.replace(mt.marker, '{role:healer:MT}'),
    html.replace(mt.marker, 'MT'),
    html.replace(image + '{{T}}', '{{T}}' + image),
    html.replace('{{T}}', '{T}'),
    html.replace(h1.marker, '<strong>{role:</strong>healer:H1}'),
  ]) assert.throws(() => check(changed), { code:'E_CONTENT_LOSS' });
  assert.throws(() => check(html, [mt, { ...h1, offset:6 }]), { code:'E_CONTENT_LOSS' });
  const wrong = { ...mt, marker:'{role:tank:ST}' };
  assert.throws(() => check(html.replace(mt.marker, wrong.marker), [wrong,h1]), { code:'E_CONTENT_LOSS' });
});

test('图片和书签隔断缩写，宏与属性原样保留，转换位置按源段落 UTF-16 偏移记录', async () => {
  const image = '<w:r><w:drawing><wp:inline><wp:docPr descr="MT {D3}"/><a:blip r:embed="img"/></wp:inline></w:drawing></w:r>';
  const url = 'https://example.org/T?role={D3}';
  const document = makeDocx(first + '<w:p>' + run('😀MT') + image + run('，H1') +
    '<w:hyperlink r:id="link">' + run('{T}') + '</w:hyperlink></w:p>' +
    '<w:p>' + run('M') + image + run('T、S') + '<w:bookmarkStart w:name="目标"/>' + run('T') + '</w:p>' +
    '<w:p><w:pPr><w:pStyle w:val="Macro"/></w:pPr>' + run('/p MT {D3}') + '</w:p>', {
    'word/media/id.gif': Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'),
    'word/styles.xml': `<w:styles xmlns:w="${W}"><w:style w:styleId="Macro"/></w:styles>`,
  }, `<Relationship Id="style" Type="${R}/styles" Target="styles.xml"/>` +
    `<Relationship Id="img" Type="${R}/image" Target="media/id.gif"/>` +
    `<Relationship Id="link" Type="${R}/hyperlink" Target="${url}" TargetMode="External"/>`);
  const { strategy, manifest } = await convert(document);
  const block = strategy.nodes['demo-p1-m01-pr01'];
  assert.ok(block && 'content' in block);
  assert.ok(block.content.includes(`alt="MT {D3}">，{role:healer:H1}<a href="${url}">{{T}}</a>`));
  assert.ok(block.content.endsWith('<pre><code>/p MT {D3}</code></pre>'));
  assert.deepEqual(manifest.sources[2]?.replacements, [
    { offset: 2, original: 'MT', marker: '{role:tank:MT}' },
    { offset: 5, original: 'H1', marker: '{role:healer:H1}' },
  ]);
  assert.ok(!manifest.sources[3]?.replacements?.some(r => r.original === 'MT' || r.original === 'ST'));
});

test('分卷同位置的来源独立，表格和列表按各自顶层块计数', async () => {
  const table = '<w:tbl><w:tr><w:tc>' + p('MT') + '</w:tc><w:tc>' + p('H1') + '</w:tc></w:tr></w:tbl>';
  const list = '<w:p><w:pPr><w:numPr><w:numId w:val="1"/></w:numPr></w:pPr>' + run('D4') + '</w:p>';
  const phase = makeDocx(p('P1', 1) + table + list, {
    'word/numbering.xml': `<w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="0">` +
      '<w:lvl w:ilvl="0"><w:numFmt w:val="bullet"/></w:lvl></w:abstractNum>' +
      '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num></w:numbering>',
  }, `<Relationship Id="n" Type="${R}/numbering" Target="numbering.xml"/>`);
  const volumes = new Map([['overview.docx', makeDocx(p('标题') + p('ST'))], ['p1.docx', phase]]);
  const result = await convertWord({ ...options, volumes });
  assert.equal(result.status, 'candidate', JSON.stringify(result.issues));
  assert.deepEqual(result.strategy.nodes['demo-p1-m01-pr01'], {
    content: '<table><tbody><tr><td><p>{role:tank:MT}</p></td><td><p>{role:healer:H1}</p></td></tr></tbody></table>' +
      '<ul><li><p>{role:dps:D4}</p></li></ul>',
  });
  assert.deepEqual(result.manifest.sources.flatMap(s => (s.replacements ?? []).map(r => [s.source, r.offset, r.original])), [
    ['overview.docx/word/document.xml/body/p[2]', 0, 'ST'],
    ['p1.docx/word/document.xml/body/tbl[2]', 0, 'MT'], ['p1.docx/word/document.xml/body/tbl[2]', 2, 'H1'],
    ['p1.docx/word/document.xml/body/p[3]', 0, 'D4'],
  ]);
});
