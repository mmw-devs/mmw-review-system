import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const workflow = (name: string) => readFileSync(
  resolve(process.cwd(), '.github/workflows', name),
  'utf8',
);

test('review-gate 只把判定写入必需提交状态，不以 job 失败表达判定', () => {
  const source = workflow('review-gate.yml');
  assert.match(source, /statuses: write/);
  assert.match(source, /context: 'review-gate'/);
  assert.match(source, /writeStatus\(result\.headSha, result\.state, result\.description\)/);
  assert.match(source, /writeStatus\(eventHeadSha, 'failure'/);
  assert.doesNotMatch(source, /core\.setFailed/);
  assert.doesNotMatch(source, /^\s{2}review-gate:\s*$/mu);
});

test('branch-policy 只把判定写入必需提交状态，job 名不与必需检查同名', () => {
  const source = workflow('branch-policy.yml');
  assert.match(source, /statuses: write/);
  assert.match(source, /context: 'branch-policy'/);
  assert.match(source, /writeStatus\(result\.headSha, result\.state, result\.description\)/);
  assert.match(source, /writeStatus\(eventHeadSha, 'failure'/);
  assert.match(source, /^  branch-policy-worker:\s*$/mu);
  assert.doesNotMatch(source, /^\s{2}branch-policy:\s*$/mu);
  assert.doesNotMatch(source, /core\.setFailed/);
});
