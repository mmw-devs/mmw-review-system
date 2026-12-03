'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { enforceBranchPolicy, teamMembership } = require('../.github/scripts/branch-policy.js');

function fixture(overrides = {}) {
  const pr = {
    number: 7, state: 'open', user: { id: 42, login: 'author' }, changed_files: 1,
    head: { ref: 'content/demo', sha: 'head-1', repo: { full_name: 'mmw-devs/mmw-review-system' } },
    base: { ref: 'lane/content', sha: 'base-1', repo: { full_name: 'mmw-devs/mmw-review-system' } },
  };
  if (overrides.dev) { pr.head.ref = 'feat/demo'; pr.base.ref = 'lane/dev'; }
  if (overrides.fork) pr.head.repo.full_name = 'outside/mmw-review-system';
  if (overrides.changedFiles !== undefined) pr.changed_files = overrides.changedFiles;
  const context = { repo: { owner: 'mmw-devs', repo: 'mmw-review-system' }, actor: 'someone-else', payload: { pull_request: structuredClone(pr) } };
  const comments = [], updates = [], failures = [], infos = [], fetches = [];
  let reads = 0;
  const github = {
    rest: {
      pulls: {
        get: async () => ({ data: overrides.readPr ? overrides.readPr(++reads, structuredClone(pr)) : structuredClone(pr) }),
        listFiles: () => {},
        update: async (input) => { updates.push(input); return { data: {} }; },
      },
      issues: { createComment: async (input) => { comments.push(input); return { data: {} }; } },
    },
    paginate: async () => overrides.files ?? [{ filename: overrides.dev ? 'src/example.js' : 'content/demo.md', status: 'modified' }],
  };
  const fetchImpl = async (url, options) => {
    fetches.push({ url, options });
    if (overrides.fetchImpl) return overrides.fetchImpl(url, options);
    return { status: 200, json: async () => url.includes('/dev-team/') ? [{ id: 42, login: 'renamed-account' }] : [] };
  };
  return {
    pr, context, comments, updates, failures, infos, fetches,
    run: () => enforceBranchPolicy({ github, context, core: { setFailed: (value) => failures.push(value), info: (value) => infos.push(value) }, teamToken: overrides.missingToken ? '' : 'team-secret', fetchImpl }),
  };
}

test('任一团队可向任一合法 lane 投稿，按 PR 作者数字 ID 而非触发者或同名账号判断', async () => {
  const content = fixture();
  assert.equal((await content.run()).allowed, true);
  assert.equal(content.fetches.length, 1);
  assert.equal(content.fetches[0].options.headers.Authorization, 'Bearer team-secret');
  assert.match(content.fetches[0].url, /^https:\/\/api\.github\.com\/orgs\/mmw-devs\/teams\/dev-team\/members\?per_page=100&page=1$/);
  const dev = fixture({ dev: true, fetchImpl: async (url) => ({ status: 200, json: async () => url.includes('/review-team/') ? [{ id: 42, login: 'reviewer' }] : [{ id: 99, login: 'author' }] }) });
  assert.equal((await dev.run()).allowed, true);
  const reusedName = fixture({ fetchImpl: async () => ({ status: 200, json: async () => [{ id: 99, login: 'author' }] }) });
  assert.equal((await reusedName.run()).outcome, 'closed');
  assert.equal(reusedName.updates.length, 1);
});

test('重命名的新旧路径和删除路径都检查内容与开发边界', async () => {
  for (const options of [
    { dev: true, files: [{ filename: 'src/moved.md', previous_filename: 'content/old.md', status: 'renamed' }] },
    { files: [{ filename: 'content/moved.md', previous_filename: 'docs/old.md', status: 'renamed' }] },
    { dev: true, files: [{ filename: 'content/deleted.md', status: 'removed' }] },
  ]) {
    const value = fixture(options);
    assert.equal((await value.run()).outcome, 'closed');
    assert.equal(value.comments.length, 1);
    assert.equal(value.updates.length, 1);
    assert.equal(value.fetches.length, 0);
  }
});

test('凭据缺失、404、异常格式或超时均失败但保留 PR，且不会记录凭据与响应正文', async () => {
  for (const options of [
    { missingToken: true },
    { fetchImpl: async () => ({ status: 404, json: async () => ({ message: 'team-secret response-body' }) }) },
    { fetchImpl: async (url) => ({ status: 200, json: async () => url.includes('/dev-team/') ? [{ id: '42' }] : [] }) },
    { fetchImpl: async () => { throw new Error('team-secret response-body timeout'); } },
  ]) {
    const value = fixture(options);
    assert.equal((await value.run()).outcome, 'blocked');
    assert.equal(value.failures.length, 1);
    assert.equal(value.comments.length, 0);
    assert.equal(value.updates.length, 0);
    assert.doesNotMatch(value.failures.join('\n'), /team-secret|response-body/);
  }
});

test('旧事件、关闭前变化及成功前变化均不会关闭新版 PR 或误报检查通过', async () => {
  const oldEvent = fixture({ fork: true, readPr: (_, pr) => ({ ...pr, user: { id: 77 }, head: { ...pr.head, sha: 'head-2' } }) });
  assert.equal((await oldEvent.run()).outcome, 'stale');
  assert.equal(oldEvent.comments.length, 0);
  assert.equal(oldEvent.updates.length, 0);
  const changedBeforeClose = fixture({ fork: true, readPr: (read, pr) => read < 3 ? pr : { ...pr, base: { ...pr.base, ref: 'lane/dev' } } });
  assert.equal((await changedBeforeClose.run()).outcome, 'stale');
  assert.equal(changedBeforeClose.updates.length, 0);
  const changedBeforeSuccess = fixture({ readPr: (read, pr) => read === 1 ? pr : { ...pr, head: { ...pr.head, sha: 'head-2' } } });
  assert.equal((await changedBeforeSuccess.run()).outcome, 'stale');
  assert.equal(changedBeforeSuccess.infos.length, 0);
  assert.equal(changedBeforeSuccess.updates.length, 0);
});

test('fork 与达到文件上限的 PR 留言关闭，文件清单缺失时保留', async () => {
  for (const options of [{ fork: true }, { changedFiles: 3000 }]) {
    const value = fixture(options);
    assert.equal((await value.run()).outcome, 'closed');
    assert.equal(value.comments.length, 1);
    assert.equal(value.updates[0].state, 'closed');
    assert.equal(value.fetches.length, 0);
  }
  const incomplete = fixture({ changedFiles: 2 });
  assert.equal((await incomplete.run()).outcome, 'blocked');
  assert.equal(incomplete.comments.length, 0);
  assert.equal(incomplete.updates.length, 0);
});

test('团队成员分页完整校验；某队查询未知时仍可由另一队确认资格', async () => {
  const pages = [];
  const membership = await teamMembership({
    org: 'mmw-devs', slug: 'dev-team', userId: 42, teamToken: 'team-secret',
    fetchImpl: async (url) => {
      pages.push(url);
      return { status: 200, json: async () => url.endsWith('page=1') ? Array.from({ length: 100 }, (_, i) => ({ id: 1000 + i })) : [{ id: 42 }] };
    },
  });
  assert.equal(membership, 'member');
  assert.equal(pages.length, 2);
  const duplicatePage = await teamMembership({ org: 'mmw-devs', slug: 'dev-team', userId: 42, teamToken: 'team-secret', fetchImpl: async () => ({ status: 200, json: async () => Array.from({ length: 100 }, (_, i) => ({ id: 1000 + i })) }) });
  assert.equal(duplicatePage, 'unknown');
  const otherTeam = fixture({ fetchImpl: async (url) => url.includes('/dev-team/') ? { status: 404 } : { status: 200, json: async () => [{ id: 42 }] } });
  assert.equal((await otherTeam.run()).allowed, true);
});
