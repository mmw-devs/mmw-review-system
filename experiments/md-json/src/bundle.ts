import { createHash, randomUUID } from 'node:crypto';
import { lstat, mkdir, readFile, realpath, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { unzipSync, zipSync } from 'fflate';
import {
  convertMarkdown, imageReferences, rewriteImages, validateUnit,
  type ConvertedUnit, type UnitSpec,
} from './convert.ts';

const experimentRoot = fileURLToPath(new URL('../', import.meta.url));
const maximumSourceBytes = 4 * 1024 * 1024;
const maximumAssetBytes = 16 * 1024 * 1024;
const maximumTotalAssetBytes = 64 * 1024 * 1024;
const idPattern = /^[a-z][a-z0-9-]*$/;
const digestPattern = /^[a-f0-9]{64}$/;
const fixedZipTime = new Date(2000, 0, 1, 0, 0, 0);
let rulesHashPromise: Promise<string> | undefined;

export interface BundleManifest {
  format: 'md-json-poc-package/1';
  fingerprint: string;
  rulesHash: string;
  source: { path: string; sha256: string };
  unit: { path: 'unit.json'; sha256: string };
  assets: Array<{ path: string; sha256: string; bytes: number }>;
}

export interface BuildResult {
  unitId: string;
  fingerprint: string;
  artifactDirectory: string;
  archivePath: string;
  reused: boolean;
  metrics: { readMs: number; convertMs: number; resourceMs: number; packageMs: number; writeMs: number; totalMs: number };
  counts: { inputBytes: number; jsonBytes: number; assetCount: number; assetBytes: number };
}

export interface Catalog {
  dutyId: string;
  units: Array<{ unitId: string; kind: 'home' | 'phase'; source: string }>;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function sha256(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex');
}

function json(value: unknown): string { return `${JSON.stringify(value, null, 2)}\n`; }

function relativeName(value: string): void {
  if (!value || value.includes('\\') || value.includes(':') || value.includes('%') ||
      value.startsWith('/') || value.split('/').some(part => !part || part === '.' || part === '..')) {
    throw new Error(`不允许的相对路径：${value}`);
  }
}

function contained(root: string, target: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return relative !== '' && !relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative);
}

async function inputFile(root: string, name: string): Promise<string> {
  relativeName(name);
  const base = await realpath(root);
  let current = base;
  for (const part of name.split('/')) {
    current = path.join(current, part);
    if ((await lstat(current)).isSymbolicLink()) throw new Error(`不允许符号链接：${name}`);
  }
  const actual = await realpath(current);
  if (!contained(base, actual) || !(await lstat(actual)).isFile()) throw new Error(`文件越界或不是普通文件：${name}`);
  return actual;
}

async function rulesHash(): Promise<string> {
  rulesHashPromise ??= Promise.all(['src/convert.ts', 'src/unit.schema.json', 'src/bundle.ts', 'package-lock.json']
    .map(async name => `${name}\n${sha256(await readFile(path.join(experimentRoot, name)))}`))
    .then(parts => sha256(parts.join('\n')));
  return rulesHashPromise;
}

export async function loadCatalog(inputRoot: string): Promise<Catalog> {
  const value: unknown = JSON.parse(await readFile(await inputFile(inputRoot, 'catalog.json'), 'utf8'));
  if (!record(value) || typeof value.dutyId !== 'string' || !idPattern.test(value.dutyId) || !Array.isArray(value.units)) {
    throw new Error('目录配置格式不正确');
  }
  const seen = new Set<string>();
  const units = value.units.map(item => {
    if (!record(item) || typeof item.unitId !== 'string' || !idPattern.test(item.unitId) ||
        (item.kind !== 'home' && item.kind !== 'phase') || typeof item.source !== 'string' || !item.source.endsWith('.md')) {
      throw new Error('目录中的单元格式不正确');
    }
    relativeName(item.source);
    if (seen.has(item.unitId)) throw new Error(`重复单元：${item.unitId}`);
    seen.add(item.unitId);
    return { unitId: item.unitId, kind: item.kind, source: item.source } as Catalog['units'][number];
  });
  if (units.length === 0) throw new Error('目录不能为空');
  return { dutyId: value.dutyId, units };
}

async function asset(root: string, reference: string): Promise<{ bytes: Buffer; hash: string; extension: string }> {
  relativeName(reference);
  if (!reference.startsWith('assets/')) throw new Error(`图片必须位于 assets/：${reference}`);
  const extension = path.posix.extname(reference).toLowerCase();
  if (!['.png', '.jpg', '.jpeg', '.webp'].includes(extension)) throw new Error(`不支持的图片格式：${reference}`);
  const full = await inputFile(root, reference);
  const size = (await lstat(full)).size;
  if (size > maximumAssetBytes) throw new Error(`图片超过实验的 16 MiB 限额：${reference}`);
  const bytes = await readFile(full);
  if (bytes.length > maximumAssetBytes) throw new Error(`读取的图片超过实验限额：${reference}`);
  // 魔数校验仅用于本实验；不宣称执行了完整图片解码或视觉验证。
  const valid = extension === '.png'
    ? bytes.length >= 24 && bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
    : extension === '.webp'
      ? bytes.length >= 12 && bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP'
      : bytes.length >= 3 && bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
  if (!valid) throw new Error(`图片内容与格式不符：${reference}`);
  return { bytes, hash: sha256(bytes), extension: extension === '.jpeg' ? '.jpg' : extension };
}

async function removeStage(outputRoot: string, stage: string): Promise<void> {
  if (!contained(outputRoot, stage) || !path.basename(stage).startsWith('.stage-')) {
    throw new Error('拒绝清理实验输出目录以外的路径');
  }
  await rm(stage, { recursive: true, force: true });
}

export async function buildUnit(options: {
  inputRoot: string; source: string; spec: UnitSpec; outputRoot: string;
}): Promise<BuildResult> {
  const started = performance.now();
  const { inputRoot, source, spec } = options;
  if (!idPattern.test(spec.dutyId) || !idPattern.test(spec.unitId)) throw new Error('副本或单元标识不合法');
  const sourcePath = await inputFile(inputRoot, source);
  if (path.extname(source) !== '.md' || (await lstat(sourcePath)).size > maximumSourceBytes) throw new Error('文档格式或体积不符合实验约束');
  const sourceBytes = await readFile(sourcePath);
  if (sourceBytes.length > maximumSourceBytes) throw new Error('读取的文档超过实验限额');
  const markdown = new TextDecoder('utf-8', { fatal: true }).decode(sourceBytes);
  const afterRead = performance.now();
  const candidate = convertMarkdown(markdown, spec);
  const afterConvert = performance.now();
  const mappings = new Map<string, string>();
  const entries = new Map<string, Buffer>();
  let assetBytes = 0;
  for (const reference of new Set(imageReferences(candidate))) {
    const item = await asset(inputRoot, reference);
    const destination = `assets/${item.hash}${item.extension}`;
    mappings.set(reference, destination);
    if (!entries.has(destination)) assetBytes += item.bytes.length;
    if (assetBytes > maximumTotalAssetBytes) throw new Error('单元资源超过实验的 64 MiB 限额');
    entries.set(destination, item.bytes);
  }
  const afterAssets = performance.now();
  const unit = rewriteImages(candidate, mappings);
  const unitBytes = Buffer.from(json(unit));
  const assets = [...entries].sort(([a], [b]) => a.localeCompare(b, 'en')).map(([name, bytes]) => ({ path: name, sha256: sha256(bytes), bytes: bytes.length }));
  const converterHash = await rulesHash();
  const fingerprint = sha256(json({ spec, source: { path: source, sha256: sha256(sourceBytes) }, rulesHash: converterHash, unitHash: sha256(unitBytes), assets }));
  const manifest: BundleManifest = {
    format: 'md-json-poc-package/1', fingerprint, rulesHash: converterHash,
    source: { path: source, sha256: sha256(sourceBytes) },
    unit: { path: 'unit.json', sha256: sha256(unitBytes) }, assets,
  };
  entries.set('unit.json', unitBytes);
  entries.set('manifest.json', Buffer.from(json(manifest)));
  const zipEntries: Parameters<typeof zipSync>[0] = {};
  for (const [name, bytes] of [...entries].sort(([a], [b]) => a.localeCompare(b, 'en'))) {
    zipEntries[name] = [bytes, { level: 0, mtime: fixedZipTime }];
  }
  const archiveBytes = zipSync(zipEntries);
  const afterResources = performance.now();
  const outputRoot = path.resolve(options.outputRoot);
  const artifactDirectory = path.join(outputRoot, spec.unitId, fingerprint);
  const archivePath = path.join(artifactDirectory, 'package.zip');
  let reused = false;
  try {
    await lstat(artifactDirectory);
    await verifyArchive(archivePath, fingerprint);
    if (!Buffer.from(await readFile(archivePath)).equals(Buffer.from(archiveBytes))) throw new Error('已有同版本归档与固定输入不一致');
    for (const [name, bytes] of entries) {
      if (!(await readFile(await inputFile(artifactDirectory, name))).equals(bytes)) throw new Error(`已有产物被修改：${name}`);
    }
    reused = true;
  } catch (error) {
    if (!(record(error) && error.code === 'ENOENT' && String(error.path) === artifactDirectory)) throw error;
  }
  if (!reused) {
    await mkdir(outputRoot, { recursive: true });
    const stage = path.join(outputRoot, `.stage-${randomUUID()}`);
    try {
      await mkdir(stage);
      for (const [name, bytes] of entries) {
        const target = path.join(stage, name);
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, bytes, { flag: 'wx' });
      }
      await writeFile(path.join(stage, 'package.zip'), archiveBytes, { flag: 'wx' });
      await verifyArchive(path.join(stage, 'package.zip'), fingerprint);
      await mkdir(path.dirname(artifactDirectory), { recursive: true });
      await rename(stage, artifactDirectory);
    } finally {
      await removeStage(outputRoot, stage);
    }
  }
  const ended = performance.now();
  return {
    unitId: spec.unitId, fingerprint, artifactDirectory, archivePath, reused,
    metrics: { readMs: afterRead - started, convertMs: afterConvert - afterRead, resourceMs: afterAssets - afterConvert, packageMs: afterResources - afterAssets, writeMs: ended - afterResources, totalMs: ended - started },
    counts: { inputBytes: sourceBytes.length, jsonBytes: unitBytes.length, assetCount: assets.length, assetBytes },
  };
}

export async function verifyArchive(archivePath: string, expectedFingerprint?: string): Promise<{ unit: ConvertedUnit; manifest: BundleManifest; files: string[] }> {
  const archive = await readFile(archivePath);
  if (archive.length > maximumTotalAssetBytes + 32 * 1024 * 1024) throw new Error('归档超过实验限额');
  let inflatedBytes = 0;
  const files = unzipSync(archive, { filter(file) {
    relativeName(file.name);
    inflatedBytes += file.originalSize;
    if (inflatedBytes > maximumTotalAssetBytes + 32 * 1024 * 1024) throw new Error('解包体积超过实验限额');
    return true;
  } });
  const manifest: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(files['manifest.json']));
  if (!record(manifest) || manifest.format !== 'md-json-poc-package/1' ||
      typeof manifest.fingerprint !== 'string' || !digestPattern.test(manifest.fingerprint) ||
      typeof manifest.rulesHash !== 'string' || !digestPattern.test(manifest.rulesHash) ||
      !record(manifest.source) || typeof manifest.source.path !== 'string' ||
      typeof manifest.source.sha256 !== 'string' || !digestPattern.test(manifest.source.sha256) ||
      !record(manifest.unit) || manifest.unit.path !== 'unit.json' || typeof manifest.unit.sha256 !== 'string' ||
      !digestPattern.test(manifest.unit.sha256) || !Array.isArray(manifest.assets)) throw new Error('归档清单无效');
  relativeName(manifest.source.path);
  const expected = new Set(['unit.json', 'manifest.json']);
  const declaredAssets = new Set<string>();
  let assetBytes = 0;
  for (const item of manifest.assets) {
    if (!record(item) || typeof item.path !== 'string' || !/^assets\/[a-f0-9]{64}\.(png|jpg|webp)$/.test(item.path) ||
        typeof item.sha256 !== 'string' || !digestPattern.test(item.sha256) || typeof item.bytes !== 'number' ||
        !Number.isSafeInteger(item.bytes) || item.bytes < 0 || expected.has(item.path)) throw new Error('归档资源清单无效');
    const bytes = files[item.path];
    if (!bytes || bytes.length !== item.bytes || item.bytes > maximumAssetBytes || sha256(bytes) !== item.sha256 || !item.path.includes(item.sha256)) throw new Error(`归档资源摘要或体积不符：${item.path}`);
    assetBytes += item.bytes;
    if (assetBytes > maximumTotalAssetBytes) throw new Error('归档资源总量超过实验限额');
    expected.add(item.path);
    declaredAssets.add(item.path);
  }
  if (Object.keys(files).length !== expected.size || Object.keys(files).some(name => !expected.has(name))) throw new Error('归档包含未声明文件');
  const unitBytes = files['unit.json'];
  if (!unitBytes || sha256(unitBytes) !== manifest.unit.sha256) throw new Error('归档 JSON 摘要不符');
  const unit: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(unitBytes));
  validateUnit(unit);
  const referenced = new Set(imageReferences(unit));
  if ([...referenced].some(name => !declaredAssets.has(name)) || [...declaredAssets].some(name => !referenced.has(name))) throw new Error('正文引用与归档资源不一致');
  const recomputed = sha256(json({
    spec: { dutyId: unit.dutyId, unitId: unit.unitId, kind: unit.kind },
    source: manifest.source, rulesHash: manifest.rulesHash, unitHash: manifest.unit.sha256, assets: manifest.assets,
  }));
  if (recomputed !== manifest.fingerprint || (expectedFingerprint !== undefined && expectedFingerprint !== recomputed)) throw new Error('归档版本指纹不符');
  return { unit, manifest: manifest as unknown as BundleManifest, files: Object.keys(files).sort() };
}
