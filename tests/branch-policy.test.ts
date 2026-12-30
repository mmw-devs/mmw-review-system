import test from 'node:test';
import assert from 'node:assert/strict';
import { enforceBranchPolicy, teamMembership } from '../src/github/branch-policy';

function fixture(overrides: any = {}) {
  const pr: any = {
    number: 7,
    state: 'open',
    user: { id: 42, login: 'author' },
    changed_files: 1,
    title: overrides.dev ? 'feat(policy): 补充示例检查' : 'content(demo): 补充示例内容',
    body: [
      '## 改了什么', '补充示例。',
      '## 为什么', '验证策略。',
      '## 验证', 'node --test。',
      '## 风险与回滚', '无。',
      ...(overrides.dev ? [] : ['## 来源与授权', '示例来源。']),
    ].join('\n'),
    head: { ref: 'content/demo', sha: 'head-1', repo: { full_name: 'mmw-devs/mmw-review-system' } },
    base: { ref: 'lane/content', sha: 'base-1', repo: { full_name: 'mmw-devs/mmw-review-system' } },
  };
  if (overrides.dev) {
    pr.head.ref = 'feat/demo';
    pr.base.ref = 'lane/dev';
  }
  if (overrides.fork) pr.head.repo.full_name = 'outside/mmw-review-system';
  if (overrides.changedFiles !== undefined) pr.changed_files = overrides.changedFiles;
  if (overrides.title !== undefined) pr.title = overrides.title;
  if (overrides.body !== undefined) pr.body = overrides.body;
  const context: any = {
    repo: { owner: 'mmw-devs', repo: 'mmw-review-system' },
    actor: 'someone-else',
    payload: { pull_request: structuredClone(pr) },
  };
  const comments: any[] = [];
  const updates: any[] = [];
  const failures: string[] = [];
  const infos: string[] = [];
  const warnings: string[] = [];
  const fetches: any[] = [];
  const commentUpdates: any[] = [];
  const commentDeletes: any[] = [];
  const commentsList = overrides.commentsList ?? [];
  let reads = 0;
  const github: any = {
    rest: {
      pulls: {
        get: async () => ({
          data: overrides.readPr ? overrides.readPr(++reads, structuredClone(pr)) : structuredClone(pr),
        }),
        listFiles: () => {},
        update: async (input: any) => {
          updates.push(input);
          return { data: {} };
        },
      },
      issues: {
        listComments: () => {},
        createComment: async (input: any) => {
          if (overrides.commentError) throw new Error('team-secret response-body');
          comments.push(input);
          return { data: {} };
        },
        updateComment: async (input: any) => {
          if (overrides.commentError) throw new Error('team-secret response-body');
          commentUpdates.push(input);
          return { data: {} };
        },
        deleteComment: async (input: any) => {
          commentDeletes.push(input);
          return { data: {} };
        },
      },
    },
    paginate: async (endpoint: any) => {
      if (endpoint === github.rest.issues.listComments) return commentsList;
      return overrides.files ?? [{
        filename: overrides.dev ? 'src/example.js' : 'content/demo.md',
        status: 'modified',
      }];
    },
  };
  const fetchImpl: any = async (url: string, options: any) => {
    fetches.push({ url, options });
    if (overrides.fetchImpl) return overrides.fetchImpl(url, options);
    return {
      status: 200,
      json: async () => (url.includes('/dev-team/') ? [{ id: 42, login: 'renamed-account' }] : []),
    };
  };
  return {
    pr,
    context,
    comments,
    updates,
    failures,
    infos,
    warnings,
    fetches,
    commentUpdates,
    commentDeletes,
    run: () => enforceBranchPolicy({
      github,
      context,
      core: {
        setFailed: (value: string) => failures.push(value),
        info: (value: string) => infos.push(value),
        warning: (value: string) => warnings.push(value),
      } as any,
      teamToken: overrides.missingToken ? '' : 'team-secret',
      fetchImpl,
    }),
  };
}

test('任一团队可向任一合法 lane 投稿，按 PR 作者数字 ID 而非触发者或同名账号判断', async () => {
  const content = fixture();
  assert.equal((await content.run()).allowed, true);
  assert.equal(content.fetches.length, 1);
  assert.equal(content.fetches[0].options.headers.Authorization, 'Bearer team-secret');
  assert.match(content.fetches[0].url, /^https:\/\/api\.github\.com\/orgs\/mmw-devs\/teams\/dev-team\/members\?per_page=100&page=1$/);
  const dev = fixture({
    dev: true,
    fetchImpl: async (url: string) => ({
      status: 200,
      json: async () => (url.includes('/review-team/') ? [{ id: 42, login: 'reviewer' }] : [{ id: 99, login: 'author' }]),
    }),
  });
  assert.equal((await dev.run()).allowed, true);
  const reusedName = fixture({
    fetchImpl: async () => ({ status: 200, json: async () => [{ id: 99, login: 'author' }] }),
  });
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
    {
      fetchImpl: async (url: string) => ({
        status: 200,
        json: async () => (url.includes('/dev-team/') ? [{ id: '42' }] : []),
      }),
    },
    { fetchImpl: async () => { throw new Error('team-secret response-body timeout'); } },
  ]) {
    const value = fixture(options);
    const result = await value.run();
    assert.equal(result.outcome, 'blocked');
    assert.equal(result.state, 'failure');
    assert.equal(result.headSha, value.pr.head.sha);
    assert.match(result.description, /暂时无法确认投稿资格|无法读取 PR|PR 已更新/);
    assert.equal(value.failures.length, 0);
    assert.equal(value.comments.length, 0);
    assert.equal(value.updates.length, 0);
    assert.doesNotMatch(result.description, /team-secret|response-body/);
  }
});

test('旧事件、关闭前变化及成功前变化均不会关闭新版 PR 或误报检查通过', async () => {
  const oldEvent = fixture({
    fork: true,
    readPr: (_: number, pr: any) => ({ ...pr, user: { id: 77 }, head: { ...pr.head, sha: 'head-2' } }),
  });
  assert.equal((await oldEvent.run()).outcome, 'stale');
  assert.equal(oldEvent.comments.length, 0);
  assert.equal(oldEvent.updates.length, 0);
  const changedBeforeClose = fixture({
    fork: true,
    readPr: (read: number, pr: any) => (read < 3 ? pr : { ...pr, base: { ...pr.base, ref: 'lane/dev' } }),
  });
  assert.equal((await changedBeforeClose.run()).outcome, 'stale');
  assert.equal(changedBeforeClose.updates.length, 0);
  const changedBeforeSuccess = fixture({
    readPr: (read: number, pr: any) => (read === 1 ? pr : { ...pr, head: { ...pr.head, sha: 'head-2' } }),
  });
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

test('标题格式、长度和描述结构只给建议，格式提示只保留一条', async () => {
  for (const options of [
    { title: '补充示例' },
    { title: `feat(policy): ${'示例'.repeat(60)}` },
    { body: '## 改了什么\n只写了一句。' },
  ]) {
    const value = fixture({ dev: true, ...options });
    assert.equal((await value.run()).allowed, true);
    assert.equal(value.failures.length, 0);
    assert.equal(value.fetches.length, 1);
    assert.equal(value.updates.length, 0);
    assert.equal(value.comments.length, 1);
    assert.match(value.comments[0].body, /branch-policy 格式建议/);
    assert.doesNotMatch(value.comments[0].body, /检查未通过/);
  }
  const existing = {
    id: 9,
    user: { type: 'Bot', login: 'github-actions[bot]' },
    body: '<!-- branch-policy-format -->\n旧提示',
  };
  const updated = fixture({ title: '补充示例', commentsList: [existing] });
  assert.equal((await updated.run()).allowed, true);
  assert.equal(updated.commentUpdates.length, 1);
  assert.equal(updated.commentUpdates[0].comment_id, existing.id);
  assert.equal(updated.comments.length, 0);
  const cleared = fixture({ commentsList: [existing] });
  assert.equal((await cleared.run()).allowed, true);
  assert.equal(cleared.commentDeletes.length, 1);
  assert.equal(cleared.commentDeletes[0].comment_id, existing.id);
});

test('Conventional Commits 标题校验：合法格式无建议，非法格式与错配 lane 仅给非阻塞建议', async () => {
  const validDevTitles = [
    'feat: 新增示例能力',
    'feat(word-to-json): 支持段前留白',
    'fix(branch-policy): 修正路径边界判断',
    'docs(规范): 补充标题约定',
    'style(lint): 统一代码格式',
    'refactor(content): 拆分校验函数',
    'perf(parser): 减少重复解析',
    'test(policy): 补充标题回归用例',
    'build(deps): 更新依赖版本',
    'ci(promote): 调整同步条件',
    'chore(infra): 清理过期分支',
    'revert(policy): 回滚标题规则',
    'feat(schema)!: 调整顶层字段结构',
    'fix!: 修正破坏性变更示例',
  ];
  for (const title of validDevTitles) {
    const value = fixture({ dev: true, title });
    assert.equal((await value.run()).allowed, true, `合法开发标题应通过：${title}`);
    assert.equal(value.comments.length, 0, `合法开发标题不应产生格式建议：${title}`);
  }

  const validContentTitles = [
    'content: 下架过期活动攻略',
    'content(m5s): 新增 M5S 攻略',
    'content(绝伊甸)!: 重写 P2 站位说明',
  ];
  for (const title of validContentTitles) {
    const value = fixture({ title });
    assert.equal((await value.run()).allowed, true, `合法内容标题应通过：${title}`);
    assert.equal(value.comments.length, 0, `合法内容标题不应产生格式建议：${title}`);
  }

  const invalidTitles = [
    '[开发] 补充示例',
    'feat：补充示例',
    'feat:补充示例',
    'feat(): 补充示例',
    'feat(a b): 补充示例',
    'Feat: 补充示例',
    'promote: 同步内容',
    'unknown: 未知类型',
  ];
  for (const title of invalidTitles) {
    const value = fixture({ dev: true, title });
    assert.equal((await value.run()).allowed, true, `非法标题不应阻塞：${title}`);
    assert.equal(value.comments.length, 1, `非法标题应产生格式建议：${title}`);
    assert.match(value.comments[0].body, /branch-policy 格式建议/);
    assert.doesNotMatch(value.comments[0].body, /检查未通过/);
  }

  const contentWithDevType = fixture({ title: 'feat(demo): 新增攻略' });
  assert.equal((await contentWithDevType.run()).allowed, true);
  assert.equal(contentWithDevType.comments.length, 1);
  assert.match(contentWithDevType.comments[0].body, /branch-policy 格式建议/);
  assert.match(contentWithDevType.comments[0].body, /`content` 类型前缀/);
  assert.doesNotMatch(contentWithDevType.comments[0].body, /检查未通过/);

  const devWithContentType = fixture({ dev: true, title: 'content(demo): 调整脚本' });
  assert.equal((await devWithContentType.run()).allowed, true);
  assert.equal(devWithContentType.comments.length, 1);
  assert.match(devWithContentType.comments[0].body, /branch-policy 格式建议/);
  assert.match(devWithContentType.comments[0].body, /不应使用 `content` 类型前缀/);
  assert.doesNotMatch(devWithContentType.comments[0].body, /检查未通过/);
});

test('格式检查不覆盖或删除人工、其他机器人及正文中引用标记的评论', async () => {
  const body = '<!-- branch-policy-format -->\n旧提示';
  const unrelated = [
    { id: 10, user: { type: 'User', login: 'reviewer' }, body },
    { id: 11, user: { type: 'Bot', login: 'other[bot]' }, body },
    { id: 12, user: { type: 'Bot', login: 'github-actions[bot]' }, body: `引用检查提示：\n${body}` },
    { id: 13, user: { type: 'User', login: 'github-actions[bot]' }, body },
    { id: 14, user: { type: 'Bot', login: 'github-actions[bot]' }, body: body.replace('-->\n', '--> 引用\n') },
  ];
  for (const comment of unrelated) {
    const valid = fixture({ commentsList: [comment] });
    assert.equal((await valid.run()).allowed, true);
    assert.equal(valid.commentDeletes.length, 0);
    assert.equal(valid.commentUpdates.length, 0);

    const invalid = fixture({ title: '补充示例', commentsList: [comment] });
    assert.equal((await invalid.run()).allowed, true);
    assert.equal(invalid.commentUpdates.length, 0);
    assert.equal(invalid.commentDeletes.length, 0);
    assert.equal(invalid.comments.length, 1);
  }
});

test('内容 PR 缺少来源与授权章节时保留 PR', async () => {
  const value = fixture({
    body: ['## 改了什么', '补充内容。', '## 为什么', '修正错误。', '## 验证', '人工核对。', '## 风险与回滚', '无。'].join('\n'),
  });
  const result = await value.run();
  assert.equal(result.outcome, 'format');
  assert.equal(result.state, 'failure');
  assert.equal(value.fetches.length, 1);
  assert.equal(value.updates.length, 0);
  assert.match(result.description, /来源与授权/);
  assert.equal(value.failures.length, 0);
  assert.match(value.comments[0].body, /检查未通过/);
  const withSource = fixture({ title: '补充内容', body: '## 来源与授权\n作者自有内容。' });
  assert.equal((await withSource.run()).allowed, true);
  assert.match(withSource.comments[0].body, /格式建议/);
});

test('坏标题、短描述和缺少来源章节都不能跳过非成员或未知身份检查', async () => {
  for (const dev of [true, false]) {
    const nonmember = fixture({
      dev,
      title: '补充示例',
      body: '简短说明。',
      fetchImpl: async () => ({ status: 200, json: async () => [] }),
    });
    assert.equal((await nonmember.run()).outcome, 'closed');
    assert.equal(nonmember.fetches.length, 2);
    assert.equal(nonmember.updates.length, 1);
    assert.match(nonmember.comments[0].body, /不具备投稿资格/);
    const unknown = fixture({
      dev,
      title: '补充示例',
      body: '简短说明。',
      fetchImpl: async () => ({ status: 404 }),
    });
    assert.equal((await unknown.run()).outcome, 'blocked');
    assert.equal(unknown.fetches.length, 2);
    assert.equal(unknown.updates.length, 0);
    assert.equal(unknown.comments.length, 0);
  }
});

test('建议发布失败不会阻止合格作者，但来源章节仍是硬门槛', async () => {
  const suggested = fixture({ title: '补充示例', commentError: true });
  assert.equal((await suggested.run()).allowed, true);
  assert.equal(suggested.failures.length, 0);
  assert.match(suggested.warnings.join('\n'), /格式建议未能发布/);
  assert.doesNotMatch(suggested.warnings.join('\n'), /team-secret|response-body/);
  const missingSource = fixture({ body: '简短说明。', commentError: true });
  assert.equal((await missingSource.run()).outcome, 'format');
  assert.equal(missingSource.updates.length, 0);
});

test('建议发布或旧提示清理之后仍会复核 PR 版本', async () => {
  const existing = {
    id: 9,
    user: { type: 'Bot', login: 'github-actions[bot]' },
    body: '<!-- branch-policy-format -->\n旧提示',
  };
  for (const options of [{ title: '补充示例' }, { commentsList: [existing] }]) {
    const changed = fixture({
      ...options,
      readPr: (read: number, pr: any) => (read <= 2 ? pr : { ...pr, head: { ...pr.head, sha: 'head-2' } }),
    });
    assert.equal((await changed.run()).outcome, 'stale');
    assert.equal(changed.infos.length, 0);
    assert.equal(changed.updates.length, 0);
    assert.equal(changed.comments.length + changed.commentDeletes.length, 1);
  }
});

test('团队成员分页完整校验；某队查询未知时仍可由另一队确认资格', async () => {
  const pages: string[] = [];
  const membership = await teamMembership({
    org: 'mmw-devs',
    slug: 'dev-team',
    userId: 42,
    teamToken: 'team-secret',
    fetchImpl: async (url: string) => {
      pages.push(url);
      return {
        status: 200,
        json: async () => (url.endsWith('page=1')
          ? Array.from({ length: 100 }, (_, i) => ({ id: 1000 + i }))
          : [{ id: 42 }]),
      };
    },
  });
  assert.equal(membership, 'member');
  assert.equal(pages.length, 2);
  const duplicatePage = await teamMembership({
    org: 'mmw-devs',
    slug: 'dev-team',
    userId: 42,
    teamToken: 'team-secret',
    fetchImpl: async () => ({
      status: 200,
      json: async () => Array.from({ length: 100 }, (_, i) => ({ id: 1000 + i })),
    }),
  });
  assert.equal(duplicatePage, 'unknown');
  const otherTeam = fixture({
    fetchImpl: async (url: string) => (url.includes('/dev-team/')
      ? { status: 404 }
      : { status: 200, json: async () => [{ id: 42 }] }),
  });
  assert.equal((await otherTeam.run()).allowed, true);
});
