import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import syncProject = require('../src/github/project-status');

test('源码和 Actions 入口保留直接调用的函数导出', () => {
  assert.equal(typeof syncProject, 'function');
  assert.equal(typeof require('../.github/scripts/project-status.js'), 'function');
});

test('工作流直接加载编译产物，能够同步待审、待晋级、完成和阻塞状态', async () => {
  const workspace = path.resolve(__dirname, '..');
  const entry = path.join(workspace, '.github/scripts/project-status.js');
  const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
  const expectedStatuses = ['0311ce73', '9261bb51', 'c19850c2', '468704f4'];
  const actualStatuses: string[] = [];
  let scriptCount = 0;

  // 执行真实工作流中的脚本，GitHub API 全部模拟，不读取凭据或写入看板。
  for (const filename of ['project-sync.yml', 'promote.yml']) {
    const workflow = readFileSync(path.join(workspace, '.github/workflows', filename), 'utf8');
    const scripts = workflow.matchAll(/^          script: \|\r?\n((?: {12}[^\r\n]*(?:\r?\n|$))+)/gm);
    for (const match of scripts) {
      const script = match[1]!.replace(/^ {12}/gm, '');
      const run = new AsyncFunction('require', 'process', 'github', 'context', 'core', script);
      const github = {
        async graphql(query: string, variables: { optionId?: string; fieldId?: string }) {
          if (query.includes('query(')) {
            return {
              node: {
                items: {
                  nodes: [{ id: 'item-id', content: { id: 'pr-id' } }],
                  pageInfo: { hasNextPage: false, endCursor: null },
                },
              },
            };
          }
          if (variables.fieldId === 'PVTSSF_lADOEZ3OY84BuctQzhshKD4') {
            assert.equal(typeof variables.optionId, 'string');
            actualStatuses.push(variables.optionId!);
          }
          return { updateProjectV2ItemFieldValue: { projectV2Item: { id: 'item-id' } } };
        },
      };
      await run(
        (requestedPath: string) => {
          assert.equal(requestedPath, `${workspace}/.github/scripts/project-status.js`);
          return require(entry);
        },
        { env: { GITHUB_WORKSPACE: workspace } },
        github,
        {
          eventName: 'pull_request_target',
          payload: {
            action: 'opened',
            pull_request: {
              number: 21, node_id: 'pr-id', state: 'open', draft: false,
              merged: false, base: { ref: 'lane/dev' },
            },
          },
        },
        { info() {} },
      );
      scriptCount++;
    }
  }

  assert.equal(scriptCount, 4);
  assert.deepEqual(actualStatuses, expectedStatuses);
});

test('迁移表与规范第 8 节的人读表格一致', () => {
  const workspace = path.resolve(__dirname, '..');
  const doc = readFileSync(path.join(workspace, 'docs/board-card-spec.md'), 'utf8');
  const start = doc.indexOf('<!-- status-transitions:start -->');
  const end = doc.indexOf('<!-- status-transitions:end -->');
  assert.ok(start >= 0 && end > start, '规范第 8 节缺少状态迁移表标记');

  const section = doc.slice(start, end);
  const rows = [...section.matchAll(/^\|\s*`([^`]+)`\s*\|\s*(\S+)\s*\|$/gm)];
  assert.ok(rows.length > 0, '状态迁移表为空');
  const docMap = Object.fromEntries(rows.map(([, event, label]) => [event, label]));

  const transitions = require('../src/github/project-status').transitions as Record<string, string>;
  const labels = require('../src/github/project-status').statusLabels as Record<string, string>;
  const keyByLabel = Object.fromEntries(Object.entries(labels).map(([key, label]) => [label, key]));
  const expected = Object.fromEntries(
    Object.entries(transitions).map(([event, key]) => [event, labels[key]]),
  );

  assert.deepEqual(docMap, expected, 'TRANSITIONS 与规范第 8 节的表格不一致');
  assert.ok(Object.keys(keyByLabel).length > 0);
});

test('状态迁移覆盖指派、取消和关闭分支', async () => {
  const syncProject = require('../src/github/project-status');
  const statuses: string[] = [];
  const github = {
    async graphql(query: string, variables: { optionId?: string; fieldId?: string }) {
      if (query.includes('query(')) {
        return {
          node: {
            items: {
              nodes: [{ id: 'item-id', content: { id: 'subject-id' } }],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          },
        };
      }
      if (variables.fieldId === 'PVTSSF_lADOEZ3OY84BuctQzhshKD4') statuses.push(variables.optionId!);
      return {};
    },
  };
  const core = { info() {} };
  const repo = { owner: 'mmw-devs', repo: 'mmw-review-system' };
  const pr = { number: 9, state: 'open', node_id: 'subject-id', merged: false, base: { ref: 'lane/dev' } };

  await syncProject({
    github,
    context: { repo, eventName: 'issues', payload: { action: 'assigned', issue: { number: 1, state: 'open', node_id: 'subject-id', assignees: [{ id: 1 }] } } } as any,
    core,
  });
  await syncProject({
    github,
    context: { repo, eventName: 'issues', payload: { action: 'closed', issue: { number: 1, state: 'closed', node_id: 'subject-id', state_reason: 'not_planned', assignees: [] } } } as any,
    core,
  });
  await syncProject({
    github,
    context: { repo, eventName: 'pull_request_target', payload: { action: 'closed', pull_request: { ...pr, merged: true } } } as any,
    core,
  });
  await syncProject({
    github,
    context: { repo, eventName: 'pull_request_target', payload: { action: 'closed', pull_request: { ...pr, merged: false } } } as any,
    core,
  });

  assert.deepEqual(statuses, ['0b376197', '6a9177a0', '9261bb51', '6a9177a0']);
});
