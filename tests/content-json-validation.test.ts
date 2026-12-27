import test from 'node:test';
import assert from 'node:assert/strict';
import { validateStrategyJsonText } from '../src/content/strategy-validation';
import { validateContentPr } from '../src/github/content-json-validation';
import type { PullRequestFile } from '../src/github/types';
import example from '../docs/examples/strategy.v1.2.json';
import tableExample from '../docs/examples/strategy.v1.3.json';

const validStrategy = {
  schema_version: '1.1.0',
  tokens: {
    colors: { fire: { value: '#ff0000' } },
    font_sizes: { large: { value: 18.5, unit: 'px' } },
  },
  assets: { example: { path: 'assets/img/example.png' } },
  nodes: {
    demo: { name: '副本', title: '攻略', introduction: '<p>须知</p>' },
    'demo-p1': { title: 'P1' },
    'demo-p1-m01': { title: '机制' },
    'demo-p1-m01-s01': { content: '<p><img data-asset="example" alt="图"></p>' },
  },
};

test('攻略 JSON 校验返回语法、结构和全部 HTML 问题，并给出可读原因', () => {
  const syntax = validateStrategyJsonText('{\n  "a": 1,\n}');
  assert.equal(syntax.issues[0]?.code, 'E_JSON_SYNTAX');
  assert.equal(syntax.issues[0]?.path, '');
  assert.equal(syntax.issues[0]?.line, 3);
  assert.equal(syntax.issues[0]?.column, 1);
  assert.match(syntax.issues[0]?.message ?? '', /第 3 行第 1 列.*属性名必须使用双引号/u);
  assert.equal(syntax.strategy, undefined);

  const badSchema = structuredClone(validStrategy) as any;
  badSchema.tokens.colors.fire.value = '#fff';
  badSchema.tokens.font_sizes.large.value = 0;
  badSchema.assets['bad--id'] = { path: 'assets/../x.png' };
  badSchema.extra = 1;
  const schema = validateStrategyJsonText(JSON.stringify(badSchema));
  assert.ok(schema.issues.every(issue => issue.code === 'E_JSON_SCHEMA'));
  assert.ok(schema.issues.some(issue => issue.path === '/tokens/colors/fire/value' && issue.message.includes('#RRGGBB')));
  assert.ok(schema.issues.some(issue => issue.path === '/tokens/font_sizes/large/value' && issue.message.includes('字号必须为大于 0')));
  assert.ok(schema.issues.some(issue => issue.path === '/assets/bad--id' && issue.message.includes('ID 只能使用')));
  assert.ok(schema.issues.some(issue => issue.path === '' && issue.message.includes('"extra"')));

  const badHtml = structuredClone(validStrategy) as any;
  badHtml.assets.missing = { path: 'assets/img/missing.png' };
  badHtml.nodes['demo-p1-m01-s01'].content =
    '<p class="unknown missing">正文</p><p class="guide-color-absent">x</p><p><img data-asset="absent" alt=""></p>';
  const html = validateStrategyJsonText(JSON.stringify(badHtml));
  const contentPath = '/nodes/demo-p1-m01-s01/content';
  assert.equal(html.issues.filter(issue => issue.code === 'E_STYLE_UNKNOWN' && issue.path === contentPath).length, 2);
  assert.ok(html.issues.some(issue => issue.code === 'E_STYLE_UNKNOWN' && issue.message.includes('`missing`')));
  assert.ok(html.issues.some(issue => issue.code === 'E_TOKEN_MISSING' && issue.path === contentPath && issue.message.includes('absent')));
  assert.ok(html.issues.some(issue => issue.code === 'E_ASSET_MISSING' && issue.path === contentPath));
  assert.ok(html.issues.filter(issue => issue.code === 'E_ASSET_UNUSED').length === 2);
  assert.ok(html.strategy);

  const badBanner = structuredClone(validStrategy) as any;
  badBanner.nodes.demo.banner = 'BadCover';
  const banner = validateStrategyJsonText(JSON.stringify(badBanner));
  assert.ok(banner.issues.some(issue => issue.path.endsWith('/banner') && issue.message.includes('封面须为 `assets` 中登记的资源 ID')));
});

test('样式契约接受固定类、已定义令牌类和图片尺寸类', () => {
  const strategy = structuredClone(validStrategy);
  strategy.nodes['demo-p1-m01-s01'].content =
    '<aside class="guide-note guide-color-fire guide-background-fire guide-border-fire guide-font-size-large"><p>正文</p></aside>' +
    '<p><img class="guide-image-1-1000000000" data-asset="example" alt="图"></p>';
  assert.deepEqual(validateStrategyJsonText(JSON.stringify(strategy)).issues, []);
});

test('默认拒绝站点未定义的类、跨类别令牌和非法图片尺寸', () => {
  const strategy = structuredClone(validStrategy);
  const unknown = ['guide-unknown', 'guide-image-0-1', 'guide-image-1-01', 'guide-image-1000000001-1',
    'guide-image-1-1000000001', 'guide-image-1-2px'];
  const wrongTable = ['guide-color-large', 'guide-background-large', 'guide-border-large', 'guide-font-size-fire'];
  strategy.nodes.demo.introduction = `<p class="${[...unknown, ...wrongTable].join(' ')}">须知</p>`;
  const { issues } = validateStrategyJsonText(JSON.stringify(strategy));
  assert.equal(issues.length, unknown.length + wrongTable.length);
  for (const name of [...unknown, ...wrongTable]) {
    const code = unknown.includes(name) ? 'E_STYLE_UNKNOWN' : 'E_TOKEN_MISSING';
    assert.ok(issues.some(i => i.path === '/nodes/demo/introduction' && i.code === code && i.message.includes(name)), name);
  }
});

const HEAD = 'a'.repeat(40);
const BASE = { owner: 'mmw-devs', repo: 'mmw-review-system' };

function fixture(options: {
  strategy?: unknown;
  files?: (string | PullRequestFile)[];
  extraPaths?: string[];
  headRepo?: string;
  eventHead?: string;
  prRead?: (read: number, pr: any) => any;
  existingComments?: any[];
  truncated?: boolean;
  changedFiles?: number;
} = {}) {
  const strategyText = JSON.stringify(options.strategy ?? validStrategy);
  const blobs = new Map<string, string>([['content/demo/strategy.json', strategyText]]);
  blobs.set('content/demo/assets/img/example.png', 'asset');
  for (const path of options.extraPaths ?? []) blobs.set(path, 'extra');
  const blobReads: string[] = [];
  const pr: any = {
    number: 7,
    state: 'open',
    changed_files: options.changedFiles ?? options.files?.length ?? 1,
    user: { id: 42, login: 'author' },
    head: { ref: 'content/demo', sha: HEAD, repo: { full_name: options.headRepo ?? 'mmw-devs/mmw-review-system' } },
    base: { ref: 'lane/content', sha: 'b'.repeat(40) },
  };
  const changedFiles = (options.files ?? ['content/demo/strategy.json'])
    .map(file => typeof file === 'string' ? { filename: file, status: 'modified' } : file);
  const context: any = {
    repo: BASE,
    payload: {
      pull_request: {
        ...structuredClone(pr),
        head: { ...pr.head, sha: options.eventHead ?? HEAD },
      },
    },
  };
  const comments = options.existingComments ?? [];
  const created: any[] = [];
  const updated: any[] = [];
  const deleted: any[] = [];
  const warnings: string[] = [];
  const infos: string[] = [];
  const summaryTexts: string[] = [];
  let prReads = 0;
  let treeReads = 0;
  const summary = {
    addHeading(text: string) { summaryTexts.push(text); return this; },
    addRaw(text: string) { summaryTexts.push(text); return this; },
    addTable() { return this; },
    async write() { return this; },
  };
  const github: any = {
    rest: {
      pulls: {
        get: async () => {
          const current = structuredClone(pr);
          return { data: options.prRead ? options.prRead(++prReads, current) : current };
        },
        listFiles: () => {},
      },
      git: {
        getTree: async () => {
          treeReads++;
          return {
            data: {
              truncated: options.truncated ?? false,
              tree: [...blobs.keys()].map(path => ({ path, type: 'blob', sha: `sha-${path}` })),
            },
          };
        },
        getBlob: async ({ file_sha }: { file_sha: string }) => {
          const path = file_sha.slice(4);
          blobReads.push(path);
          const text = blobs.get(path);
          if (text === undefined) throw new Error('unexpected blob');
          return { data: { encoding: 'base64', content: Buffer.from(text).toString('base64') } };
        },
      },
      issues: {
        listComments: () => {},
        createComment: async (input: any) => { created.push(input); return { data: {} }; },
        updateComment: async (input: any) => { updated.push(input); return { data: {} }; },
        deleteComment: async (input: any) => { deleted.push(input); return { data: {} }; },
      },
    },
    paginate: async (endpoint: any) => {
      if (endpoint === github.rest.issues.listComments) return comments;
      return changedFiles;
    },
  };
  const core: any = {
    info: (value: string) => infos.push(value),
    warning: (value: string) => warnings.push(value),
    setFailed: () => { throw new Error('entry should not call setFailed'); },
    summary,
  };
  return {
    context, core, github, created, updated, deleted, warnings, infos, summaryTexts, blobReads,
    get treeReads() { return treeReads; },
    run: () => validateContentPr({ github, context, core }),
  };
}

test('1.3 模板、表格样式和行内标记按版本校验，旧版仍按原有规则读取', () => {
  const guide = structuredClone(tableExample);
  const issues = () => validateStrategyJsonText(JSON.stringify(guide)).issues;
  assert.deepEqual(issues(), []);
  const body = guide.nodes['demo-p1-m01-s01'];
  body.content = '<table class="guide-table-grid"><tbody><tr><td rowspan="2">左</td>' +
    '<td class="guide-cell-top">{role:healer|tank}</td></tr><tr><td class="guide-right guide-cell-bottom">右下</td></tr></tbody></table>';
  assert.deepEqual(issues(), []);
  body.content = body.content.replace('healer|tank', 'missing');
  assert.ok(issues().some(i => i.code === 'E_INLINE_SYNTAX'));
  body.content = '<p class="guide-table-grid">正文</p>';
  assert.ok(issues().some(i => i.code === 'E_TABLE_LAYOUT' && i.path.endsWith('/content')));
  for (const version of ['1.1.0', '1.2.0']) {
    guide.schema_version = version;
    const errors = issues();
    assert.ok(errors.some(i => i.code === 'E_HTML_POLICY' && i.message.includes('data-compact-cols')));
    assert.ok(errors.some(i => i.code === 'E_HTML_POLICY' && i.message.includes('guide-table-grid')));
    assert.ok(!errors.some(i => i.code === 'E_TABLE_LAYOUT'));
  }
});

test('内容 PR 对 1.3 合并越界报告正文位置与行列，不改变旧稿检查范围', async () => {
  const guide = structuredClone(validStrategy);
  guide.nodes.demo.introduction = '<table><tbody><tr><td rowspan="2">站位</td></tr></tbody></table>';
  guide.schema_version = '1.2.0';
  assert.deepEqual(validateStrategyJsonText(JSON.stringify(guide)).issues, []);
  guide.schema_version = '1.3.0';
  const fail = fixture({ strategy: guide });
  assert.equal((await fail.run()).state, 'failure');
  const report = JSON.stringify(fail.created);
  assert.match(report, /\/nodes\/demo\/introduction/u);
  assert.match(report, /第 1 张表.*第 1 行第 1 列/u);
});

test('1.2 模板按真实索引校验，旧版正文、标题、属性、宏及代码中的花括号保持字面', () => {
  assert.deepEqual(validateStrategyJsonText(JSON.stringify(example)).issues, []);
  const guide = structuredClone(example);
  guide.nodes.demo.title = '{job:missing}';
  guide.nodes.demo.introduction = '<p><code><strong>{role:missing}</strong></code></p><pre>{</pre>' +
    '<a href="https://example.org/{job:missing}">&lbrace;job:pld&rbrace; {{job:missing}}</a>';
  guide.nodes.demo.preparation = '<p>&#X7B;skill:31399&#125; &amp;#123;job:missing&amp;#125;</p>';
  guide.nodes['demo-p1-m01-pr01'].content = '<img data-asset="example" alt="{unknown}">';
  assert.deepEqual(validateStrategyJsonText(JSON.stringify(guide)).issues, []);
  guide.nodes.demo.introduction = '单个 } 和 {buff:215057:2} {status:unknown}';
  guide.schema_version = '1.1.0';
  assert.deepEqual(validateStrategyJsonText(JSON.stringify(guide)).issues, []);
  guide.schema_version = '1.2.0-draft.1';
  assert.equal(validateStrategyJsonText(JSON.stringify(guide)).issues[0]?.path, '/schema_version');
});

test('1.2 按字段收集语法、素材与 HTML 错误，禁止跨标签拼接和二次解码', () => {
  const guide = structuredClone(example);
  guide.nodes.demo.introduction = '<p>{job:tank} 和 {status:missing}，&#123;waymark:E&#125;</p>';
  guide.nodes.demo.preparation = '<p>&amp;#123;waymark:E&amp;#125;</p><code>{</code>';
  guide.nodes['demo-p1-m01-s01'].content = '<p class="bad"><strong>{job:</strong>pld}</p>';
  guide.nodes['demo-p1-m01-pr01'].content += '<p>{role:tank:&#8203;}</p>';
  const { issues } = validateStrategyJsonText(JSON.stringify(guide));
  assert.equal(issues.filter(i => i.path === '/nodes/demo/introduction').length, 3);
  assert.ok(issues.some(i => i.message.includes('buff:missing')));
  assert.ok(issues.some(i => i.message.includes('{waymark:E}')));
  assert.ok(!issues.some(i => i.path.endsWith('/preparation')));
  assert.ok(issues.some(i => i.path.endsWith('-pr01/content') && i.code === 'E_INLINE_SYNTAX'));
  assert.ok(issues.some(i => i.path.endsWith('-s01/content') && i.message.includes('{job:')));
  assert.ok(issues.some(i => i.code === 'E_STYLE_UNKNOWN'));
});

test('公共素材占位只警告，非法标记仍阻止内容 PR 并给出原文和字段', async () => {
  const guide = structuredClone(validStrategy);
  guide.schema_version = '1.2.0';
  guide.nodes.demo.introduction = '{status:214152}';
  const pass = fixture({ strategy: guide });
  assert.equal((await pass.run()).state, 'success');
  assert.ok(pass.warnings.some(m => m.includes('/nodes/demo/introduction') && m.includes('214152')));
  assert.equal(pass.created.length, 0);
  guide.nodes.demo.introduction = '{damage:magical:1~0} {job:missing}';
  const fail = fixture({ strategy: guide });
  const result = await fail.run();
  assert.equal(result.state, 'failure');
  assert.equal(result.issueCount, 2);
  for (const expected of ['/nodes/demo/introduction', '{damage:magical:1~0}', '{job:missing}']) {
    assert.ok(fail.created[0].body.includes(expected));
  }
});

test('内容 PR 校验失败时创建带位置和原因的机器人评论，写入摘要并返回 failure', async () => {
  const bad = structuredClone(validStrategy) as any;
  bad.assets.example.path = 'assets/img/missing.png';
  bad.nodes['demo-p1-m01-s01'].content =
    '<aside class="guide-note unknown">正文</aside><p class="guide-color-absent">x</p><p id="demo-p1">锚点</p><p><img data-asset="example" alt="图"></p>';
  const f = fixture({ strategy: bad });
  const result = await f.run();
  assert.equal(result.state, 'failure');
  assert.equal(result.skipped, false);
  assert.equal(result.headSha, HEAD);
  assert.ok((result.issueCount ?? 0) >= 4);
  assert.equal(f.created.length, 1);
  assert.equal(f.updated.length, 0);
  assert.equal(f.deleted.length, 0);
  const body = f.created[0].body as string;
  assert.ok(body.startsWith('<!-- content-json-validation -->\n'));
  assert.match(body, /@@? *content-json-validation|content-json-validation 检查未通过/u);
  assert.match(body, /content\/demo\/strategy\.json/u);
  assert.match(body, /样式类 `unknown` 未在攻略站样式库中定义/u);
  assert.match(body, /`guide-color-absent` 引用的令牌 `absent` 未在/u);
  assert.match(body, /资源表登记的这个资源文件在本次提交中不存在/u);
  assert.match(body, /同页存在重复锚点 `id="demo-p1"`/u);
  assert.match(body, /不要修改、移动、增删任何攻略文字内容/u);
  assert.match(f.summaryTexts.join('\n'), /共发现 \d+ 处不符合攻略 JSON 规范/u);
  assert.equal(f.warnings.length, 0);
});

test('内容 PR 校验通过时移除旧的机器人评论，不创建新评论', async () => {
  const old = {
    id: 99,
    user: { type: 'Bot', login: 'github-actions[bot]' },
    body: '<!-- content-json-validation -->\n旧报告',
  };
  const human = {
    id: 100,
    user: { type: 'User', login: 'github-actions[bot]' },
    body: '<!-- content-json-validation -->\n人工文字',
  };
  const f = fixture({ existingComments: [human, old] });
  const result = await f.run();
  assert.equal(result.state, 'success');
  assert.equal(result.issueCount, 0);
  assert.equal(f.created.length, 0);
  assert.equal(f.updated.length, 0);
  assert.deepEqual(f.deleted.map((item: any) => item.comment_id), [99]);
  assert.match(f.summaryTexts.join('\n'), /content-json-validation 检查通过/u);
});

test('存在旧报告时更新原评论而不是重复创建', async () => {
  const bad = structuredClone(validStrategy) as any;
  bad.nodes['demo-p1-m01-s01'].content = '<p class="unknown">正文</p>';
  const old = {
    id: 55,
    user: { type: 'Bot', login: 'github-actions[bot]' },
    body: '<!-- content-json-validation -->\n旧报告',
  };
  const f = fixture({ strategy: bad, existingComments: [old] });
  const result = await f.run();
  assert.equal(result.state, 'failure');
  assert.equal(f.created.length, 0);
  assert.equal(f.updated.length, 1);
  assert.equal(f.updated[0].comment_id, 55);
  assert.match(f.updated[0].body, /样式类 `unknown`/u);
});

test('内容目录不要求 guide.css，样式类按攻略站样式库契约校验', async () => {
  const bad = structuredClone(validStrategy) as any;
  bad.nodes['demo-p1-m01-s01'].content =
    '<p class="guide-figure guide-unknown">正文</p><p><img data-asset="example" alt="图"></p>';
  const f = fixture({ strategy: bad });
  const result = await f.run();
  assert.equal(result.state, 'failure');
  assert.doesNotMatch(f.created[0].body, /guide\.css/u);
  assert.match(f.created[0].body, /样式类 `guide-unknown` 未在攻略站样式库中定义/u);
});

test('检查受影响攻略目录内所有 CSS 路径，不读取样式内容或扫描其他攻略的正文', async () => {
  const f = fixture({
    files: ['content/demo/assets/img/example.png'],
    extraPaths: ['content/demo/guide.css', 'content/demo/assets/img/style.CsS',
      'content/other/strategy.json', 'content/other/guide.css'],
  });
  const result = await f.run();
  assert.equal(result.state, 'failure');
  assert.equal(result.issueCount, 2);
  assert.deepEqual(f.blobReads, ['content/demo/strategy.json']);
  const body = f.created[0].body;
  assert.match(body, /content\/demo\/guide\.css/u);
  assert.match(body, /content\/demo\/assets\/img\/style\.CsS/u);
  assert.match(body, /正文样式由攻略站维护/u);
  assert.doesNotMatch(body, /content\/other/u);
});

test('只提 CSS 也会报错，删除旧 CSS 后按当前树通过', async () => {
  for (const filename of ['content/demo/guide.css', 'content/extra/theme.CSS']) {
    const added = fixture({ files: [filename], extraPaths: [filename] });
    assert.equal((await added.run()).state, 'failure');
    assert.ok(added.created[0].body.includes(filename));
    assert.ok(!added.blobReads.includes(filename));
    const removed = fixture({ files: [{ filename, status: 'removed' }] });
    assert.equal((await removed.run()).state, 'success');
  }
});

test('跨目录改名时检查原攻略中遗留的样式和新路径上的 CSS', async () => {
  const filename = 'content/extra/renamed.css';
  const f = fixture({
    files: [{ filename, previous_filename: 'content/demo/old.css', status: 'renamed' }],
    extraPaths: ['content/demo/theme.css', filename],
  });
  assert.equal((await f.run()).issueCount, 2);
  const body = f.created[0].body;
  assert.ok(body.includes(filename));
  assert.match(body, /content\/demo\/theme\.css/u);
  assert.doesNotMatch(body, /old\.css/u);
  assert.deepEqual(f.blobReads, ['content/demo/strategy.json']);
});

test('事件提交已过期、fork、非内容基线或关闭 PR 时不写报告和状态', async () => {
  const stale = fixture({ eventHead: 'c'.repeat(40) });
  const staleResult = await stale.run();
  assert.equal(staleResult.skipped, true);
  assert.equal(stale.created.length + stale.updated.length + stale.deleted.length, 0);
  assert.equal(stale.summaryTexts.length, 0);

  const fork = fixture({ headRepo: 'outside/mmw-review-system' });
  const forkResult = await fork.run();
  assert.equal(forkResult.skipped, true);
  assert.equal(fork.created.length + fork.updated.length + fork.deleted.length, 0);

  const closed = fixture({ prRead: (_read, pr) => ({ ...pr, state: 'closed' }) });
  assert.equal((await closed.run()).skipped, true);
  assert.equal(closed.created.length, 0);
  const wrongBase = fixture({ prRead: (_read, pr) => ({ ...pr, base: { ref: 'lane/dev' } }) });
  assert.equal((await wrongBase.run()).skipped, true);
});

test('校验期间 PR 推送新提交时放弃写入报告', async () => {
  const bad = structuredClone(validStrategy) as any;
  bad.nodes['demo-p1-m01-s01'].content = '<p class="unknown">正文</p>';
  const f = fixture({
    strategy: bad,
    prRead: (read, pr) => (read === 1 ? pr : { ...pr, head: { ...pr.head, sha: 'b'.repeat(40) } }),
  });
  const result = await f.run();
  assert.equal(result.skipped, true);
  assert.equal(f.created.length + f.updated.length + f.deleted.length, 0);
});

test('文件清单缺失、数量不一致或文件树被截断时返回 error 并记录告警', async () => {
  const truncated = fixture({ truncated: true });
  const truncatedResult = await truncated.run();
  assert.equal(truncatedResult.state, 'error');
  assert.match(truncatedResult.description, /文件树超出 GitHub API 上限/u);
  assert.equal(truncated.created.length, 0);
  assert.equal(truncated.warnings.length, 1);

  const complete = fixture();
  assert.equal((await complete.run()).state, 'success');

  const mismatch = fixture({ files: ['content/demo/strategy.json'], changedFiles: 2 });
  const mismatchResult = await mismatch.run();
  assert.equal(mismatchResult.state, 'error');
  assert.match(mismatchResult.description, /完整的 PR 文件清单/u);
});

test('GitHub API 失败时只在告警中保留错误类型，不泄露响应正文', async () => {
  const f = fixture();
  f.github.rest.pulls.get = async () => {
    throw Object.assign(new Error('token=secret response-body'), { name: 'HttpError' });
  };
  const result = await f.run();
  assert.equal(result.state, 'error');
  assert.match(result.description, /读取 GitHub 数据失败（HttpError）/u);
  assert.doesNotMatch(`${result.description}\n${f.warnings.join('\n')}`, /secret|response-body/u);
  assert.equal(f.created.length, 0);
});

test('校验完成前复核 PR 失败时返回 error，不发布旧提交的状态', async () => {
  const f = fixture({
    prRead: (read, pr) => {
      if (read === 2) throw new Error('token=secret response-body');
      return pr;
    },
  });
  const result = await f.run();
  assert.equal(result.state, 'error');
  assert.doesNotMatch(result.description, /secret|response-body/u);
  assert.equal(f.created.length, 0);
});

test('未涉及攻略 JSON 的内容 PR 不校验文件，清理旧评论并返回成功', async () => {
  const f = fixture({ files: ['content/README.md'] });
  const result = await f.run();
  assert.equal(result.state, 'success');
  assert.equal(result.issueCount, 0);
  assert.equal(f.treeReads, 1);
  assert.equal(f.created.length, 0);
  assert.match(result.description, /未发现需要校验的攻略 JSON/u);
});

test('Actions 入口保留导出，工作流只运行可信修订中的校验脚本', () => {
  const entry = require('../.github/scripts/content-json-validation.js');
  assert.equal(typeof entry.validateContentPr, 'function');
  assert.equal(entry.CHECK_CONTEXT, 'content-json-validation');
  const workflow = require('node:fs').readFileSync(
    require('node:path').join(__dirname, '..', '.github/workflows/content-json-validation.yml'),
    'utf8',
  ) as string;
  assert.match(workflow, /pull_request_target:/u);
  assert.match(workflow, /branches: \[lane\/content\]/u);
  assert.match(workflow, /ref: \$\{\{ github\.workflow_sha \}\}/u);
  assert.match(workflow, /\.github\/scripts\/content-json-validation\.js/u);
  assert.match(workflow, /createCommitStatus/u);
  assert.match(workflow, /context: CHECK_CONTEXT/u);
  assert.match(workflow, /writeStatus\(result\.headSha, result\.state, result\.description\)/u);
  assert.match(workflow, /writeStatus\(eventHeadSha, 'error'/u);
  assert.match(workflow, /^  content-json-validation-worker:\s*$/mu);
  assert.doesNotMatch(workflow, /^\s{2}content-json-validation:\s*$/mu);
  assert.doesNotMatch(workflow, /core\.setFailed/u);
  assert.doesNotMatch(workflow, /npm (?:ci|install|run build)/u);
});
