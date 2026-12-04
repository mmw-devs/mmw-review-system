import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, join, resolve, sep } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { unzipSync, zipSync } from 'fflate';
import { buildUnit, verifyArchive, type BundleManifest } from '../src/bundle.ts';
import type { ConvertedUnit } from '../src/convert.ts';

const fixtureRoot = fileURLToPath(new URL('../fixtures/', import.meta.url));
const phaseSpec = { dutyId: 'demo-duty', unitId: 'p1', kind: 'phase' as const };

interface FixtureContext {
  root: string;
  inputRoot: string;
  outputRoot: string;
}

async function withFixture(run: (context: FixtureContext) => Promise<void>): Promise<void> {
  const root = await mkdtemp(join(tmpdir(), 'mmw-md-json-poc-'));
  const inputRoot = join(root, 'input');
  const outputRoot = join(root, 'output');
  try {
    await cp(fixtureRoot, inputRoot, { recursive: true });
    await mkdir(outputRoot);
    await run({ root, inputRoot, outputRoot });
  } finally {
    const target = resolve(root);
    const parent = resolve(tmpdir());
    if (!target.startsWith(`${parent}${sep}`) || !basename(target).startsWith('mmw-md-json-poc-')) {
      throw new Error('拒绝清理验证目录以外的路径');
    }
    await rm(target, { recursive: true, force: true });
  }
}

async function buildP1(context: FixtureContext) {
  return buildUnit({ ...context, source: 'p1.md', spec: phaseSpec });
}

async function changeImageReference(context: FixtureContext, reference: string): Promise<void> {
  const path = join(context.inputRoot, 'p1.md');
  const source = await readFile(path, 'utf8');
  await writeFile(path, source.replaceAll('assets/diagram.png', reference));
}

function addPngTextChunk(png: Buffer): Buffer {
  assert.equal(png.subarray(-8, -4).toString('ascii'), 'IEND');
  const typeAndData = Buffer.concat([Buffer.from('tEXt'), Buffer.from('case\0changed')]);
  let crc = 0xffffffff;
  for (const byte of typeAndData) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
  }
  const chunk = Buffer.alloc(4 + typeAndData.length + 4);
  chunk.writeUInt32BE(typeAndData.length - 4, 0);
  typeAndData.copy(chunk, 4);
  chunk.writeUInt32BE((crc ^ 0xffffffff) >>> 0, chunk.length - 4);
  return Buffer.concat([png.subarray(0, -12), chunk, png.subarray(-12)]);
}

function jsonBytes(value: unknown): Uint8Array<ArrayBuffer> {
  return new TextEncoder().encode(`${JSON.stringify(value, null, 2)}\n`);
}

function digest(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

// 构造具有正确内部摘要的新包，测试来源信任不能只依赖包的自洽性。
function updatePackageFingerprint(entries: Record<string, Uint8Array>): BundleManifest {
  const unitBytes = entries['unit.json'];
  const manifestBytes = entries['manifest.json'];
  assert.ok(unitBytes);
  assert.ok(manifestBytes);
  const unit = JSON.parse(Buffer.from(unitBytes).toString('utf8')) as ConvertedUnit;
  const manifest = JSON.parse(Buffer.from(manifestBytes).toString('utf8')) as BundleManifest;
  manifest.unit.sha256 = digest(unitBytes);
  manifest.fingerprint = digest(jsonBytes({
    spec: { dutyId: unit.dutyId, unitId: unit.unitId, kind: unit.kind },
    source: manifest.source,
    rulesHash: manifest.rulesHash,
    unitHash: manifest.unit.sha256,
    assets: manifest.assets,
  }));
  entries['manifest.json'] = jsonBytes(manifest);
  return manifest;
}

function redirectImagesToJson(value: unknown): number {
  if (Array.isArray(value)) return value.reduce((sum, item) => sum + redirectImagesToJson(item), 0);
  if (value === null || typeof value !== 'object') return 0;
  const object = value as Record<string, unknown>;
  let count = 0;
  if (object.type === 'image') {
    object.url = 'unit.json';
    count++;
  }
  return count + Object.values(object).reduce<number>((sum, item) => sum + redirectImagesToJson(item), 0);
}

test('单 P 包只包含本单元及引用资源，不夹带首页、P2 或原始文档', async () => {
  await withFixture(async (context) => {
    const result = await buildP1(context);
    const archive = await verifyArchive(result.archivePath);
    assert.equal(archive.unit.unitId, 'p1');
    assert.equal(archive.manifest.format, 'md-json-poc-package/1');
    assert.equal(archive.manifest.source.path, 'p1.md');
    assert.equal(archive.manifest.assets.length, 1);
    const asset = archive.manifest.assets[0]!;
    assert.match(asset.path, /^assets\/[a-f0-9]{64}\.png$/);
    assert.equal(asset.sha256.length, 64);
    assert.deepEqual(new Set(archive.files), new Set(['unit.json', 'manifest.json', asset.path]));
    assert.ok(!JSON.stringify(archive.unit).includes('P2 合成测试'));
  });
});

test('不同原文件引用相同图片字节时只打包一份资源', async () => {
  await withFixture(async (context) => {
    const image = await readFile(join(context.inputRoot, 'assets', 'diagram.png'));
    await writeFile(join(context.inputRoot, 'assets', 'copy.png'), image);
    const path = join(context.inputRoot, 'p1.md');
    const source = await readFile(path, 'utf8');
    const modified = source.replace('![集合示意图](assets/diagram.png)', '![集合示意图](assets/copy.png)');
    assert.notEqual(modified, source);
    await writeFile(path, modified);
    const archive = await verifyArchive((await buildP1(context)).archivePath);
    assert.equal(archive.manifest.assets.length, 1);
    assert.equal(archive.files.filter((path) => path.startsWith('assets/')).length, 1);
  });
});

test('固定输入产生固定版本和相同归档字节，再运行可复用已核验产物', async () => {
  await withFixture(async (context) => {
    const first = await buildP1(context);
    const originalBytes = await readFile(first.archivePath);
    const second = await buildP1(context);
    assert.equal(first.reused, false);
    assert.equal(second.reused, true);
    assert.equal(first.fingerprint, second.fingerprint);
    assert.deepEqual(await readFile(second.archivePath), originalBytes);
    const otherOutputRoot = join(context.root, 'other-output');
    const rebuilt = await buildUnit({ inputRoot: context.inputRoot, outputRoot: otherOutputRoot, source: 'p1.md', spec: phaseSpec });
    assert.equal(rebuilt.fingerprint, first.fingerprint);
    assert.deepEqual(await readFile(rebuilt.archivePath), originalBytes);
  });
});

test('修改 P2 只改变 P2，P1 版本与归档保持不变', async () => {
  await withFixture(async (context) => {
    const p1 = await buildP1(context);
    const p2Spec = { ...phaseSpec, unitId: 'p2' };
    const p2Before = await buildUnit({ ...context, source: 'p2.md', spec: p2Spec });
    const path = join(context.inputRoot, 'p2.md');
    await writeFile(path, `${await readFile(path, 'utf8')}\n这是仅属于 P2 的修改。\n`);
    const p2After = await buildUnit({ ...context, source: 'p2.md', spec: p2Spec });
    const p1After = await buildP1(context);
    assert.notEqual(p2After.fingerprint, p2Before.fingerprint);
    assert.equal(p1After.fingerprint, p1.fingerprint);
    assert.equal(p1After.reused, true);
    assert.deepEqual(await readFile(p1After.archivePath), await readFile(p1.archivePath));
    await verifyArchive(p2Before.archivePath);
  });
});

test('图片字节变化生成新版本与新资源地址，旧包继续可核验', async () => {
  await withFixture(async (context) => {
    const before = await buildP1(context);
    const oldPackage = await verifyArchive(before.archivePath);
    const imagePath = join(context.inputRoot, 'assets', 'diagram.png');
    await writeFile(imagePath, addPngTextChunk(await readFile(imagePath)));
    const after = await buildP1(context);
    const newPackage = await verifyArchive(after.archivePath);
    assert.notEqual(after.fingerprint, before.fingerprint);
    assert.notEqual(newPackage.manifest.assets[0]!.path, oldPackage.manifest.assets[0]!.path);
    await verifyArchive(before.archivePath);
  });
});

test('缺图、伪造图片、越界文件和远程图片均不能进入产物', async (t) => {
  for (const [name, reference, prepare] of [
    ['缺少图片', 'assets/missing.png', async (_context: FixtureContext) => {}],
    ['伪造 PNG', 'assets/fake.png', async (context: FixtureContext) => {
      await writeFile(join(context.inputRoot, 'assets', 'fake.png'), '这不是图片');
    }],
    ['越界引用', '../outside.png', async (context: FixtureContext) => {
      await writeFile(join(context.root, 'outside.png'), await readFile(join(context.inputRoot, 'assets', 'diagram.png')));
    }],
    ['远程图片', 'https://example.com/image.png', async (_context: FixtureContext) => {}],
  ] as const) {
    await t.test(name, () => withFixture(async (context) => {
      await prepare(context);
      await changeImageReference(context, reference);
      await assert.rejects(() => buildP1(context));
      assert.deepEqual(await readdir(context.outputRoot), []);
    }));
  }
});

test('新稿转换失败保留已有固定版本，不能提前删除旧包', async () => {
  await withFixture(async (context) => {
    const previous = await buildP1(context);
    const bytes = await readFile(previous.archivePath);
    await changeImageReference(context, 'assets/missing.png');
    await assert.rejects(() => buildP1(context));
    assert.deepEqual(await readFile(previous.archivePath), bytes);
    await verifyArchive(previous.archivePath);
  });
});

test('已存在的同版本文件遭篡改时拒绝复用，不静默覆盖', async () => {
  await withFixture(async (context) => {
    const existing = await buildP1(context);
    const path = join(existing.artifactDirectory, 'unit.json');
    const original = await readFile(path, 'utf8');
    const tampered = original.replace('P1 合成测试', '篡改内容');
    assert.notEqual(tampered, original);
    await writeFile(path, tampered);
    await assert.rejects(() => buildP1(context));
    assert.equal(await readFile(path, 'utf8'), tampered);
  });
});

test('归档传输后的正文摘要不符时拒绝核验，即使 ZIP 本身有效', async () => {
  await withFixture(async (context) => {
    const result = await buildP1(context);
    const entries = unzipSync(await readFile(result.archivePath));
    assert.ok(entries['unit.json']);
    const unit = JSON.parse(Buffer.from(entries['unit.json']).toString('utf8')) as Record<string, unknown>;
    unit.title = '传输后篡改的标题';
    entries['unit.json'] = Buffer.from(`${JSON.stringify(unit, null, 2)}\n`);
    const tamperedPath = join(context.root, 'tampered.zip');
    await writeFile(tamperedPath, zipSync(entries));
    await assert.rejects(() => verifyArchive(tamperedPath));
    await verifyArchive(result.archivePath);
  });
});

test('单独修改转换规则摘要但沿用旧版本指纹时拒绝核验', async () => {
  await withFixture(async (context) => {
    const original = await buildP1(context);
    const entries = unzipSync(await readFile(original.archivePath));
    assert.ok(entries['manifest.json']);
    const manifest = JSON.parse(Buffer.from(entries['manifest.json']).toString('utf8')) as BundleManifest;
    const rulesHash = manifest.rulesHash === '0'.repeat(64) ? '1'.repeat(64) : '0'.repeat(64);
    manifest.rulesHash = rulesHash;
    assert.equal(manifest.fingerprint, original.fingerprint);
    entries['manifest.json'] = jsonBytes(manifest);
    const tamperedPath = join(context.root, 'changed-rules.zip');
    await writeFile(tamperedPath, zipSync(entries));
    await assert.rejects(() => verifyArchive(tamperedPath));
  });
});

test('内部摘要全部自洽的新包仍不能冒充外部指定的已审核版本', async () => {
  await withFixture(async (context) => {
    const original = await buildP1(context);
    const entries = unzipSync(await readFile(original.archivePath));
    assert.ok(entries['unit.json']);
    const unit = JSON.parse(Buffer.from(entries['unit.json']).toString('utf8')) as ConvertedUnit;
    unit.title = '内部摘要自洽但未经审核的新标题';
    entries['unit.json'] = jsonBytes(unit);
    const updatedManifest = updatePackageFingerprint(entries);
    assert.notEqual(updatedManifest.fingerprint, original.fingerprint);
    const tamperedPath = join(context.root, 'self-consistent.zip');
    await writeFile(tamperedPath, zipSync(entries));

    const internallyValid = await verifyArchive(tamperedPath);
    assert.equal(internallyValid.unit.title, unit.title);
    assert.equal(internallyValid.manifest.fingerprint, updatedManifest.fingerprint);
    await assert.rejects(() => verifyArchive(tamperedPath, original.fingerprint));
    await verifyArchive(original.archivePath, original.fingerprint);
  });
});

test('图片引用不能借用正文 JSON 文件，即使新包摘要和指纹全部自洽', async () => {
  await withFixture(async (context) => {
    const original = await buildP1(context);
    const entries = unzipSync(await readFile(original.archivePath));
    assert.ok(entries['unit.json']);
    assert.ok(entries['manifest.json']);
    const unit = JSON.parse(Buffer.from(entries['unit.json']).toString('utf8')) as ConvertedUnit;
    assert.ok(redirectImagesToJson(unit) > 0);
    entries['unit.json'] = jsonBytes(unit);
    const manifest = JSON.parse(Buffer.from(entries['manifest.json']).toString('utf8')) as BundleManifest;
    for (const asset of manifest.assets) delete entries[asset.path];
    manifest.assets = [];
    entries['manifest.json'] = jsonBytes(manifest);
    updatePackageFingerprint(entries);
    const tamperedPath = join(context.root, 'json-as-image.zip');
    await writeFile(tamperedPath, zipSync(entries));

    await assert.rejects(() => verifyArchive(tamperedPath), /引用|资源|图片/);
  });
});
