import type {
  Branch,
  Context,
  Core,
  GithubClient,
  OpenPullRequest,
  RepositoryInfo,
} from './types';

const DAY_MS = 24 * 60 * 60 * 1000;
const SHORT_BRANCH_PREFIXES = ['feat/', 'fix/', 'chore/', 'agent/', 'content/'];
const COMMIT_SHA = /^[0-9a-f]{40}$/i;
const DELETE_REF = `mutation DeleteStaleBranch($input: UpdateRefsInput!) {
  updateRefs(input: $input) { clientMutationId }
}`;

function isCleanupBranch(branch: Branch | undefined, defaultBranch: string): boolean {
  return typeof branch?.name === 'string' && branch.name.length > 0
    && branch.name !== defaultBranch && branch.protected === false
    && !branch.name.startsWith('lane/')
    && SHORT_BRANCH_PREFIXES.some((prefix) => branch.name.startsWith(prefix));
}

export interface SelectStaleBranchesOptions {
  branches: Branch[];
  openPullRequests?: OpenPullRequest[];
  defaultBranch?: string;
  now?: number;
  staleDays?: number;
}

export function selectStaleBranches({
  branches,
  openPullRequests = [],
  defaultBranch = 'main',
  now = Date.now(),
  staleDays = 30,
}: SelectStaleBranchesOptions): string[] {
  const openHeads = new Set(
    openPullRequests
      .map((pullRequest) => pullRequest?.head?.ref)
      .filter((ref): ref is string => typeof ref === 'string' && ref.length > 0),
  );
  return branches
    .filter((branch) => {
      if (!isCleanupBranch(branch, defaultBranch)) return false;
      if (openHeads.has(branch.name)) return false;
      const lastCommit = Date.parse(branch.lastCommitAt ?? '');
      if (!Number.isFinite(lastCommit)) return false;
      return now - lastCommit >= staleDays * DAY_MS;
    })
    .map((branch) => branch.name);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface EnrichedBranch extends Branch {
  commit: { sha: string };
  lastCommitAt?: string;
}

interface DeleteRefResult {
  updateRefs?: { clientMutationId?: string } | null;
}

export interface CleanupStaleBranchesOptions {
  github: GithubClient;
  context: Context;
  core: Core;
  staleDays?: number;
  dryRun?: boolean;
  now?: number;
}

export interface CleanupStaleBranchesResult {
  candidates: string[];
  deleted: string[];
  skipped: string[];
}

/**
 * 清理过期短分支，返回候选、已删除和跳过的分支名。
 * 删除前复核当前状态；beforeOid 保证复核后的并发推送不会被无条件删除。
 * PR 查询与删除并非同一事务，不能保证阻止查询后刚创建的 PR。
 */
export async function cleanupStaleBranches({
  github,
  context,
  core,
  staleDays = 30,
  dryRun = true,
  now = Date.now(),
}: CleanupStaleBranchesOptions): Promise<CleanupStaleBranchesResult> {
  if (!Number.isInteger(staleDays) || staleDays < 7 || staleDays > 365) {
    throw new Error('stale_days 必须是 7 到 365 之间的整数。');
  }
  if (typeof dryRun !== 'boolean' || !Number.isFinite(now)) {
    throw new Error('清理参数无效：dryRun 必须是布尔值，now 必须是有效时间。');
  }
  const { owner, repo } = context.repo;
  let repository!: RepositoryInfo;
  let branches!: Branch[];
  let openPullRequests!: OpenPullRequest[];
  const validatePullRequests = (value: unknown): value is OpenPullRequest[] => Array.isArray(value)
    && value.every((pr) => typeof pr?.head?.ref === 'string' && pr.head.ref.length > 0);
  try {
    const response = await github.rest.repos.get({ owner, repo });
    repository = response.data;
    if (typeof repository?.node_id !== 'string' || !repository.node_id
      || typeof repository.default_branch !== 'string' || !repository.default_branch) {
      throw new Error('仓库标识或默认分支缺失。');
    }
    [branches, openPullRequests] = await Promise.all([
      github.paginate<Branch>(github.rest.repos.listBranches, { owner, repo, per_page: 100 }),
      github.paginate<OpenPullRequest>(github.rest.pulls.list, { owner, repo, state: 'open', per_page: 100 }),
    ]);
    if (!Array.isArray(branches) || !validatePullRequests(openPullRequests)) {
      throw new Error('分支或 PR 列表格式异常。');
    }
  } catch (error) {
    throw new Error(`无法确认仓库、分支或 PR 状态，清理已停止：${errorMessage(error)}`);
  }

  const skipped: string[] = [];
  const skip = (name: string, reason: string): void => {
    skipped.push(name);
    core.warning(`跳过 ${name}：${reason}`);
  };
  const enriched: EnrichedBranch[] = [];
  const openHeads = new Set(openPullRequests.map((pr) => pr.head!.ref!));
  for (const branch of branches) {
    if (!isCleanupBranch(branch, repository.default_branch) || openHeads.has(branch.name)) continue;
    const sha = branch.commit?.sha;
    if (!sha || !COMMIT_SHA.test(sha)) {
      skip(branch.name, '无法确认候选提交 SHA。');
      continue;
    }
    try {
      const { data } = await github.rest.repos.getCommit({ owner, repo, ref: sha });
      enriched.push({
        ...branch,
        commit: { sha },
        lastCommitAt: data.commit?.committer?.date ?? data.commit?.author?.date,
      });
    } catch (error) {
      skip(branch.name, `无法读取最后提交时间（${errorMessage(error)}）。`);
    }
  }
  const candidates = selectStaleBranches({
    branches: enriched,
    openPullRequests,
    defaultBranch: repository.default_branch,
    now,
    staleDays,
  });
  const snapshots = new Map(enriched.map((branch) => [branch.name, branch]));
  const deleted: string[] = [];
  for (const name of candidates) {
    const snapshot = snapshots.get(name);
    if (!snapshot) {
      skip(name, '候选分支状态缺失。');
      continue;
    }
    const expectedSha = snapshot.commit.sha;
    try {
      const { data: current } = await github.rest.repos.getBranch({ owner, repo, branch: name });
      if (current?.name !== name || current.protected !== false
        || !COMMIT_SHA.test(current.commit?.sha ?? '') || current.commit?.sha !== expectedSha) {
        skip(name, '分支已更新、受保护或当前状态无法确认。');
        continue;
      }
      const currentPullRequests = await github.paginate<OpenPullRequest>(github.rest.pulls.list, {
        owner, repo, state: 'open', head: `${owner}:${name}`, per_page: 100,
      });
      if (!validatePullRequests(currentPullRequests)) {
        skip(name, '最新 PR 列表格式异常。');
        continue;
      }
      if (currentPullRequests.length) {
        skip(name, '已有 open PR。');
        continue;
      }
      if (dryRun) {
        core.info(`[dry-run] 将删除：${name}`);
        continue;
      }

      // GitHub 原子检查 beforeOid；不匹配时拒绝删除，不降级到无条件删除。
      const clientMutationId = `branch-cleanup:${name}:${expectedSha}`;
      const result = await github.graphql<DeleteRefResult>(DELETE_REF, {
        input: {
          repositoryId: repository.node_id,
          clientMutationId,
          refUpdates: [{
            name: `refs/heads/${name}`,
            beforeOid: expectedSha,
            afterOid: '0'.repeat(40),
            force: false,
          }],
        },
      });
      if (result?.updateRefs?.clientMutationId !== clientMutationId) {
        throw new Error('条件删除未返回可确认的成功结果。');
      }
      deleted.push(name);
      core.info(`已删除：${name}`);
    } catch (error) {
      skip(name, `复核或条件删除失败（${errorMessage(error)}）。`);
    }
  }
  return { candidates, deleted, skipped };
}
