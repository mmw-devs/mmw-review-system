import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanupStaleBranches, selectStaleBranches } from '../src/github/branch-cleanup';
import type { Branch, OpenPullRequest } from '../src/github/types';

const now = Date.parse('2026-12-04T00:00:00Z');
const daysAgo = (days: number): string => new Date(now - days * 24 * 60 * 60 * 1000).toISOString();

test('只选择超过期限、无 open PR、非 lane、未受保护且属于短分支前缀的分支', () => {
  const branches: Branch[] = [
    { name: 'main', protected: true, lastCommitAt: daysAgo(365) },
    { name: 'lane/dev', protected: true, lastCommitAt: daysAgo(365) },
    { name: 'lane/old', protected: false, lastCommitAt: daysAgo(365) },
    { name: 'fix/protected', protected: true, lastCommitAt: daysAgo(365) },
    { name: 'fix/open-pr', protected: false, lastCommitAt: daysAgo(365) },
    { name: 'fix/stale', protected: false, lastCommitAt: daysAgo(31) },
    { name: 'fix/recent', protected: false, lastCommitAt: daysAgo(3) },
    { name: 'fix/bad-date', protected: false, lastCommitAt: 'not-a-date' },
    { name: 'release/old', protected: false, lastCommitAt: daysAgo(365) },
    { name: '', protected: false, lastCommitAt: daysAgo(365) },
  ];
  const openPullRequests: OpenPullRequest[] = [{ head: { ref: 'fix/open-pr' } }];
  const selected = selectStaleBranches({
    branches,
    openPullRequests,
    defaultBranch: 'main',
    now,
    staleDays: 30,
  });
  assert.deepEqual(selected, ['fix/stale']);
});

test('刚好达到期限的旧分支会被选中，未达到期限的不会', () => {
  assert.deepEqual(selectStaleBranches({
    branches: [
      { name: 'fix/exact', protected: false, lastCommitAt: daysAgo(30) },
      { name: 'fix/near', protected: false, lastCommitAt: daysAgo(29) },
    ],
    now,
    staleDays: 30,
  }), ['fix/exact']);
});

const branchName = 'fix/stale';
const oldSha = '1'.repeat(40);
const newSha = '2'.repeat(40);

// 所有 API 都是本地模拟，不读取凭据，也不调用 GitHub。
function createHarness(options: any = {}) {
  const {
    failAt,
    afterCommitRead = () => {},
    beforeBranchRead = () => {},
    beforeFreshPrRead = () => {},
    beforeDelete = () => {},
    metadata = { node_id: 'repository-node-id', default_branch: 'main' },
    freshPullRequests,
    mutationResponse,
  } = options;
  const live = { sha: oldSha, protected: false, hasOpenPr: false };
  const calls: string[] = [];
  const mutations: any[] = [];
  const deleted: string[] = [];
  const warnings: string[] = [];
  const fail = (step: string): void => {
    calls.push(step);
    if (failAt === step) throw new Error('模拟 API 查询失败');
  };
  const github: any = {
    rest: {
      repos: {
        async get() {
          fail('repository');
          return { data: metadata };
        },
        listBranches() {},
        async getCommit({ ref }: { ref: string }) {
          fail('commit');
          assert.equal(ref, oldSha);
          afterCommitRead(live);
          return { data: { commit: { committer: { date: daysAgo(31) } } } };
        },
        async getBranch({ branch }: { branch: string }) {
          fail('fresh-branch');
          assert.equal(branch, branchName);
          beforeBranchRead(live);
          return { data: { name: branchName, protected: live.protected, commit: { sha: live.sha } } };
        },
      },
      pulls: { list() {} },
      git: {
        async deleteRef() {
          calls.push('unconditional-delete');
          throw new Error('测试禁止无条件删除');
        },
      },
    },
    async paginate(method: any, parameters: any) {
      assert.equal(parameters.per_page, 100);
      if (method === github.rest.repos.listBranches) {
        fail('branches');
        return [{ name: branchName, protected: false, commit: { sha: oldSha } }];
      }
      assert.equal(method, github.rest.pulls.list);
      assert.equal(parameters.state, 'open');
      if (!parameters.head) {
        fail('snapshot-prs');
        return [];
      }
      fail('fresh-prs');
      assert.equal(parameters.head, `mmw-devs:${branchName}`);
      beforeFreshPrRead(live);
      if (freshPullRequests !== undefined) return freshPullRequests;
      return live.hasOpenPr ? [{ head: { ref: branchName } }] : [];
    },
    async graphql(query: string, variables: any) {
      fail('conditional-delete');
      assert.match(query, /updateRefs\(input: \$input\)/);
      mutations.push(variables.input);
      beforeDelete(live);
      const update = variables.input.refUpdates[0];
      if (live.sha !== update.beforeOid) throw new Error('候选 SHA 与当前分支不匹配');
      if (mutationResponse !== undefined) return mutationResponse;
      deleted.push(branchName);
      return { updateRefs: { clientMutationId: variables.input.clientMutationId } };
    },
  };
  const core: any = { warning: (value: string) => warnings.push(value), info() {} };
  const run = (runOptions: any = {}) => cleanupStaleBranches({
    github,
    context: { repo: { owner: 'mmw-devs', repo: 'mmw-review-system' } } as any,
    core,
    now,
    dryRun: false,
    ...runOptions,
  });
  return { live, calls, mutations, deleted, warnings, run };
}

test('正常清理先复核分支与最新 PR，再按候选 SHA 条件删除', async () => {
  const harness = createHarness();
  assert.deepEqual(await harness.run(), { candidates: [branchName], deleted: [branchName], skipped: [] });
  assert.deepEqual(harness.calls, [
    'repository', 'branches', 'snapshot-prs', 'commit', 'fresh-branch', 'fresh-prs', 'conditional-delete',
  ]);
  assert.equal(harness.mutations.length, 1);
  assert.deepEqual(harness.mutations[0], {
    repositoryId: 'repository-node-id',
    clientMutationId: `branch-cleanup:${branchName}:${oldSha}`,
    refUpdates: [{
      name: `refs/heads/${branchName}`,
      beforeOid: oldSha,
      afterOid: '0'.repeat(40),
      force: false,
    }],
  });
});

test('快照后推送新提交，跳过已恢复活动的分支', async () => {
  const harness = createHarness({ afterCommitRead: (live: any) => { live.sha = newSha; } });
  assert.deepEqual(await harness.run(), { candidates: [branchName], deleted: [], skipped: [branchName] });
  assert.equal(harness.mutations.length, 0);
  assert.deepEqual(harness.deleted, []);
});

test('快照后新建 PR，最新查询发现后跳过分支', async () => {
  const harness = createHarness({ beforeFreshPrRead: (live: any) => { live.hasOpenPr = true; } });
  assert.deepEqual(await harness.run(), { candidates: [branchName], deleted: [], skipped: [branchName] });
  assert.equal(harness.mutations.length, 0);
});

test('快照后分支启用保护，跳过删除', async () => {
  const harness = createHarness({ beforeBranchRead: (live: any) => { live.protected = true; } });
  assert.deepEqual(await harness.run(), { candidates: [branchName], deleted: [], skipped: [branchName] });
  assert.equal(harness.mutations.length, 0);
});

test('复核后临门推送由 beforeOid 拒绝，且不降级为无条件删除', async () => {
  const harness = createHarness({ beforeDelete: (live: any) => { live.sha = newSha; } });
  assert.deepEqual(await harness.run(), { candidates: [branchName], deleted: [], skipped: [branchName] });
  assert.equal(harness.mutations.length, 1);
  assert.equal(harness.mutations[0].refUpdates[0].beforeOid, oldSha);
  assert.deepEqual(harness.deleted, []);
  assert.ok(!harness.calls.includes('unconditional-delete'));
});

test('默认只预览，并复核当前状态，不调用删除接口', async () => {
  const harness = createHarness();
  assert.deepEqual(await harness.run({ dryRun: undefined }), {
    candidates: [branchName], deleted: [], skipped: [],
  });
  assert.ok(harness.calls.includes('fresh-prs'));
  assert.equal(harness.mutations.length, 0);
  assert.deepEqual(harness.deleted, []);
});

for (const step of ['fresh-branch', 'fresh-prs', 'conditional-delete']) {
  test(`${step} 接口失败时跳过，且不调用无条件删除`, async () => {
    const harness = createHarness({ failAt: step });
    assert.deepEqual(await harness.run(), { candidates: [branchName], deleted: [], skipped: [branchName] });
    assert.deepEqual(harness.deleted, []);
    assert.ok(!harness.calls.includes('unconditional-delete'));
    assert.equal(harness.warnings.length, 1);
  });
}

for (const step of ['repository', 'branches', 'snapshot-prs']) {
  test(`${step} 初始查询失败时停止全部清理`, async () => {
    const harness = createHarness({ failAt: step });
    await assert.rejects(harness.run(), /无法确认仓库、分支或 PR 状态，清理已停止/);
    assert.equal(harness.mutations.length, 0);
    assert.deepEqual(harness.deleted, []);
  });
}

test('无法读取候选提交时间时跳过，不进入删除流程', async () => {
  const harness = createHarness({ failAt: 'commit' });
  assert.deepEqual(await harness.run(), { candidates: [], deleted: [], skipped: [branchName] });
  assert.ok(!harness.calls.includes('fresh-branch'));
  assert.equal(harness.mutations.length, 0);
});

test('最新 PR 返回异常结构时跳过，不能把未知当作没有 PR', async () => {
  const harness = createHarness({ freshPullRequests: [{}] });
  assert.deepEqual(await harness.run(), { candidates: [branchName], deleted: [], skipped: [branchName] });
  assert.equal(harness.mutations.length, 0);
});

test('缺少可信仓库标识时停止全部清理', async () => {
  const harness = createHarness({ metadata: { default_branch: 'main' } });
  await assert.rejects(harness.run(), /仓库标识或默认分支缺失/);
  assert.equal(harness.mutations.length, 0);
});

test('GraphQL 未返回可确认成功结果时不报告删除成功', async () => {
  const harness = createHarness({ mutationResponse: { updateRefs: null } });
  assert.deepEqual(await harness.run(), { candidates: [branchName], deleted: [], skipped: [branchName] });
  assert.equal(harness.mutations.length, 1);
  assert.equal(harness.warnings.length, 1);
});
