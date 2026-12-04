import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import {
  ConversionError,
  convertMarkdown,
  imageReferences,
  rewriteImages,
  validateUnit,
} from '../src/convert.ts';

const homeSpec = { dutyId: 'demo-duty', unitId: 'home', kind: 'home' as const };
const phaseSpec = { dutyId: 'demo-duty', unitId: 'p1', kind: 'phase' as const };
const fixture = (name: string) => readFile(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');

function nodes(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) return value.flatMap(nodes);
  if (value === null || typeof value !== 'object') return [];
  const object = value as Record<string, unknown>;
  return [object, ...Object.values(object).flatMap(nodes)];
}

function assertLocatedError(run: () => unknown): void {
  assert.throws(run, (error: unknown) => {
    assert.ok(error instanceof ConversionError);
    assert.ok(error.code.length > 0);
    assert.ok(typeof error.line === 'number' && error.line >= 1);
    assert.ok(typeof error.column === 'number' && error.column >= 1);
    return true;
  });
}

test('首页独立转换，不创建阶段或伪造 P1', async () => {
  const unit = convertMarkdown(await fixture('home.md'), homeSpec);
  validateUnit(unit);
  assert.equal(unit.schemaVersion, 'md-json-poc/1');
  assert.equal(unit.unitId, 'home');
  assert.equal(unit.kind, 'home');
  assert.equal(unit.title, '合成副本攻略首页');
  assert.ok(unit.sections.length > 0);
  assert.ok(unit.sections.every((section) => section.type !== 'mechanic'));
  assert.ok(!Object.hasOwn(unit, 'phases'));
});

test('机制和解法成为业务字段，单元身份只来自固定配置', async () => {
  const source = (await fixture('p1.md')).replace('P1 合成测试', 'P99 合成测试');
  const unit = convertMarkdown(source, phaseSpec);
  assert.equal(unit.unitId, 'p1');
  assert.match(unit.title, /^P99 /);
  const mechanic = unit.sections.find((section) => section.id === 'flash');
  const solution = unit.sections.find((section) => section.id === 'stack');
  const note = unit.sections.find((section) => section.id === 'warning');
  assert.equal(mechanic?.type, 'mechanic');
  assert.equal(solution?.type, 'solution');
  assert.equal(solution?.mechanicId, 'flash');
  assert.equal(note?.type, 'note');
  assert.ok(unit.sections.indexOf(mechanic!) < unit.sections.indexOf(solution!));
  assert.ok(!Object.hasOwn(unit, 'children'), '业务单元不能只是根语法树的序列化');
});

test('富文本、表格、列表、图片和普通标题按正文顺序保留', async () => {
  const unit = convertMarkdown(await fixture('p1.md'), phaseSpec);
  const allNodes = nodes(unit.sections);
  const types = new Set(allNodes.map((node) => node.type));
  for (const type of ['strong', 'emphasis', 'delete', 'inlineCode', 'blockquote', 'list', 'table', 'image', 'code', 'heading', 'thematicBreak']) {
    assert.ok(types.has(type), `应保留 ${type}`);
  }
  assert.equal(allNodes.filter((node) => node.type === 'image').length, 2);
  assert.ok(allNodes.some((node) => node.type === 'listItem' && node.checked === true));
  assert.ok(allNodes.some((node) => node.type === 'listItem' && node.checked === false));
  assert.ok(allNodes.some((node) => node.type === 'code' && String(node.value).includes('const steps')));
  const visibleValues = allNodes.filter((node) => typeof node.value === 'string').map((node) => node.value as string).join('\n');
  assert.ok(visibleValues.indexOf('场地出现闪光提示') < visibleValues.indexOf('所有角色到'));
  assert.ok(visibleValues.indexOf('所有角色到') < visibleValues.indexOf('只在结算完成后散开'));
});

test('运行时 Schema 拒绝无效业务字段，编译期类型不能代替输入校验', async () => {
  const valid = convertMarkdown(await fixture('p1.md'), phaseSpec);
  for (const invalid of [
    { ...valid, unitId: '../p2' },
    { ...valid, kind: 'unknown' },
    { ...valid, unexpected: true },
    { ...valid, title: 42 },
  ]) assert.throws(() => validateUnit(invalid));
});

test('不支持的 HTML 和脚注显式失败，并给出原稿位置', () => {
  assertLocatedError(() => convertMarkdown('# 示例\n\n<script>alert(1)</script>\n', homeSpec));
  assertLocatedError(() => convertMarkdown('# 示例\n\n正文包含 <span>嵌入 HTML</span>。\n', homeSpec));
  assertLocatedError(() => convertMarkdown('# 示例\n\n正文[^note]\n\n[^note]: 脚注内容\n', homeSpec));
});

test('重复锚点、失效引用、缺少标题和危险链接不能静默通过', () => {
  const invalidSources = [
    '# 示例\n\n## 机制：一 {#same}\n\n正文\n\n## 机制：二 {#same}\n\n正文\n',
    '# 示例\n\n[不存在的机制](#missing)\n',
    '没有一级标题的正文\n',
    '# 示例\n\n[危险链接](javascript:alert%281%29)\n',
    '# 示例\n\n### 解法：没有机制 {#orphan}\n\n正文\n',
  ];
  for (const source of invalidSources) assert.throws(() => convertMarkdown(source, phaseSpec));
});

test('资源映射返回新对象，保留原稿引用，缺少映射必须失败', async () => {
  const original = convertMarkdown(await fixture('p1.md'), phaseSpec);
  const before = JSON.stringify(original);
  assert.ok(imageReferences(original).includes('assets/diagram.png'));
  const rewritten = rewriteImages(original, new Map([['assets/diagram.png', `assets/${'a'.repeat(64)}.png`]]));
  assert.equal(JSON.stringify(original), before);
  assert.ok(imageReferences(rewritten).every((path) => path === `assets/${'a'.repeat(64)}.png`));
  validateUnit(rewritten);
  assert.throws(() => rewriteImages(original, new Map()));
});
