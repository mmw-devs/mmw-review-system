import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const WORKSPACE = path.resolve(__dirname, '..');
const PROMOTE_WORKFLOW = path.join(WORKSPACE, '.github/workflows/promote.yml');

function promoteScript(): string {
  const workflow = readFileSync(PROMOTE_WORKFLOW, 'utf8');
  const stepStart = workflow.indexOf('      - name: Promote the lane into main');
  assert.ok(stepStart >= 0, 'promote.yml 缺少推进步骤');
  const runStart = workflow.indexOf('        run: |\n', stepStart);
  assert.ok(runStart >= 0, 'promote.yml 推进步骤缺少 run 脚本');
  const lines = workflow.slice(runStart + '        run: |\n'.length).split('\n');
  const script: string[] = [];
  for (const line of lines) {
    if (!line.startsWith('          ')) break;
    script.push(line.slice(10));
  }
  return script.join('\n');
}

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' });
}

function write(cwd: string, relativePath: string, content: string): void {
  const target = path.join(cwd, relativePath);
  mkdirSync(path.dirname(target), { recursive: true });
  writeFileSync(target, content);
}

function setupRepository(root: string): { origin: string; mainWorkflow: string } {
  const origin = path.join(root, 'origin.git');
  const seed = path.join(root, 'seed');
  mkdirSync(seed);
  git(root, ['init', '--bare', '--initial-branch=main', origin]);
  git(seed, ['init', '--initial-branch=main']);
  git(seed, ['config', 'user.name', 'Test User']);
  git(seed, ['config', 'user.email', 'test@example.com']);

  const mainWorkflow = 'name: main-only-workflow\n';
  write(seed, '.github/workflows/promote.yml', mainWorkflow);
  write(seed, 'src/main-only.ts', 'export const mainOnly = true;\n');
  write(seed, 'content/README.md', 'main readme\n');
  write(seed, 'content/keep.json', '{"version":"main"}\n');
  write(seed, 'content/obsolete.json', '{"version":"obsolete"}\n');
  git(seed, ['add', '.']);
  git(seed, ['commit', '-m', 'main base']);
  git(seed, ['remote', 'add', 'origin', origin]);
  git(seed, ['push', '-u', 'origin', 'main']);

  git(seed, ['switch', '-c', 'lane/dev']);
  write(seed, 'src/dev-feature.ts', 'export const devFeature = true;\n');
  write(seed, 'content/keep.json', '{"version":"dev"}\n');
  git(seed, ['add', '.']);
  git(seed, ['commit', '-m', 'dev change']);
  git(seed, ['push', '-u', 'origin', 'lane/dev']);

  git(seed, ['switch', '-c', 'lane/content', 'main']);
  write(seed, '.github/workflows/promote.yml', 'name: content-branch-workflow\n');
  write(seed, 'src/content-branch-file.ts', 'export const leaked = true;\n');
  write(seed, 'content/keep.json', '{"version":"content"}\n');
  write(seed, 'content/guide.json', '{"version":"guide"}\n');
  unlinkSync(path.join(seed, 'content/obsolete.json'));
  git(seed, ['add', '-A']);
  git(seed, ['commit', '-m', 'content change']);
  git(seed, ['push', '-u', 'origin', 'lane/content']);

  return { origin, mainWorkflow };
}

function cloneMain(root: string, origin: string): string {
  const work = path.join(root, 'work');
  execFileSync('git', ['clone', '--branch', 'main', origin, work], { encoding: 'utf8' });
  return work;
}

function copyMainFile(origin: string, relativePath: string): string {
  return execFileSync('git', ['--git-dir', origin, 'show', `refs/heads/main:${relativePath}`], {
    encoding: 'utf8',
  });
}

function mainHasFile(origin: string, relativePath: string): boolean {
  try {
    execFileSync('git', ['--git-dir', origin, 'cat-file', '-e', `refs/heads/main:${relativePath}`]);
    return true;
  } catch {
    return false;
  }
}

function runPromote(work: string, lane: string): void {
  execFileSync('bash', ['-euo', 'pipefail', '-c', promoteScript()], {
    cwd: work,
    encoding: 'utf8',
    env: { ...process.env, LANE: lane },
  });
}

test('promote-main 把 lane/dev 整分支合并进 main', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'promote-dev-'));
  try {
    const { origin, mainWorkflow } = setupRepository(root);
    const work = cloneMain(root, origin);
    runPromote(work, 'lane/dev');

    assert.equal(copyMainFile(origin, '.github/workflows/promote.yml'), mainWorkflow);
    assert.equal(copyMainFile(origin, 'src/dev-feature.ts'), 'export const devFeature = true;\n');
    assert.equal(copyMainFile(origin, 'content/keep.json'), '{"version":"dev"}\n');
    const parents = git(origin, ['rev-list', '--parents', '-n', '1', 'refs/heads/main']).trim().split(' ');
    assert.equal(parents.length, 3, 'lane/dev 应以合并提交进入 main');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('promote-main 对 lane/content 只同步 content 目录并保留工程文件', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'promote-content-'));
  try {
    const { origin, mainWorkflow } = setupRepository(root);
    const work = cloneMain(root, origin);
    runPromote(work, 'lane/content');

    assert.equal(copyMainFile(origin, '.github/workflows/promote.yml'), mainWorkflow);
    assert.equal(copyMainFile(origin, 'src/main-only.ts'), 'export const mainOnly = true;\n');
    assert.equal(mainHasFile(origin, 'src/content-branch-file.ts'), false);
    assert.equal(copyMainFile(origin, 'content/keep.json'), '{"version":"content"}\n');
    assert.equal(copyMainFile(origin, 'content/guide.json'), '{"version":"guide"}\n');
    assert.equal(mainHasFile(origin, 'content/obsolete.json'), false);
    const parents = git(origin, ['rev-list', '--parents', '-n', '1', 'refs/heads/main']).trim().split(' ');
    assert.equal(parents.length, 2, 'lane/content 不应整分支合并进 main');
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test('promote-main 在 content 无变化时不产生空提交', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'promote-noop-'));
  try {
    const { origin } = setupRepository(root);
    const work = cloneMain(root, origin);
    runPromote(work, 'lane/content');
    const before = git(origin, ['rev-parse', 'refs/heads/main']).trim();
    runPromote(work, 'lane/content');
    const after = git(origin, ['rev-parse', 'refs/heads/main']).trim();
    assert.equal(after, before);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
