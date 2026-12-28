import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import example from '../docs/examples/strategy.v1.3.1.json';
import { strategySchema } from '../src/content/strategy-schema';
import {
  blockDefinition, STRUCTURAL_KINDS, TOP_LEVEL_FIELDS, STRATEGY_SCHEMA_VERSION,
} from '../src/content/strategy-structure';

test('隔离目录只用发布包和示例 JSON 解析全部内容块、父级与阅读顺序', t => {
  const dir = mkdtempSync(join(tmpdir(), 'mmw-structure-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  for (const file of ['package.json', 'strategy-structure.js', 'strategy-structure.d.ts', 'inline-syntax.js', 'inline-syntax.d.ts', 'table-layout.js', 'table-layout.d.ts']) {
    copyFileSync(join(__dirname, '../packages/strategy-structure', file), join(dir, file));
  }
  const output = execFileSync(process.execPath, ['--input-type=module', '-e', `
    import { readFileSync } from 'node:fs';
    import assert from 'node:assert/strict';
    import {
      BLOCK_DEFINITIONS, STRUCTURAL_KINDS, STRATEGY_SCHEMA_VERSION,
      parseStructuralId, indexStructure, compareStructuralIds,
    } from '@mmw-devs/strategy-structure';
    import { parseInlineText } from '@mmw-devs/strategy-structure/inline-syntax';
    import { validateTableLayout } from '@mmw-devs/strategy-structure/table-layout';
    assert.deepEqual(validateTableLayout({nodeName:'#document-fragment',childNodes:[]}), []);
    assert.deepEqual(parseInlineText('{waymark:B}', () => undefined), [{ type: 'waymark', key: 'B' }]);
    const guide = JSON.parse(readFileSync(0, 'utf8'));
    assert.equal(guide.schema_version, STRATEGY_SCHEMA_VERSION);
    const nodes = Object.fromEntries(Object.entries(guide.nodes).reverse());
    const { parsedNodes, childrenIndex, issues } = indexStructure(nodes);
    assert.deepEqual(issues, []);
    assert.deepEqual(new Set([...parsedNodes.values()].map(p => p.kind)), new Set(STRUCTURAL_KINDS));
    for (const [id, {kind}] of parsedNodes) {
      const { fields } = BLOCK_DEFINITIONS[kind];
      for (const field of fields) if (field.required) assert.ok(Object.hasOwn(nodes[id], field.name));
      for (const name of Object.keys(nodes[id])) assert.ok(fields.some(f => f.name === name));
    }
    assert.deepEqual(childrenIndex.get('demo-p1'), ['demo-p1-m01']);
    assert.deepEqual(childrenIndex.get('demo-p1-m01'), ['demo-p1-m01-pr01', 'demo-p1-m01-s01']);
    assert.equal(parseStructuralId('demo-p1.10')?.parentId, 'demo');
    assert.ok(compareStructuralIds('demo-p1.2', 'demo-p1.10') < 0);
    assert.ok(compareStructuralIds('demo-p9007199254740992', 'demo-p9007199254740993') < 0);
    assert.equal(parseStructuralId('demo-p1-s01'), undefined);
    assert.equal(parseStructuralId('demo-p1-pr01'), undefined);
    assert.deepEqual(STRUCTURAL_KINDS, ['duty', 'phase', 'mechanic', 'principle', 'solution']);
    assert.equal(parseStructuralId('demo-p1-m01-g01-s01'), undefined);
    assert.equal(parseStructuralId('demo-p1-m01-desc01'), undefined);
    assert.equal(parseStructuralId('demo-p1-m01-s01-s01'), undefined);
    delete nodes['demo-p1-m01'];
    assert.ok(indexStructure(nodes).issues.some(issue => issue.id === 'demo-p1-m01-s01'));
    console.log(JSON.stringify(BLOCK_DEFINITIONS));
  `], { input: JSON.stringify(example), encoding: 'utf8', cwd: dir, windowsHide: true });
  assert.deepEqual(JSON.parse(output), Object.fromEntries(STRUCTURAL_KINDS.map(k => [k, blockDefinition(k)])));
});

test('声明的子块与 ID 语法、跨类排序完全一致', async () => {
  const { parseStructuralId, compareStructuralIds } = await import('../src/content/strategy-structure');
  for (const kind of STRUCTURAL_KINDS) {
    const { example: parent, childKinds } = blockDefinition(kind);
    assert.equal(parseStructuralId(parent)?.kind, kind);
    const children = STRUCTURAL_KINDS.filter(k => k !== 'duty')
      .map(k => parent + '-' + blockDefinition(k).example.split('-').at(-1))
      .filter(id => parseStructuralId(id)?.parentId === parent)
      .sort(compareStructuralIds);
    assert.deepEqual(children.map(id => parseStructuralId(id)?.kind), childKinds, kind);
  }
});

test('逐一核对模板、字段必填性、枚举、空白简称和顶层版本', () => {
  assert.deepEqual(Object.keys(strategySchema.shape), TOP_LEVEL_FIELDS);
  assert.equal(example.schema_version, STRATEGY_SCHEMA_VERSION);
  assert.ok(strategySchema.safeParse(example).success);
  for (const kind of STRUCTURAL_KINDS) {
    const { example: id, fields } = blockDefinition(kind);
    const node = example.nodes[id as keyof typeof example.nodes];
    const accepts = (value: object) => strategySchema.safeParse({
      ...example, nodes: { ...example.nodes, [id]: value },
    }).success;
    assert.ok(node);
    assert.equal(new Set(fields.map(f => f.name)).size, fields.length);
    assert.equal(accepts({ ...node, other: '未知' }), false);
    for (const field of fields) {
      const copy: Record<string, unknown> = { ...node };
      delete copy[field.name];
      assert.equal(accepts(copy), !field.required, id + '.' + field.name);
      assert.equal(accepts({ ...node, [field.name]: 123 }), false);
      if (field.type === 'enum') {
        for (const value of field.values) assert.ok(accepts({ ...node, [field.name]: value }));
        assert.equal(accepts({ ...node, [field.name]: 'unknown' }), false);
      }
      if (field.type === 'text') assert.equal(accepts({ ...node, [field.name]: '　\u200b' }), false);
    }
  }
});

test('首页只允许 1.3.1，逐行宏不接受旧字段、内嵌换行和全空内容', () => {
  const valid = (home: unknown, schema_version = '1.3.1') => strategySchema.safeParse({
    ...example, schema_version, nodes:{ ...example.nodes, demo:{ ...example.nodes.demo, home } },
  }).success;
  assert.ok(valid(example.nodes.demo.home));
  assert.ok(!valid(example.nodes.demo.home, '1.3.0'));
  for (const lines of [[], [''], ['a\nb'], ['a\rb'], [1], 'a']) assert.ok(!valid({ macros:[{ lines }] }));
  for (const home of [{}, { macros:[{ text:'a' }] }, { credits:[{ name:'A', url:'javascript:bad' }] },
    { references:[] }, { waymarks:{ preview:'x' } }, { unknown:true }]) assert.ok(!valid(home));
  assert.ok(valid({ macros:[{lines:Array(16).fill('/p test')}] }));
});
