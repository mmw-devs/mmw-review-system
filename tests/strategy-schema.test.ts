import assert from 'node:assert/strict';
import test from 'node:test';
import { htmlText, strategySchema, submissionSchema } from '../src/content/strategy-schema';
import { compareStructuralIds, formatIndex, parseStructuralId } from '../src/content/strategy-structure';
import { validateHtml } from '../src/word-to-json/validate';

const book = {
  schema_version: '1.1.0',
  tokens: {
    colors: { fire: { value: '#ff0000' } },
    font_sizes: { large: { value: 18.5, unit: 'px' } },
  },
  assets: { example: { path: 'assets/img/example.png' } },
};
const base = {
  demo: { name: '副本', title: '攻略', introduction: '<p>须知</p><p></p>' },
  'demo-p1': { title: 'P1' },
};
const nodes = {
  ...base,
  'demo-p1-m01': { title: '<strong>火环</strong>' },
  'demo-p1-m01-pr01': { content: '<aside class="guide-note">通用提示</aside>' },
  'demo-p1-m01-s01': { content: '<p><img data-asset="example" alt="图"></p>' },
};
const acceptsNodes = (value: unknown) => strategySchema.safeParse({ ...book, nodes: value }).success;

test('结构 ID 严格区分编号位数、业务层级与副本短 ID', () => {
  const parsed = parseStructuralId('m_1-p1.10-m02-s100');
  assert.equal(parsed?.solution, '100');
  assert.equal(parseStructuralId('m_1-p1.10-m02-pr01')?.principle, '01');
  assert.equal(parsed?.kind, 'solution');
  assert.equal(parsed?.phaseId, 'm_1-p1.10');
  assert.equal(parsed?.parentId, 'm_1-p1.10-m02');
  assert.equal(parseStructuralId('m_1-p1.10')?.parentId, 'm_1');
  assert.equal(parseStructuralId('m_1')?.parentId, undefined);
  assert.deepEqual([1, 9, 10, 100].map(formatIndex), ['01', '09', '10', '100']);
  for (const n of [0, -1, 1.2, NaN, Number.MAX_SAFE_INTEGER + 1]) assert.throws(() => formatIndex(n));
  for (const id of [
    '', 'demo__1', 'Demo', 'demo-p0', 'demo-p01', 'demo-p1.0', 'demo-p1.01',
    'demo-p1-m1', 'demo-p1-m001', 'demo-p1-m01-pr00', 'demo-p1-s01', 'demo-p1-m01-s01\n',
    'demo-p1-pr01', 'demo-p1-m01-s00', 'demo-p1-m01-pr1', 'demo-p1-m01-s001',
    'demo-p1-desc01', 'demo-p1-g01', 'demo-p1-m01-desc01', 'demo-p1-m01-content01', 'demo-p1-m01-g01',
    'demo-p1-m01-s01-pr01', 'demo-p1-m01-pr01-s01',
    'demo-p1-m01-note01', 'demo-p1-desc01-g01', 'demo-p1-g01-s01-content01',
  ]) assert.equal(parseStructuralId(id), undefined, id);
});

test('阶段及子编号分别比较，长编号不丢精度，原理先于解法', () => {
  const expected = [
    'demo', 'demo-p1', 'demo-p1-m01', 'demo-p1-m01-pr02', 'demo-p1-m01-pr100',
    'demo-p1-m01-s01', 'demo-p1-m01-s02', 'demo-p1-m01-s10',
    'demo-p1.2', 'demo-p1.10', 'demo-p2', 'demo-p9007199254740992', 'demo-p9007199254740993',
  ];
  assert.deepEqual([...expected].reverse().sort(compareStructuralIds), expected);
});

test('投稿只接收元信息，拒绝越界附件名、带凭据的 URL 与正文副本', () => {
  const submission = { name: '副本', duty: 'demo', type: 'ultimate', banner: '封面.png', docLink: 'https://example.org/' };
  assert.deepEqual(submissionSchema.parse(submission), submission);
  for (const invalid of [
    { title: '标题' }, { name: '　' }, { duty: 'demo-p1' }, { type: 'other' },
    { banner: '../secret' }, { banner: 'a\\b' }, { docLink: 'https://a:b@example.org' },
    { videoLink: 'javascript:void(0)' }, { videoLink: '/local' }, { videoLink: 'http:example.org' },
  ]) assert.equal(submissionSchema.safeParse({ ...submission, ...invalid }).success, false);
});

test('节点按键选择严格字段，任意顺序通过，孤立节点、空阶段与空解法失败', () => {
  assert.ok(acceptsNodes(Object.fromEntries(Object.entries(nodes).reverse())));
  const mechanism = { ...base, 'demo-p1-m01': { title: '机制' } };
  assert.ok(acceptsNodes({ ...mechanism, 'demo-p1-m01-pr01': { content: '仅原理' } }));
  assert.ok(acceptsNodes({ ...mechanism, 'demo-p1-m01-s01': { content: '仅解法' } }));
  for (const value of [
    {}, { demo: base.demo }, base, { ...base, 'demo-p1-m01': { title: '机制' } },
    { ...nodes, other: base.demo }, { ...nodes, 'demo-p2': { title: 'P2' } },
    { ...nodes, 'demo-p1': { title: 'P1', content: '阶段' } },
    { ...nodes, 'demo-p1-content01': { content: '阶段直属' } },
    { ...nodes, 'demo-p1-pr01': { content: '阶段直属' } }, { ...nodes, 'demo-p1-s01': { content: '阶段直属' } },
    { ...nodes, 'demo-p1-m02': { title: '同阶段的空机制' } },
    { ...nodes, 'demo-p1-m01-pr01': { title: '缺正文' } }, { ...nodes, 'demo-p1-m01-s01': { title: '缺正文' } },
    { ...nodes, 'demo-p1-m01-g01-s01': { content: '旧结构' } },
    { ...nodes, 'demo-p1-m01-s01-s01': { content: '解法嵌套' } },
    { ...nodes, 'demo-p1-m01-pr01': { order: 1, content: '说明' } },
    { ...nodes, 'demo-p1-m02-s01': { content: '孤立方案' } },
    { ...nodes, ['__proto__']: {} },
  ]) assert.equal(acceptsNodes(value), false);
});

test('标题须含文字，空段与显式换行可保留但不能单独充当正文', () => {
  assert.equal(htmlText('A&amp;<strong>B</strong><br>&lt;'), 'A&B\n<');
  assert.equal(acceptsNodes({ ...nodes, 'demo-p1': { title: '<img data-asset="example">' } }), false);
  for (const content of [
    '', '<p></p>', '<br><hr>', '&nbsp;&#x200b;', '<!--内容-->', '<img alt="图">',
  ]) {
    assert.equal(acceptsNodes({ ...nodes, 'demo-p1-m01-s01': { content } }), false);
    assert.equal(acceptsNodes({ ...nodes, 'demo-p1-m01-pr01': { content } }), false);
  }
});

test('推荐标记按完整方案标题纯文本判断，仅同一上级下多项推荐冲突', () => {
  const first = { title: '甲（<strong>推</strong>荐）', content: '正文' };
  const second = { title: '乙&#40;推荐&#41;', content: '正文' };
  const marked = { ...nodes, 'demo-p1-m01-s01': first };
  assert.ok(acceptsNodes({ ...marked, 'demo-p1-m02': { title: '机制二' }, 'demo-p1-m02-s01': second }));
  assert.ok(acceptsNodes({ ...marked, 'demo-p1-m01-s02': { title: '乙', content: '（推荐）' } }));
  const result = strategySchema.safeParse({ ...book, nodes: { ...marked, 'demo-p1-m01-s02': second } });
  assert.ok(!result.success);
  assert.deepEqual(result.error.issues[0]?.path, ['nodes', 'demo-p1-m01-s02', 'title']);
});

test('契约拒绝额外字段、失效令牌、重复资源路径与非法 ID', () => {
  for (const invalid of [
    { schema_version: '1.0.0' }, { schema_version: '2' }, { order: [] },
    { tokens: { ...book.tokens, colors: { fire: { value: '#fff' } } } },
    { tokens: { ...book.tokens, font_sizes: { size: { value: Infinity, unit: 'px' } } } },
    { tokens: { ...book.tokens, font_sizes: { size: { value: 0, unit: 'px' } } } },
    { assets: { ...book.assets, copy: book.assets.example } },
    { assets: { example: { path: 'assets/../x.png' } } },
    { assets: { 'bad--id': book.assets.example } },
    { assets: { ['__proto__']: book.assets.example } },
  ]) assert.equal(strategySchema.safeParse({ ...book, nodes, ...invalid }).success, false);
});

function validate(content: string, title = 'P1') {
  const input = {
    ...nodes,
    'demo-p1': { title },
    'demo-p1-m01-pr01': { content },
    'demo-p1-m01-s01': { content: '<figure><img data-asset="example" alt="图" /><figcaption>图注</figcaption></figure>' },
  };
  validateHtml(strategySchema.parse({ ...book, nodes: input }));
}

test('HTML 解析支持实体、嵌套列表、合并表格、宏、深层标题与图注', () => {
  validate([
    '<h6 data-heading-level="8">步骤</h6>',
    '<p class="guide-space-before">下一组说明</p>',
    '<aside class="guide-note"><p class="guide-color-fire guide-font-size-large">A &amp; B<br>注意</p></aside>',
    '<ol start="2"><li>一<ul><li>二</li></ul></li></ol>',
    '<table><tbody><tr><th colspan="2">表头</th></tr><tr><td>A</td><td>B</td></tr></tbody></table>',
    '<pre><code>  /p A\n    B</code></pre>',
    '<a href="https://example.org/?a=1&amp;b=2">外链</a><a href="/page#id">站内路径</a>',
  ].join(''));
});

test('HTML 解析拒绝浏览器自动修复、越界属性、未知样式和不安全链接', () => {
  assert.throws(() => validate('正文', '<p>P1</p>'), { code: 'E_HTML_POLICY' });
  for (const [html, code] of [
    ['<p>正文<p>未关闭</p>', 'E_HTML_STRUCTURE'],
    ['<p><em>正文</p></em>', 'E_HTML_STRUCTURE'],
    ['<ul><p>正文</p></ul>', 'E_HTML_POLICY'],
    ['正文<script>alert(1)</script>', 'E_HTML_POLICY'],
    ['<img data-asset="example" alt="" onerror="x">', 'E_HTML_POLICY'],
    ['<img data-asset="example" alt="" src="https://example.org">', 'E_HTML_POLICY'],
    ['<h6 data-heading-level="10">标题</h6>', 'E_HTML_POLICY'],
    ['<aside>缺少提示样式</aside>', 'E_HTML_POLICY'],
    ['<p class="guide-note">提示样式误用</p>', 'E_HTML_POLICY'],
    ['<span class="guide-space-before">行内误用</span>', 'E_HTML_POLICY'],
    ['<aside class="guide-note"><ul><li><aside class="guide-note">嵌套</aside></li></ul></aside>', 'E_HTML_POLICY'],
    ['<p style="display:none">正文</p>', 'E_HTML_POLICY'],
    ['<p class="missing">正文</p>', 'E_STYLE_UNKNOWN'],
    ['<p class="guide-color-missing">正文</p>', 'E_TOKEN_MISSING'],
    ['<a href="jav&#x61;script:alert(1)">链接</a>', 'E_LINK_INVALID'],
    ['<a href="https://name:password@example.org">链接</a>', 'E_LINK_INVALID'],
    ['<a href="//example.org">链接</a>', 'E_LINK_INVALID'],
    ['<a href="/&#92;example.org">链接</a>', 'E_LINK_INVALID'],
  ] as const) assert.throws(() => validate(html), { code, source: '/nodes/demo-p1-m01-pr01/content' }, html);
});

test('同页可向后引用，首页与阶段锚点独立，拒绝同页冲突和跨页伪锚点', () => {
  validate('<a href="#target">目标</a><p id="target">文本</p><a href="#demo-p1-m01-s01">解法</a>');
  assert.throws(() => validate('<a href="#demo">首页</a>'), { code: 'E_ANCHOR_MISSING' });
  assert.throws(() => validate('<p id="demo-p1">阶段</p>'), { code: 'E_ANCHOR_DUPLICATE' });
  assert.throws(() => validate('<p id="a">正文</p>', '<span id="a">阶段</span>'), { code: 'E_ANCHOR_DUPLICATE' });
  const withIntro = {
    ...nodes, demo: { ...base.demo, introduction: '<span id="same">引言</span>' },
    'demo-p1': { title: '<span id="same">阶段</span>' },
  };
  const strategy = strategySchema.parse({ ...book, nodes: withIntro });
  validateHtml(strategy);
  strategy.nodes.demo = { ...withIntro.demo, preparation: '<p id="same">准备</p>' };
  assert.throws(() => validateHtml(strategy), { code: 'E_ANCHOR_DUPLICATE' });
});

test('封面与正文图片共用资源表，缺失或未引用的资源均报错', () => {
  const input = {
    ...base,
    demo: { ...base.demo, banner: 'example' },
    'demo-p1-m01': { title: '机制' },
    'demo-p1-m01-pr01': { content: '无图正文' },
  };
  const strategy = strategySchema.parse({ ...book, nodes: input });
  validateHtml(strategy);
  strategy.nodes.demo = { ...base.demo, banner: 'absent' };
  assert.throws(() => validateHtml(strategy), { code: 'E_ASSET_MISSING' });
  strategy.nodes.demo = base.demo;
  assert.throws(() => validateHtml(strategy), { code: 'E_ASSET_UNUSED' });
  assert.throws(() => validate('<img data-asset="absent" alt="图">'), { code: 'E_ASSET_MISSING' });
});

test('动态站位图支持独立 .scene.json 资源与 figure[data-diagram] 占位', () => {
  const sceneBook = {
    ...book,
    schema_version: '1.3.1',
    assets: {
      ...book.assets,
      'disco-infernal-p2-scene': { path: 'assets/disco-infernal-p2.scene.json' },
    },
  };
  const valid = strategySchema.parse({
    ...sceneBook,
    nodes: {
      ...nodes,
      'demo-p1-m01-s01': {
        content: '<figure class="guide-figure" data-diagram="disco-infernal-p2-scene"></figure>',
      },
      'demo-p1-m01-pr01': {
        content: '<figure><img data-asset="example" alt="图"></figure>',
      },
    },
  });
  validateHtml(valid);

  // 带图注的占位图同样合法。
  const withCaption = strategySchema.parse({
    ...sceneBook,
    nodes: {
      ...nodes,
      'demo-p1-m01-s01': {
        content: '<figure data-diagram="disco-infernal-p2-scene"><figcaption>顺时针移动</figcaption></figure>',
      },
      'demo-p1-m01-pr01': {
        content: '<figure><img data-asset="example" alt="图"></figure>',
      },
    },
  });
  validateHtml(withCaption);

  // 未被任何 figure[data-diagram] 或 img 引用的 .scene.json 应报 E_ASSET_UNUSED。
  const unusedScene = strategySchema.parse({ ...sceneBook, nodes });
  assert.throws(() => validateHtml(unusedScene), { code: 'E_ASSET_UNUSED', source: '/assets/disco-infernal-p2-scene' });

  // data-diagram 指向未登记或空资源 ID 应报 E_ASSET_MISSING。
  for (const id of ['absent', '']) {
    const missing = strategySchema.parse({
      ...sceneBook,
      nodes: {
        ...nodes,
        'demo-p1-m01-pr01': { content: `<p>说明</p><figure data-diagram="${id}"></figure>` },
      },
    });
    assert.throws(() => validateHtml(missing), { code: 'E_ASSET_MISSING' });
  }

  // data-diagram 指向非 .scene.json 资源应报 E_HTML_POLICY。
  const wrongExt = strategySchema.parse({
    ...sceneBook,
    nodes: {
      ...nodes,
      'demo-p1-m01-pr01': { content: '<figure data-diagram="example"></figure>' },
    },
  });
  assert.throws(() => validateHtml(wrongExt), { code: 'E_HTML_POLICY' });

  // 拒绝非法多段扩展名与越界路径。
  for (const badPath of ['assets/a.b.png', 'assets/foo.scene.png', 'assets/.scene.json', 'assets/../a.scene.json']) {
    assert.equal(strategySchema.safeParse({
      ...book,
      assets: { ...book.assets, bad: { path: badPath } },
      nodes,
    }).success, false, badPath);
  }
});
