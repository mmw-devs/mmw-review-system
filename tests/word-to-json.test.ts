import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, readdirSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { convertWord, json } from '../src/word-to-json/convert';
import { deliver } from '../src/word-to-json/cli';
import { digest } from '../src/word-to-json/model';
import { guideStyles, styleRevision } from '../src/content/style-contract';
import { verifyFragment } from '../src/word-to-json/coverage';
import { W, R, A, child } from '../src/word-to-json/xml';
import { inventoryOf } from '../src/word-to-json/inventory';
import { readDocx } from '../src/word-to-json/docx-package';
import { makeDocx } from './helpers/docx';

const submission = { duty:'demo', name:'测试副本' };
const profile = { title:'first-text' };
const run = (text: string, style = '') => '<w:r>' + style + '<w:t>' + text + '</w:t></w:r>';
const p = (text: string, level = 0) => '<w:p>' + (level ? '<w:pPr><w:outlineLvl w:val="' + (level - 1) + '"/></w:pPr>' : '') + run(text) + '</w:p>';
const title = p('测试攻略');
const phase = p('P1', 1);
const rel = (type: string, path: string, extra = '') =>
  '<Relationship Id="' + type + '" Type="' + R + '/' + type + '" Target="' + path + '" ' + extra + '/>';
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const drawing = '<w:r><w:drawing><wp:inline><wp:extent cx="9525" cy="9525"/><wp:docPr descr="位置&amp;图"/>' +
  '<a:graphic><a:graphicData><pic:pic><pic:blipFill><a:blip r:embed="image"/></pic:blipFill></pic:pic></a:graphicData></a:graphic>' +
  '</wp:inline></w:drawing></w:r>';
const cell = (content: string, props = '') => '<w:tc><w:tcPr>' + props + '</w:tcPr>' + content + '</w:tc>';
const table = (content: string) => '<w:tbl><w:tr>' + cell(content) + '</w:tr></w:tbl>';

async function good(document: Buffer, options = {}) {
  const result = await convertWord({ document, submission, profile, ...options });
  assert.equal(result.status, 'candidate', json(result.issues));
  return result;
}

test('真实压缩包转换到严格四字段 JSON，保留无标题引言、局部格式、宏与提示表', async () => {
  const doc = makeDocx(title + p('A &amp; &lt;B&gt;') + p('攻略须知', 1) +
    '<w:p><w:hyperlink r:id="hyperlink">' + run('P2') + '</w:hyperlink></w:p>' +
    p('战前准备', 1) + '<w:p><w:pPr><w:pStyle w:val="Macro"/></w:pPr><w:r><w:t> /p  </w:t><w:tab/><w:br/><w:br/><w:t>末尾 </w:t></w:r></w:p>' +
    phase + p('火环', 2) + table(p('·防护职能注意·') + p('不能分摊')) +
    '<w:p><w:pPr><w:outlineLvl w:val="2"/></w:pPr>' + run('解法1') + run('旧', '<w:rPr><w:strike/></w:rPr>') + '</w:p>' +
    p('步骤', 4) + p('') + p('分散', 9) + '<w:p><w:commentRangeStart w:id="3"/>' + run('注意原文') +
    '<w:commentRangeEnd w:id="3"/><w:r><w:commentReference w:id="3"/></w:r></w:p>',
    { 'word/styles.xml':'<w:styles xmlns:w="' + W + '"><w:style w:styleId="Macro"/></w:styles>' },
    rel('styles','styles.xml') + rel('hyperlink','https://example.org/a?x=1&amp;y=2','TargetMode="External"'));
  const result = await good(doc);
  const { nodes } = result.strategy;
  assert.equal(result.strategy.schema_version, '1.3.1');
  assert.deepEqual(Object.keys(result.strategy), ['schema_version','tokens','assets','nodes']);
  assert.deepEqual(nodes.demo, {
    name:submission.name, title:'测试攻略',
    introduction:'<p>A &amp; &lt;B&gt;</p><h1>攻略须知</h1><p><a href="https://example.org/a?x=1&amp;y=2">P2</a></p>',
    preparation:'<h1>战前准备</h1>',
    home:{ macros:[{ lines:[' /p  \t', '', '末尾 '] }] },
  });
  assert.deepEqual(nodes['demo-p1-m01-pr01'], {
    content:'<aside class="guide-note"><table><tbody><tr><td><p>·防护职能注意·</p><p>不能分摊</p></td></tr></tbody></table></aside>',
  });
  assert.deepEqual(nodes['demo-p1-m01-s01'], { title:'解法1<s>旧</s>',
    content:'<h4>步骤</h4><p></p><h6 data-heading-level="9">分散</h6><p>注意原文</p>' });
  assert.deepEqual(result.issues.map(i => i.code).sort(), ['I_HEADING_LEVEL','I_STRIKE']);
  assert.deepEqual(result.manifest.sources.map(s => s.source), Array.from({ length:14 }, (_, i) =>
    'word/document.xml/body/' + (i === 8 ? 'tbl' : 'p') + '[' + (i + 1) + ']'));
  assert.deepEqual(await good(doc), result);
  assert.notEqual((await good(doc, { profile:{ ...profile, headings:{ extra:1 } } })).manifest.fingerprint, result.manifest.fingerprint);
});

test('提示在所属原理或解法内高亮，不跨解法、不套用到后续步骤或嵌套提示表', async () => {
  const doc = makeDocx(title + phase + p('火环', 2) + p('原理', 3) +
    p('注意第一轮的范围。') + p('注意事项', 4) + p('不要重叠。') + p('第二轮例外。') +
    p('解法', 3) + p('各组分工一致。') + p('甲', 4) + p('·防护职能注意·', 4) +
    p('向北引导。') + p('第二步', 5) + p('归位。') + p('乙', 4) +
    p('【治疗职能注意】：') + p('提前抬血。') + table(p('进攻职能注意') + p('靠近中线。')) + p('分散。'));
  const { strategy: { nodes }, manifest } = await good(doc);
  assert.deepEqual(Object.keys(nodes), ['demo', 'demo-p1', 'demo-p1-m01', 'demo-p1-m01-pr01',
    'demo-p1-m01-pr02', 'demo-p1-m01-s01', 'demo-p1-m01-s02']);
  assert.deepEqual(nodes['demo-p1-m01-pr01'], { title: '原理',
    content: '<p>注意第一轮的范围。</p><aside class="guide-note"><h4>注意事项</h4><p>不要重叠。</p><p>第二轮例外。</p></aside>' });
  assert.deepEqual(nodes['demo-p1-m01-pr02'], { title: '解法', content: '<p>各组分工一致。</p>' });
  assert.deepEqual(nodes['demo-p1-m01-s01'], { title: '甲',
    content: '<aside class="guide-note"><h4>·防护职能注意·</h4><p>向北引导。</p></aside><h5>第二步</h5><p>归位。</p>' });
  assert.deepEqual(nodes['demo-p1-m01-s02'], { title: '乙',
    content: '<aside class="guide-note"><p>【治疗职能注意】：</p><p>提前抬血。</p></aside>' +
      '<aside class="guide-note"><table><tbody><tr><td><p>进攻职能注意</p><p>靠近中线。</p></td></tr></tbody></table></aside><p>分散。</p>' });
  assert.equal(manifest.sources.length, 20);
});

test('解法总标题前后空段原序保留，带编号和附加文字的职能提示不切分解法', async () => {
  const doc = makeDocx(title + phase + p('火环', 2) + p('') + p('解法', 3) + p(' ') +
    p('甲', 4) + p('一、治疗职能注意', 4) + p('抬血。') + p('防护职能注意：开减伤', 4) + p('归位。'));
  const { strategy: { nodes } } = await good(doc);
  assert.deepEqual(nodes['demo-p1-m01-pr01'], { content: '<p></p><h3>解法</h3><p> </p>' });
  assert.deepEqual(nodes['demo-p1-m01-s01'], { title: '甲',
    content: '<aside class="guide-note"><h4>一、治疗职能注意</h4><p>抬血。</p></aside><h4>防护职能注意：开减伤</h4><p>归位。</p>' });
  assert.equal(nodes['demo-p1-m01-s02'], undefined);
});

test('单份图片同时用于封面和段中两处，字节去重与出现位置分开核验', async t => {
  const doc = makeDocx(title + phase + '<w:p>' + run('前') + drawing + run('中') + drawing + run('后') + '</w:p>',
    { 'word/media/p.png':png }, rel('image','media/p.png'));
  const result = await good(doc, { submission:{ ...submission, banner:'cover' }, attachments:new Map([['cover',png]]) });
  const asset = result.resources[0]!;
  assert.equal(result.resources.length, 1);
  assert.equal(asset.sources.length, 3);
  const reuse = result.manifest.issues.filter(issue => issue.code === 'I_REUSE');
  assert.equal(reuse.length, 1);
  assert.equal(reuse[0]?.assetId, asset.id);
  assert.deepEqual(reuse[0]?.source, asset.sources);
  assert.match(reuse[0]!.message, /首次 封面.*复用 第1图.*复用 第2图/s);
  assert.deepEqual(asset.bytes, png);
  assert.deepEqual(result.strategy.nodes.demo, { name:'测试副本', title:'测试攻略', banner:asset.id });
  assert.deepEqual(result.strategy.nodes['demo-p1-m01'], { title:'阶段通用' });
  assert.deepEqual(result.manifest.derived, [
    { source: 'word/document.xml/body/p[2]', pointer: '/nodes/demo-p1-m01/title' },
  ]);
  assert.deepEqual(result.issues.find(i => i.code === 'I_IMPLICIT_MECHANIC')?.source, ['word/document.xml/body/p[3]']);
  const img = '<img data-asset="' + asset.id + '" alt="位置&amp;图" class="guide-image-9525-9525">';
  assert.deepEqual(result.strategy.nodes['demo-p1-m01-pr01'], { content:'<p>前' + img + '中' + img + '后</p>' });
  const dir = mkdtempSync(join(tmpdir(), 'mmw-images-'));
  t.after(() => rmSync(dir, { recursive:true, force:true }));
  const out = join(dir, 'candidate');
  const attempts = await Promise.allSettled([deliver(out, result), deliver(out, result)]);
  assert.deepEqual(attempts.map(a => a.status).sort(), ['fulfilled','rejected']);
  assert.deepEqual(readFileSync(join(out, asset.path)), png);
  assert.equal(readFileSync(join(out, 'conversion.json'), 'utf8'), json(result.manifest));
  assert.throws(() => verifyFragment('<p>前中' + img + img + '后</p>', [
    { text:'前中后', images:[{ offset:1,id:asset.id },{ offset:2,id:asset.id }], links:[], boundaries:['p:0','img:1','img:2','/p:3'], merged:[], lists:[] },
  ], '示例', false), /不一致/);
});

test('按已确认的标题续接同一阶段并将流程图归到解法所属机制的原理', async () => {
  const headingRules = [
    { phase:'3', title:'P3 补充（原文）', role:'continue-phase' },
    { phase:'4', title:'P4 流程处理图', role:'shared-summary' },
    { phase:'5', title:'P5 总结', role:'shared-summary' },
  ];
  const document = makeDocx(title + p('P3',1) + p('甲',2) + p('原文') + p('P3 补充(原文)',1) + p('新文') +
    p('P4',1) + p('解法1',3) + p('具体步骤') + p('P4流程处理图',3) + table('<w:p>' + drawing + '</w:p>') +
    p('P5',1) + p('乙',2) + p('解法1',3) + p('乙步骤') + p('P5 总结',3) + p('共同内容'),
    { 'word/media/p.png':png }, rel('image','media/p.png'));
  const result = await good(document, { profile:{ ...profile, headingRules } });
  const { nodes } = result.strategy;
  assert.deepEqual(nodes['demo-p3'], { title:'P3' });
  assert.deepEqual(nodes['demo-p3-m01-pr01'], { content:'<p>原文</p>' });
  assert.deepEqual(nodes['demo-p3-m02'], { title:'P3 补充(原文)' });
  assert.deepEqual(nodes['demo-p3-m02-pr01'], { content:'<p>新文</p>' });
  assert.deepEqual(nodes['demo-p4-m01-s01'], { title:'解法1',content:'<p>具体步骤</p>' });
  assert.equal(nodes['demo-p4-m01-pr01']?.title, 'P4流程处理图');
  assert.match(json(nodes['demo-p4-m01-pr01']), /data-asset/);
  assert.deepEqual(nodes['demo-p5-m01-pr01'], { title:'P5 总结', content:'<p>共同内容</p>' });
  const stale = await convertWord({ document, submission, profile:{ ...profile, headingRules:[
    ...headingRules, { phase:'6', title:'已删除标题', role:'shared-summary' },
  ] } });
  assert.equal(stale.status, 'failed');
  assert.ok(stale.issues.some(i => i.code === 'E_HEADING_RULE'));
});

test('终端按首次出现顺序列出每组重复图，跨文件名复用不丢失图注和位置', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'mmw-duplicates-'));
  t.after(() => rmSync(dir, { recursive:true, force:true }));
  const picture = (id: string) => '<w:p>' + drawing.replace('r:embed="image"', 'r:embed="' + id + '"') + '</w:p>';
  const other = Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==','base64');
  const ids = ['a.png','b.gif','c.png'];
  const parts = { 'word/media/a.png':png, 'word/media/b.gif':other, 'word/media/c.png':png };
  const content = title + phase + p('解法1',3) + table(picture('a') + p('图注甲')) + picture('b') +
    p('解法2',3) + table(picture('c') + p('图注乙')) + picture('b');
  const relations = ids.map(name => rel('image','media/' + name).replace('Id="image"', 'Id="' + name[0] + '"')).join('');
  const document = makeDocx(content, parts, relations);
  const result = await good(document);
  assert.equal(result.resources.length, 2);
  assert.match(json(result.strategy.nodes['demo-p1-m01-s01']), /图注甲/);
  assert.match(json(result.strategy.nodes['demo-p1-m01-s02']), /图注乙/);
  const issues = result.issues.filter(i => i.code === 'I_REUSE');
  assert.deepEqual(issues.map(i => i.source.length), [2,2]);
  assert.match(issues[0]!.message, /第1图.*a\.png.*解法1.*第1张表第1行第1格.*第3图.*c\.png.*解法2.*第2张表/s);
  assert.match(issues[1]!.message, /第2图.*第4图/s);
  writeFileSync(join(dir,'doc.docx'), document);
  writeFileSync(join(dir,'meta.json'), json(submission));
  writeFileSync(join(dir,'profile.json'), json(profile));
  const cli = spawnSync(process.execPath, ['--import','tsx','src/word-to-json/cli.ts',
    '--input',join(dir,'doc.docx'),'--metadata',join(dir,'meta.json'),'--config',join(dir,'profile.json'),
    '--out',join(dir,'out')], { encoding:'utf8' });
  assert.equal(cli.status,0,cli.stderr);
  assert.equal(cli.stderr.match(/I_REUSE/g)?.length, 2);
  for (const issue of issues) assert.ok(cli.stderr.includes(issue.message));
  const failed = await convertWord({ document:makeDocx(content + phase, parts, relations), submission, profile });
  assert.equal(failed.status,'failed');
  assert.deepEqual(failed.issues.filter(i => i.code === 'I_REUSE'),issues);
});

test('字符总量相同也不能调换段落边界、单元格归属或遗漏空段', async () => {
  const doc = await readDocx(makeDocx('<w:tbl><w:tr>' + cell(p('甲') + p('')) + cell(p('乙')) + '</w:tr></w:tbl>'));
  const source = doc.main;
  const record = inventoryOf(child(child(doc.xml(source), 'body'), 'tbl')!, source);
  const html = (a: string, b: string) => '<table><tbody><tr><td>' + a + '</td><td>' + b + '</td></tr></tbody></table>';
  verifyFragment(html('<p>甲</p><p></p>','<p>乙</p>'), [record], source, false);
  for (const wrong of [
    html('<p>甲</p>', '<p></p><p>乙</p>'),
    html('<p>甲乙</p><p></p>', '<p></p>'),
    html('<p>甲</p>', '<p>乙</p>'),
    html('<p></p><p>甲</p>', '<p>乙</p>'),
  ]) assert.throws(() => verifyFragment(wrong, [record], source, false), { code:'E_CONTENT_LOSS' });
});

test('兼容分支只读一次，正文不带入批注，页眉有实质内容时阻塞', async () => {
  const body = title + phase + '<w:p><mc:AlternateContent><mc:Choice Requires="w">' + run('正文') +
    '</mc:Choice><mc:Fallback>' + run('备用') + '</mc:Fallback></mc:AlternateContent></w:p>';
  const result = await good(makeDocx(body, {
    'word/comments.xml':'<w:comments xmlns:w="' + W + '"><w:comment>' + p('讨论') + '</w:comment></w:comments>',
  }, rel('comments','comments.xml')));
  assert.deepEqual(result.strategy.nodes['demo-p1-m01-pr01'], { content:'<p>正文</p>' });
  assert.equal(result.issues[0]?.code, 'I_ALTERNATE');
  const document = makeDocx(body, { 'word/h.xml':'<w:hdr xmlns:w="' + W + '">' + p('需确认的页眉') + '</w:hdr>' }, rel('header','h.xml'));
  const rejected = await convertWord({ document, submission, profile });
  assert.equal(rejected.status, 'failed');
  assert.ok(rejected.issues.some(i => i.code === 'E_RELATED_CONTENT'));
});

test('按样式继承识别标题和主题颜色，同色不同来源保留令牌', async () => {
  const doc = makeDocx('<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr>' + run('首页') + '</w:p>' +
    '<w:p><w:pPr><w:pStyle w:val="Custom"/></w:pPr>' + run('P1') + '</w:p>' +
    '<w:p>' + ['a','b'].map(style => run('字', '<w:rPr><w:rStyle w:val="' + style + '"/></w:rPr>')).join('') + '</w:p>', {
    'word/styles.xml':'<w:styles xmlns:w="' + W + '"><w:style w:styleId="Title"/>' +
      '<w:style w:styleId="Custom"><w:basedOn w:val="Heading1"/></w:style><w:style w:styleId="Heading1"/>' +
      '<w:style w:styleId="a"><w:rPr><w:b/><w:sz w:val="24"/><w:color w:themeColor="accent1"/></w:rPr></w:style>' +
      '<w:style w:styleId="b"><w:basedOn w:val="a"/></w:style></w:styles>',
    'word/theme.xml':'<a:theme xmlns:a="' + A + '"><a:clrScheme><a:accent1><a:srgbClr val="FF3300"/></a:accent1></a:clrScheme></a:theme>',
  }, rel('styles','styles.xml') + rel('theme','theme.xml'));
  const result = await good(doc, { profile:{} });
  const { colors, font_sizes } = result.strategy.tokens;
  assert.deepEqual(Object.values(colors), [{ value:'#FF3300' }, { value:'#FF3300' }]);
  assert.deepEqual(Object.values(font_sizes), [{ value:16, unit:'px' }, { value:16, unit:'px' }]);
  const html = json(result.strategy.nodes);
  for (const id of Object.keys(colors)) assert.ok(html.includes('guide-color-' + id));
  for (const id of Object.keys(font_sizes)) assert.ok(html.includes('guide-font-size-' + id));
  assert.match(html, /<strong>/);
});

test('表格合并保留首格、续格来源及内部标题', async () => {
  const doc = makeDocx(title + phase + '<w:tbl><w:tr>' +
    cell(p('解法1', 3), '<w:vMerge w:val="restart"/>') + cell(p('甲'), '<w:gridSpan w:val="2"/>') + '</w:tr><w:tr>' +
    cell('<w:p/>', '<w:vMerge/>') + cell(p('乙')) + cell(p('丙')) + '</w:tr></w:tbl>');
  const result = await good(doc);
  assert.deepEqual(result.strategy.nodes['demo-p1-m01-pr01'], {
    content:'<table><tbody><tr><td rowspan="2"><h3>解法1</h3></td><td colspan="2"><p>甲</p></td></tr>' +
      '<tr><td><p>乙</p></td><td><p>丙</p></td></tr></tbody></table>',
  });
  assert.equal(result.manifest.sources.at(-1)?.merged?.length, 1);
});

test('段落对齐与表格垂直对齐只输出样式类，不生成 CSS', async () => {
  const paragraphs = ['left', 'center', 'right', 'both'];
  const cells = ['top', 'center', 'bottom'];
  const document = makeDocx(title + phase + paragraphs.map(align =>
    `<w:p><w:pPr><w:jc w:val="${align}"/></w:pPr>` + run('段落') + '</w:p>').join('') +
    '<w:tbl><w:tr>' + cells.map(align => cell(p('内容'),
      `<w:vAlign w:val="${align}"/><w:shd w:val="clear" w:fill="FFDDEE"/>`)).join('') + '</w:tr></w:tbl>');
  const result = await good(document);
  const html = json(result.strategy.nodes);
  for (const align of paragraphs) assert.ok(html.includes('guide-' + align));
  for (const align of cells) assert.ok(html.includes('guide-cell-' + align));
  const [id] = Object.keys(result.strategy.tokens.colors);
  assert.ok(id && html.includes('guide-background-' + id));
  assert.equal(result.strategy.tokens.colors[id]?.value, '#FFDDEE');
  assert.equal('css' in result, false);
  assert.equal(result.manifest.versions.styleRevision, styleRevision);
  assert.equal(result.manifest.versions.styles, digest(json(guideStyles)));
  assert.equal(Object.keys(result.manifest.files).some(name => name.endsWith('.css')), false);
});

test('跨页书签必须有目标路由，同页仍使用局部锚点', async () => {
  const link = '<w:p><w:hyperlink w:anchor="终点">' + run('跳转') + '</w:hyperlink></w:p>';
  const doc = makeDocx(title + link + phase + '<w:p><w:bookmarkStart w:name="终点"/>' + run('目标') + '</w:p>' + link);
  const failure = await convertWord({ document:doc, submission, profile });
  assert.equal(failure.issues[0]?.code, 'E_ROUTE');
  const result = await good(doc, { profile:{ ...profile, routes:{ 'demo-p1':'/guide/one' } } });
  const anchor = '#bookmark-' + digest('终点');
  assert.deepEqual(result.strategy.nodes.demo, { title:'测试攻略', name:'测试副本', introduction:'<p><a href="/guide/one' + anchor + '">跳转</a></p>' });
  assert.match(json(result.strategy.nodes['demo-p1-m01-pr01']), /#bookmark-/);
});

test('错误只返回诊断，未处理修订、隐藏、嵌入、缺图与无效元信息均阻塞', async () => {
  for (const [body, code] of [
    ['<w:p><w:ins>' + run('新') + '</w:ins></w:p>', 'E_REVISION'],
    ['<w:p>' + run('密', '<w:rPr><w:vanish/></w:rPr>') + '</w:p>', 'E_HIDDEN'],
    ['<w:p><w:r><w:object/></w:r></w:p>', 'E_EMBEDDED'],
    ['<w:p>' + drawing + '</w:p>', 'E_ASSET_MISSING'],
    [phase, 'E_PHASE_DUPLICATE'],
    [p('解法1',3) + p('甲') + p('流程图',3), 'E_CONTENT_UNASSIGNED'],
  ] as const) {
    const result = await convertWord({ submission, profile, document:makeDocx(title + phase + p('正常') + body) });
    assert.deepEqual(Object.keys(result), ['status','issues']);
    assert.ok(result.issues.some(i => i.code === code && i.source.length), json(result.issues));
  }
  const doc = makeDocx(title + phase + p('正文'));
  assert.equal((await convertWord({ submission, document:doc })).issues[0]?.code, 'E_DOCUMENT_TITLE');
  assert.equal((await convertWord({ submission:{ ...submission, order:1 }, document:doc })).issues[0]?.code, 'E_SUBMISSION');
});

test('CLI 交付完整包，既有目录、产物篡改与输入异常不覆盖，外观差异返回 2', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'mmw-docx-'));
  t.after(() => rmSync(dir, { recursive:true, force:true }));
  const doc = join(dir, 'guide.docx');
  const out = join(dir, 'out');
  const metadata = join(dir, 'metadata.json');
  const config = join(dir, 'config.json');
  writeFileSync(metadata, json(submission));
  writeFileSync(config, json(profile));
  const call = (target: string) => spawnSync(process.execPath, ['--import','tsx','src/word-to-json/cli.ts',
    '--input',doc,'--metadata',metadata,'--config',config,'--out',target], { encoding:'utf8' });
  const bytes = makeDocx(title + phase + p('正文'));
  writeFileSync(doc, bytes);
  const first = call(out);
  assert.equal(first.status, 0, first.stderr);
  assert.deepEqual(readdirSync(out).sort(), ['assets','conversion.json','strategy.json']);
  const manifest = readFileSync(join(out,'conversion.json'),'utf8');
  assert.equal(manifest, json((await good(bytes)).manifest));
  assert.ok(!manifest.includes(dir));
  const exists = call(out);
  assert.equal(exists.status, 1);
  assert.match(exists.stderr, /E_OUTPUT_EXISTS/);
  assert.equal(readFileSync(join(out,'conversion.json'),'utf8'), manifest);
  const bad = await good(bytes);
  bad.manifest.files['strategy.json'] = '0'.repeat(64);
  await assert.rejects(deliver(out + '-bad', bad), /摘要不符/);
  assert.equal(existsSync(out + '-bad'), false);
  writeFileSync(doc, makeDocx(title + phase + '<w:p><w:r><w:t>甲</w:t><w:br w:type="page"/><w:t>乙</w:t></w:r></w:p>'));
  assert.equal(call(out + '-layout').status, 2);
  writeFileSync(doc, 'bad!');
  assert.equal(call(out + '-fail').status, 1);
  assert.equal(existsSync(out + '-fail'), false);
});

test('首页附件按 ID 导入，图像去重、标点原样保留，缺失时阻止交付', async () => {
  const doc = makeDocx(title + phase + p('火环', 2) + p('集合'));
  const home = {
    waymarks:{ download:'marks', preview:'<figure><img data-asset="map" alt="预览"></figure>', instructions:'<ol><li>核对 {waymark:A}</li></ol>' },
    credits:[{name:'制图', avatar:'map'}], macros:[{lines:['/p {D3}', '', '/e    T']}],
  };
  const meta = { ...submission, home };
  const result = await good(doc, {submission:meta, attachments:new Map([['map',png],['marks',Buffer.from('123')]])});
  assert.equal(result.resources.length, 2);
  const node = result.strategy.nodes.demo!;
  assert.ok('home' in node && node.home);
  assert.deepEqual(node.home.macros, home.macros);
  assert.ok(node.home.waymarks!.preview.includes(node.home.credits![0]!.avatar!));
  assert.equal(Buffer.from(result.resources.find(r => r.id === node.home!.waymarks!.download)!.bytes).toString(), '123');
  const missing = await convertWord({document:doc, submission:meta, profile});
  assert.equal(missing.status, 'failed');
  assert.equal(missing.issues[0]?.code, 'E_HOME_ATTACHMENT');
});
