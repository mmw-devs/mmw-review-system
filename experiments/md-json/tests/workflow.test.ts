import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { parseDocument } from 'yaml';

test('独立工作流连接同一验证入口，只读运行且仅上传实验输出', async () => {
  const source = await readFile(new URL('../../../.github/workflows/md-json-experiment.yml', import.meta.url), 'utf8');
  const document = parseDocument(source, { uniqueKeys: true, version: '1.2' });
  assert.deepEqual(document.errors, []);
  const workflow = document.toJS();
  assert.deepEqual(workflow.permissions, { contents: 'read' });
  assert.ok(workflow.on.pull_request.branches.includes('lane/dev'));
  assert.ok(!('pull_request_target' in workflow.on));
  assert.ok(!source.includes('secrets.'));
  const job = workflow.jobs.experiment;
  assert.equal(job.defaults.run['working-directory'], 'experiments/md-json');
  const steps = job.steps as Array<Record<string, unknown>>;
  assert.ok(steps.some(step => step.run === 'npm run check'));
  assert.ok(steps.some(step => step.run === 'npm run bench'));
  const upload = steps.find(step => String(step.uses).startsWith('actions/upload-artifact@'));
  assert.ok(upload);
  const options = upload.with as Record<string, unknown>;
  assert.equal(options.path, 'experiments/md-json/dist/');
  assert.equal(options['if-no-files-found'], 'error');
});
