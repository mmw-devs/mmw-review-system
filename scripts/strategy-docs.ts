import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  blockDefinition, STRUCTURAL_KINDS, STRUCTURAL_ID_RE, STRATEGY_SCHEMA_VERSION, STRATEGY_SCHEMA_VERSIONS, TOP_LEVEL_FIELDS,
  type FieldDefinition, type NodeKind,
} from '../src/content/strategy-structure';

const code = (value: string) => '`' + value + '`';
const types = {
  home: '[首页对象](#71-独立副本首页)，仅 1.3.1', text: '非空白字符串', string: '字符串', title: '含文字的 HTML 标题',
  content: '含文字或图片的 HTML 正文', asset: '`assets` 中的资源 ID', httpUrl: '无账号密码的 HTTP(S) 链接',
};
function describe(field: FieldDefinition) {
  return field.type === 'enum' ? field.values.map(code).join(' / ') : types[field.type];
}

function blockTree(kinds: readonly NodeKind[], indent = ''): string[] {
  return kinds.flatMap((kind, index) => {
    const { label, childKinds } = blockDefinition(kind);
    const last = index === kinds.length - 1;
    return [
      indent + (last ? '└── ' : '├── ') + label + ' ' + kind,
      ...blockTree(childKinds, indent + (last ? '    ' : '│   ')),
    ];
  });
}

const purpose: Record<NodeKind, string> = {
  duty: '保存副本信息、攻略标题和首页正文',
  phase: '组织一个阶段内的机制',
  mechanic: '归集同一机制的原理和解法',
  principle: '解释触发条件、状态、判定过程和效果',
  solution: '描述一套处理方法，包括站位、分工和操作步骤',
};

const duty = blockDefinition('duty');
const blocks = STRUCTURAL_KINDS.map(kind => {
  const { label, example, fields } = blockDefinition(kind);
  const names = (required: boolean) => fields.filter(f => f.required === required)
    .map(f => code(f.name) + (kind === 'duty' ? '' : '（' + describe(f) + '）')).join('、') || '—';
  return `| ${label} ${code(kind)} | ${purpose[kind]} | ${code(example)} | ${names(true)} | ${names(false)} |`;
});

const top = {
  schema_version: '当前为 ' + code(JSON.stringify(STRATEGY_SCHEMA_VERSION)) + '，兼容 ' +
    STRATEGY_SCHEMA_VERSIONS.filter(v => v !== STRATEGY_SCHEMA_VERSION).map(v => code(JSON.stringify(v))).join('、'),
  tokens: '颜色和字号定义，包含 `colors`、`font_sizes` 两个对象',
  assets: '资源 ID 到包内路径的映射',
  nodes: '以完整结构 ID 为键的内容块表，所有类型见第 3 章',
};
const sections = {
  top: ['| 字段 | 内容 |', '| --- | --- |', ...TOP_LEVEL_FIELDS.map(k => `| ${code(k)} | ${top[k]} |`)].join('\n'),
  pattern: ['```javascript', `const STRUCTURAL_ID_RE = ${STRUCTURAL_ID_RE};`, '```'].join('\n'),
  duty: [
    '| 字段 | 含义 | 取值 |', '| --- | --- | --- |',
    ...duty.fields.map(f => `| ${code(f.name)}${f.required ? '' : '（可选）'} | ${f.label} | ${describe(f)} |`),
  ].join('\n'),
  tree: ['```结构说明', 'nodes', ...blockTree(['duty']), '```'].join('\n'),
  blocks: [
    '| 内容块 | 用途 | 示例 ID | 必填字段 | 可选字段 |',
    '| --- | --- | --- | --- | --- |', ...blocks,
  ].join('\n'),
};

const path = join(__dirname, '../docs/strategy-json-format.md');
let doc = readFileSync(path, 'utf8').replaceAll('\r\n', '\n');
for (const [key, content] of Object.entries(sections)) {
  const begin = `<!-- structure:${key} -->`;
  const end = `<!-- /structure:${key} -->`;
  const left = doc.indexOf(begin);
  const right = doc.indexOf(end);
  if (left < 0 || right < left || left !== doc.lastIndexOf(begin) || right !== doc.lastIndexOf(end)) {
    throw new Error(`攻略 JSON 规范中的 ${key} 生成区缺失或重复`);
  }
  doc = doc.slice(0, left + begin.length) + '\n\n' + content + '\n\n' + doc.slice(right);
}
writeFileSync(path, doc);
