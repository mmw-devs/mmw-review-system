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
