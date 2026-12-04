import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildUnit, loadCatalog, verifyArchive } from './bundle.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const inputRoot = path.join(root, 'fixtures');
const outputRoot = path.join(root, 'dist', 'packages');
const catalog = await loadCatalog(inputRoot);
const results = [];
for (const item of catalog.units) {
  const spec = { dutyId: catalog.dutyId, unitId: item.unitId, kind: item.kind };
  const first = await buildUnit({ inputRoot, outputRoot, source: item.source, spec });
  const repeat = await buildUnit({ inputRoot, outputRoot, source: item.source, spec });
  assert.equal(first.fingerprint, repeat.fingerprint);
  assert.equal(repeat.reused, true);
  const unpacked = await verifyArchive(first.archivePath, first.fingerprint);
  assert.equal(unpacked.unit.unitId, item.unitId);
  results.push({ ...first, artifactDirectory: path.relative(root, first.artifactDirectory), archivePath: path.relative(root, first.archivePath), repeatReused: repeat.reused, files: unpacked.files });
  console.log(`${item.unitId}: 业务 JSON 校验、ZIP 资源闭包和同版本复用通过 (${first.metrics.totalMs.toFixed(1)} ms)`);
}
const report = {
  format: 'md-json-experiment-report/1',
  environment: { node: process.version, platform: process.platform, architecture: process.arch },
  sourceCommit: process.env.GITHUB_SHA ?? null,
  scope: '合成样本、本地转换及归档验证；不含真实稿件、页面渲染或网络传输验收',
  results,
};
await mkdir(path.join(root, 'dist'), { recursive: true });
await writeFile(path.join(root, 'dist', 'verification.json'), `${JSON.stringify(report, null, 2)}\n`);
