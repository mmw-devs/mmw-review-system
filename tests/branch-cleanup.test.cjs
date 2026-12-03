'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { selectStaleBranches } = require('../.github/scripts/branch-cleanup.js');

const now = Date.parse('2026-12-04T00:00:00Z');
const daysAgo = (days) => new Date(now - days * 24 * 60 * 60 * 1000).toISOString();

test('只选择超过期限、无 open PR、非 lane、未受保护且属于短分支前缀的分支', () => {
  const branches = [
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
  const selected = selectStaleBranches({
    branches,
    openPullRequests: [{ head: { ref: 'fix/open-pr' } }],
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
