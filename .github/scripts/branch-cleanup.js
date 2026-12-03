'use strict';

const DAY_MS = 24 * 60 * 60 * 1000;
const SHORT_BRANCH_PREFIXES = ['feat/', 'fix/', 'chore/', 'agent/', 'content/'];

function selectStaleBranches({
  branches,
  openPullRequests = [],
  defaultBranch = 'main',
  now = Date.now(),
  staleDays = 30,
}) {
  const openHeads = new Set(
    openPullRequests
      .map((pullRequest) => pullRequest?.head?.ref)
      .filter((ref) => typeof ref === 'string' && ref),
  );
  return branches
    .filter((branch) => {
      if (!branch || typeof branch.name !== 'string' || !branch.name) return false;
      if (branch.name === defaultBranch) return false;
      if (branch.protected) return false;
      if (branch.name.startsWith('lane/')) return false;
      if (!SHORT_BRANCH_PREFIXES.some((prefix) => branch.name.startsWith(prefix))) return false;
      if (openHeads.has(branch.name)) return false;
      const lastCommit = Date.parse(branch.lastCommitAt);
      if (!Number.isFinite(lastCommit)) return false;
      return now - lastCommit >= staleDays * DAY_MS;
    })
    .map((branch) => branch.name);
}

module.exports = { selectStaleBranches };
