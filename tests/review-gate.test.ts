import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateReviewGate } from '../src/github/review-gate';
import { enforceBranchPolicy } from '../src/github/branch-policy';

const REPO = 'mmw-devs/mmw-review-system';
const HEAD = 'a'.repeat(40);
const OLD_HEAD = 'b'.repeat(40);
const BOT = 'mmw-tools-app[bot]';
const AUTHOR = { memberId: 'ou_author', memberName: '张三' };
const REVIEWER = { memberId: 'ou_reviewer', memberName: '李四' };

const marker = (name: string, value: unknown) => (
  `<!-- ${name}:${JSON.stringify(value).replace(/-->/g, '--\\u003e')} -->`
);

function identityMarker(overrides: any = {}) {
  return marker('mmw-tools-identity', {
    version: 1,
    memberId: AUTHOR.memberId,
    memberName: AUTHOR.memberName,
    repo: REPO,
    headBranch: 'content/demo',
    ...overrides,
  });
}

function reviewMarker(overrides: any = {}) {
  return marker('mmw-tools-review', {
    version: 1,
    eventId: 'evt-1',
    reviewerId: REVIEWER.memberId,
    reviewerName: REVIEWER.memberName,
    verdict: 'approve',
    headSha: HEAD,
    createdAt: '2026-01-01T00:00:00Z',
    repo: REPO,
    prNumber: 7,
    ...overrides,
  });
}

function botPr(overrides: any = {}) {
  const body = overrides.body ?? [
    '## 改了什么', '补充示例内容。',
    '## 为什么', '验证审核门禁。',
    '## 验证', 'npm run check。',
    '## 风险与回滚', '无。',
    '## 来源与授权', '作者已授权。',
    identityMarker(),
  ].join('\n');
  return {
    number: 7,
    state: 'open',
    user: { id: 9001, login: BOT, type: 'Bot' },
    title: 'content(demo): 机器人投稿',
    body,
    changed_files: 1,
    head: { ref: 'content/demo', sha: HEAD, repo: { full_name: REPO } },
    base: { ref: 'lane/content', sha: 'base-1', repo: { full_name: REPO } },
    ...overrides,
  };
}

function botCommit(overrides: any = {}) {
  return {
    sha: HEAD,
    parents: [{}],
    commit: {
      message: `content(demo): 补充内容\n\nFeishu-Member-Id: ${AUTHOR.memberId}\nFeishu-Member-Name: ${AUTHOR.memberName}`,
      ...overrides,
    },
  };
}

function gateFixture(overrides: any = {}) {
  const pr = overrides.pr ?? botPr();
  const commits = overrides.commits ?? [botCommit()];
  const reviews = overrides.reviews ?? [];
  const comments = overrides.comments ?? [];
  const fetches: any[] = [];
  const github: any = {
    rest: {
      pulls: {
        get: async () => ({ data: structuredClone(pr) }),
        listCommits: () => {},
        listReviews: () => {},
      },
      issues: { listComments: () => {} },
    },
    paginate: async (endpoint: any) => {
      if (endpoint === github.rest.pulls.listCommits) return structuredClone(commits);
      if (endpoint === github.rest.pulls.listReviews) return structuredClone(reviews);
      if (endpoint === github.rest.issues.listComments) return structuredClone(comments);
      return [];
    },
  };
  const fetchImpl: any = async (url: string, init: any) => {
    fetches.push({ url, init });
    if (overrides.fetchImpl) return overrides.fetchImpl(url, init);
    return { status: 200, json: async () => [{ id: 55, login: 'reviewer' }] };
  };
  const context: any = {
    repo: { owner: 'mmw-devs', repo: 'mmw-review-system' },
    eventName: 'pull_request_review',
    payload: { pull_request: structuredClone(pr) },
  };
  return {
    pr,
    fetches,
    run: () => evaluateReviewGate({
      github,
      context,
      teamToken: overrides.teamToken ?? 'team-secret',
      fetchImpl,
    }),
  };
}

test('机器人内容 PR：另一飞书成员的当前提交批准通过，review 与评论重复记录只算一次', async () => {
  const reviewRecord = { body: reviewMarker(), user: { login: BOT, type: 'Bot' } };
  const commentRecord = { body: reviewMarker(), user: { login: BOT, type: 'Bot' } };
  const result = await gateFixture({ reviews: [reviewRecord], comments: [commentRecord] }).run();
  assert.equal(result.skipped, false);
  assert.equal(result.state, 'success');
  assert.equal(result.headSha, HEAD);
});

test('机器人 PR：提交人自己批准、请求修改和旧提交批准都不算通过', async () => {
  const self = await gateFixture({
    reviews: [{ body: reviewMarker({ reviewerId: AUTHOR.memberId }), user: { login: BOT, type: 'Bot' } }],
  }).run();
  assert.equal(self.state, 'failure');

  const requested = await gateFixture({
    reviews: [
      { body: reviewMarker({ eventId: 'evt-1', createdAt: '2026-01-01T00:00:00Z' }), user: { login: BOT, type: 'Bot' } },
      { body: reviewMarker({ eventId: 'evt-2', verdict: 'request_changes', createdAt: '2026-01-02T00:00:00Z' }), user: { login: BOT, type: 'Bot' } },
    ],
  }).run();
  assert.equal(requested.state, 'failure');
  assert.match(requested.description, /请求修改/);

  const old = await gateFixture({
    reviews: [{ body: reviewMarker({ headSha: OLD_HEAD }), user: { login: BOT, type: 'Bot' } }],
  }).run();
  assert.equal(old.state, 'failure');
});

test('机器人 PR：身份尾注不一致、缺少身份标识或非机器人来源的审核记录都不通过', async () => {
  const badTrailer = await gateFixture({
    commits: [botCommit({ message: `内容\n\nFeishu-Member-Id: other\nFeishu-Member-Name: ${AUTHOR.memberName}` })],
    reviews: [{ body: reviewMarker(), user: { login: BOT, type: 'Bot' } }],
  }).run();
  assert.equal(badTrailer.state, 'failure');

  const missingIdentity = await gateFixture({
    pr: botPr({ body: '## 改了什么\n补充。\n## 来源与授权\n授权。' }),
    reviews: [{ body: reviewMarker(), user: { login: BOT, type: 'Bot' } }],
  }).run();
  assert.equal(missingIdentity.state, 'failure');

  const humanAuthored = await gateFixture({
    reviews: [{ body: reviewMarker(), user: { login: 'someone', type: 'User' } }],
  }).run();
  assert.equal(humanAuthored.state, 'failure');
});

test('机器人 PR 合并提交不要求身份尾注', async () => {
  const mergeCommit = {
    sha: HEAD,
    parents: [{}, {}],
    commit: { message: 'Merge branch content/other\n' },
  };
  const result = await gateFixture({
    commits: [botCommit(), mergeCommit],
    reviews: [{ body: reviewMarker(), user: { login: BOT, type: 'Bot' } }],
  }).run();
  assert.equal(result.state, 'success');
});

test('人工内容 PR 仍按当前提交上的 review-team GitHub 批准判断，并保留非 lane/content 跳过', async () => {
  const humanPr = botPr({
    user: { id: 42, login: 'author', type: 'User' },
    body: '## 改了什么\n补充。\n## 来源与授权\n授权。',
  });
  const review = {
    state: 'APPROVED',
    commit_id: HEAD,
    submitted_at: '2026-01-01T00:00:00Z',
    user: { id: 55, login: 'reviewer', type: 'User' },
  };
  const approvedFixture = gateFixture({ pr: humanPr, reviews: [review] });
  const approved = await approvedFixture.run();
  assert.equal(approved.state, 'success');
  assert.match(approvedFixture.fetches[0].url, /\/teams\/review-team\/members/);

  const nonmember = await gateFixture({
    pr: humanPr,
    reviews: [review],
    fetchImpl: async () => ({ status: 200, json: async () => [] }),
  }).run();
  assert.equal(nonmember.state, 'failure');

  const devPr = botPr({
    base: { ref: 'lane/dev', sha: 'base-1', repo: { full_name: REPO } },
    head: { ref: 'feat/demo', sha: HEAD, repo: { full_name: REPO } },
  });
  const skipped = await gateFixture({ pr: devPr }).run();
  assert.equal(skipped.skipped, true);
});

function policyFixture(overrides: any = {}) {
  const pr = overrides.pr ?? botPr();
  const files = overrides.files ?? [{ filename: 'content/demo.md', status: 'modified' }];
  const comments: any[] = [];
  const updates: any[] = [];
  const failures: string[] = [];
  const infos: string[] = [];
  const github: any = {
    rest: {
      pulls: {
        get: async () => ({ data: structuredClone(pr) }),
        listFiles: () => {},
        listCommits: () => {},
        update: async (input: any) => {
          updates.push(input);
          return { data: {} };
        },
      },
      issues: {
        listComments: () => {},
        createComment: async (input: any) => {
          comments.push(input);
          return { data: {} };
        },
        updateComment: async () => ({ data: {} }),
        deleteComment: async () => ({ data: {} }),
      },
    },
    paginate: async (endpoint: any) => {
      if (endpoint === github.rest.issues.listComments) return [];
      if (endpoint === github.rest.pulls.listCommits) return overrides.commits ?? [botCommit()];
      if (endpoint === github.rest.pulls.listFiles) return files;
      return [];
    },
  };
  const fetchImpl: any = async (url: string) => {
    if (overrides.fetchImpl) return overrides.fetchImpl(url);
    return { status: 200, json: async () => [] };
  };
  const context: any = {
    repo: { owner: 'mmw-devs', repo: 'mmw-review-system' },
    eventName: 'pull_request_target',
    payload: { pull_request: structuredClone(pr) },
  };
  return {
    comments,
    updates,
    failures,
    run: () => enforceBranchPolicy({
      github,
      context,
      core: {
        setFailed: (value: string) => failures.push(value),
        info: (value: string) => infos.push(value),
        warning: () => {},
      } as any,
      teamToken: 'team-secret',
      fetchImpl,
    }),
  };
}

test('branch-policy：机器人内容 PR 走最小允许名单，不查团队；机器人开发 PR 自动关闭', async () => {
  const allowed = policyFixture();
  const result = await allowed.run();
  assert.equal(result.allowed, true);
  assert.equal(result.outcome, 'allowed');
  assert.equal(allowed.updates.length, 0);

  const devPr = botPr({
    head: { ref: 'feat/demo', sha: HEAD, repo: { full_name: REPO } },
    base: { ref: 'lane/dev', sha: 'base-1', repo: { full_name: REPO } },
  });
  const dev = policyFixture({
    pr: devPr,
    files: [{ filename: 'src/demo.ts', status: 'modified' }],
  });
  const rejected = await dev.run();
  assert.equal(rejected.outcome, 'closed');
  assert.equal(dev.updates.length, 1);
});

test('branch-policy：机器人内容 PR 缺少身份标识或提交尾注不一致时关闭', async () => {
  const missingIdentity = policyFixture({
    pr: botPr({ body: '## 改了什么\n补充。\n## 来源与授权\n授权。' }),
  });
  assert.equal((await missingIdentity.run()).outcome, 'closed');
  assert.equal(missingIdentity.updates.length, 1);

  const badTrailer = policyFixture({
    commits: [botCommit({ message: '补充\n\nFeishu-Member-Id: other\nFeishu-Member-Name: 张三' })],
  });
  assert.equal((await badTrailer.run()).outcome, 'closed');
  assert.equal(badTrailer.updates.length, 1);
});
