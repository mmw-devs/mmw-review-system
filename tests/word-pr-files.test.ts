import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { preparePullRequest } from '../src/word-to-json/pr-files';

const repository = 'example/mmw';
const repo = { full_name:repository };
const pr = {
  number:7, state:'open', title:'更新攻略', body:'## 攻略信息\n副本名称：测试副本\n## 来源与授权\n原创',
  head:{ ref:'content/demo', sha:'a'.repeat(40), repo },
  base:{ ref:'lane/content', sha:'b'.repeat(40), repo },
  user:{ id:1 },
};
const overview = Buffer.from('Word 概述');
const phase = Buffer.alloc(1024 * 1024 + 1, 5);
const prior = {
  schema_version:'1.0.0', tokens:{ colors:{}, font_sizes:{} }, assets:{},
  nodes:{ demo:{ title:'旧标题', name:'旧名称', type:'ultimate', short:'旧简称' },
    'demo-p1':{ title:'P1' }, 'demo-p1-content01':{ content:'旧正文' } },
};

function fixture(t: TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'word-pr-'));
  t.after(() => rmSync(dir, { recursive:true, force:true }));
  const api = new Map<string, unknown>();
  function blob(path: string, data: Buffer) {
    const sha = createHash('sha1').update('blob ' + data.length + '\0').update(data).digest('hex');
    api.set('git/blobs/' + sha, data);
    return { path, type:'blob', mode:'100644', size:data.length, sha };
  }
  const head = [blob('p1.docx', phase), blob('overview.docx', overview)];
  const base = [blob('strategy.json', Buffer.from(JSON.stringify(prior)))];
  const changes = [{ filename:'content/demo/p1.docx', status:'modified' }];
  const current = { ...pr, changed_files:1 };
  api.set('pulls/7', current);
  api.set('pulls/7/files?per_page=100&page=1', changes);
  for (const [commit, files, index] of [[pr.head.sha,head,1],[pr.base.sha,base,4]] as const) {
    const root = String(index).repeat(40);
    const content = String(index + 1).repeat(40);
    const duty = String(index + 2).repeat(40);
    api.set('git/commits/' + commit, { sha:commit, tree:{ sha:root } });
    for (const [sha, path, child] of [[root,'content',content],[content,'demo',duty]]) {
      api.set('git/trees/' + sha, { sha, truncated:false, tree:[{ path, type:'tree', mode:'040000', sha:child }] });
    }
    api.set('git/trees/' + duty, { sha:duty, truncated:false, tree:files });
  }
  const paths: string[] = [];
  const request: typeof fetch = async (url, options) => {
    const prefix = 'https://api.github.com/repos/' + repository + '/';
    assert.ok(String(url).startsWith(prefix));
    assert.equal(options?.method, 'GET');
    assert.equal(options?.redirect, 'error');
    const path = String(url).slice(prefix.length);
    paths.push(path);
    const result = api.get(path);
    assert.ok(result, '未准备该接口 ' + path);
    if (Buffer.isBuffer(result)) {
      assert.equal(new Headers(options?.headers).get('Accept'), 'application/vnd.github.raw+json');
      return new Response(result);
    }
    return Response.json(result);
  };
  const run = (pull_request = pr, client = request) =>
    preparePullRequest({ pull_request }, repository, 'mock', dir, client);
  return { dir, api, current, changes, head, base, run, paths, request };
}

test('只修改 P1 也按提交获取整套分卷和已入库元信息，省略旧正文', async t => {
  const { dir, run } = fixture(t);
  assert.equal(await run(), 'demo');
  const input = join(dir, 'word-input');
  assert.deepEqual(readdirSync(input).sort(), ['overview.docx','p1.docx']);
  assert.deepEqual(readFileSync(join(input,'overview.docx')), overview);
  assert.deepEqual(readFileSync(join(input,'p1.docx')), phase);
  assert.deepEqual(JSON.parse(readFileSync(join(dir,'submission.json'),'utf8')),
    { duty:'demo', name:'测试副本', type:'ultimate', short:'旧简称' });
});

test('首次投稿接受统一中文前缀，不检出投稿分支', async t => {
  const { dir, run, changes, head, base } = fixture(t);
  base.length = 0;
  head[0]!.path = '示例_P1.docx';
  head[1]!.path = '示例_概述.docx';
  changes[0]!.filename = 'content/demo/示例_P1.docx';
  assert.equal(await run(), 'demo');
  assert.equal(readFileSync(join(dir,'word-input','示例_概述.docx'),'utf8'), 'Word 概述');
});

test('单篇投稿只接受 guide.docx，不能混入分卷或将孤立的概述当作整篇', async t => {
  const { dir, run, head, changes } = fixture(t);
  head[0]!.path = 'guide.docx';
  changes[0]!.filename = 'content/demo/guide.docx';
  await assert.rejects(run(), /文件名/);
  head.shift();
  changes[0]!.filename = 'content/demo/overview.docx';
  await assert.rejects(run(), /阶段分卷/);
  head[0]!.path = 'guide.docx';
  changes[0]!.filename = 'content/demo/guide.docx';
  assert.equal(await run(), 'demo');
  assert.deepEqual(readFileSync(join(dir, 'word-input', 'guide.docx')), overview);
});

test('无 Word 变更的内容投稿不下载任何文件', async t => {
  const { dir, run, paths, changes } = fixture(t);
  changes[0]!.filename = 'content/demo/strategy.json';
  assert.equal(await run(), undefined);
  assert.ok(paths.every(path => path.startsWith('pulls/')));
  assert.deepEqual(readdirSync(dir), []);
});

test('拒绝 fork、跨副本重命名和读取期间已更新的 PR 描述', async t => {
  const { run, api, request, current, dir } = fixture(t);
  await assert.rejects(run({ ...pr, head:{ ...pr.head, repo:{ full_name:'other/mmw' } } }), /同仓库/);
  const key = 'pulls/7/files?per_page=100&page=1';
  const original = api.get(key);
  api.set(key, [{ status:'renamed', filename:'content/demo/p1.docx', previous_filename:'content/other/p1.docx' }]);
  await assert.rejects(run(), /同一副本/);
  api.set(key, original);
  await assert.rejects(run(pr, (url, init) => {
    if (String(url).includes('/git/blobs/')) current.body = '已更新';
    return request(url,init);
  }), /PR 版本/);
  assert.equal(existsSync(join(dir,'submission.json')),false);
});

test('拒绝软链接、超限卷、变更数量不符及哈希不符的 blob', async t => {
  const { run, api, head, current } = fixture(t);
  const item = head[0]!;
  item.mode = '120000';
  await assert.rejects(run(), /普通文件/);
  item.mode = '100644';
  item.size = 101 * 1024 * 1024;
  await assert.rejects(run(), /过大/);
  item.size = phase.length;
  current.changed_files = 2;
  await assert.rejects(run(), /文件清单/);
  current.changed_files = 1;
  api.set('git/blobs/' + item.sha, Buffer.alloc(phase.length));
  await assert.rejects(run(), /内容不一致/);
});
