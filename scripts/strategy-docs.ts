import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  blockDefinition, STRUCTURAL_KINDS, STRUCTURAL_ID_RE, STRATEGY_SCHEMA_VERSION, TOP_LEVEL_FIELDS,
  type FieldDefinition,
} from '../src/content/strategy-structure';

const code = (value: string) => '`' + value + '`';
const types = {
  text: '非空白字符串', string: '字符串', title: '含文字的 HTML 标题',
  content: '含文字或图片的 HTML 正文', asset: '`assets` 中的资源 ID', httpUrl: '无账号密码的 HTTP(S) 链接',
};
function describe(field: FieldDefinition) {
  return field.type === 'enum' ? field.values.map(code).join(' / ') : types[field.type];
}

const duty = blockDefinition('duty');
const blocks = STRUCTURAL_KINDS.map(kind => {
  const { label, example, fields, childKinds } = blockDefinition(kind);
  const names = (required: boolean) => fields.filter(f => f.required === required)
    .map(f => code(f.name) + (kind === 'duty' ? '' : '（' + describe(f) + '）')).join('、') || '—';
  const children = childKinds.map(k => blockDefinition(k).label).join(' → ') || '—';
  return `| ${label} ${code(kind)} | ${code(example)} | ${names(true)} | ${names(false)} | ${children} |`;
});

const top = {
  schema_version: '固定为 ' + code(JSON.stringify(STRATEGY_SCHEMA_VERSION)),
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
  blocks: [
    '| 内容块 | 示例 ID | 必填字段 | 可选字段 | 直属子块的阅读顺序 |',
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
