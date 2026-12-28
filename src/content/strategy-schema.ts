import { parseFragment } from 'parse5';
import { z } from 'zod';
import {
  ASSET_PATH_RE, BLOCK_DEFINITIONS, COLOR_RE, FONT_SIZE_UNIT, LOCAL_ID_RE, RECOMMEND_SOLUTION_MARKERS,
  STRATEGY_SCHEMA_VERSIONS, STRUCTURAL_KINDS, hasVisibleText, indexStructure, isHttpUrl, parseStructuralId,
  inspectHome, type DutyHome, type FieldDefinition, type NodeKind,
} from './strategy-structure';

const localId = z.string().regex(LOCAL_ID_RE);
const nonBlank = z.string().refine(hasVisibleText, '须有实质文字');

// 正文与标题使用同一个 HTML 解析器恢复实体和显式换行。
function inspectHtml(html: string) {
  const stack = parseFragment(html).childNodes.slice().reverse();
  const text: string[] = [];
  let image = false;
  while (stack.length) {
    const node = stack.pop()!;
    if ('value' in node) text.push(node.value);
    if (!('tagName' in node)) continue;
    if (['script', 'style', 'template', 'noscript'].includes(node.tagName)) continue;
    if (node.tagName === 'br') text.push('\n');
    if ((node.tagName === 'img' && node.attrs.some(a => a.name === 'data-asset' && LOCAL_ID_RE.test(a.value)))
      || (node.tagName === 'figure' && node.attrs.some(a => a.name === 'data-diagram' && LOCAL_ID_RE.test(a.value)))) {
      image = true;
    }
    for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i]!);
  }
  return { text: text.join(''), image };
}

export function htmlText(html: string): string {
  return inspectHtml(html).text;
}

const title = z.string().refine(html => hasVisibleText(htmlText(html)), '标题须有实质文字');
const body = z.string().refine(html => {
  const { text, image } = inspectHtml(html);
  return image || hasVisibleText(text);
}, '正文须有实质文字或图片');

const httpLink = z.string().refine(isHttpUrl, '链接须为无账号密码的 HTTP(S) 地址');
const home = z.custom<DutyHome>().superRefine((value, ctx) => {
  for (const { path, message } of inspectHome(value).issues) {
    ctx.addIssue({ code: 'custom', message, path: path.split('/').filter(Boolean) });
  }
});
const fieldSchemas = { home, text: nonBlank, string: z.string(), title, content: body, asset: localId, httpUrl: httpLink };

type FieldValue<F> = F extends { type: 'home' } ? DutyHome : F extends { values: readonly (infer V)[] } ? V : string;
type Shape<Fields extends readonly FieldDefinition[]> = {
  [F in Fields[number] as F['name']]: F['required'] extends true
    ? z.ZodType<FieldValue<F>> : z.ZodOptional<z.ZodType<FieldValue<F>>>;
};

function makeNodeSchema<K extends NodeKind>(kind: K) {
  const fields = BLOCK_DEFINITIONS[kind].fields;
  const shape: Record<string, z.ZodType> = {};
  for (const field of fields) {
    const schema = field.type === 'enum' ? z.enum(field.values) : fieldSchemas[field.type];
    shape[field.name] = field.required ? schema : schema.optional();
  }
  return z.strictObject(shape as Shape<(typeof BLOCK_DEFINITIONS)[K]['fields']>);
}

type NodeSchemas = { [K in NodeKind]: ReturnType<typeof makeNodeSchema<K>> };
const nodeSchemas = Object.fromEntries(
  STRUCTURAL_KINDS.map((kind): [NodeKind, z.ZodType] => [kind, makeNodeSchema(kind)]),
) as NodeSchemas;

// 投稿只填写副本元信息。文档标题、引言、战前准备由 Word 提取，封面在此时仍是附件名。
export const submissionSchema = nodeSchemas.duty.omit({
  title: true, introduction: true, preparation: true, banner: true,
}).extend({
  duty: z.string().refine(id => parseStructuralId(id)?.kind === 'duty', '副本短 ID 格式错误'),
  banner: nonBlank.regex(/^(?!\.{1,2}$)[^\\/:*\x00-\x1f?"<>|]+$/u, '封面须使用附件名').optional(),
});
export type Submission = z.infer<typeof submissionSchema>;

export type DutyNode = z.infer<typeof nodeSchemas.duty>;
export type StrategyNode = z.infer<(typeof nodeSchemas)[NodeKind]>;

// 动态键决定节点结构。先建立归属索引，再按类型校验字段，避免依赖 JSON 键顺序。
const nodesSchema = z.custom<Record<string, unknown>>(
  value => value !== null && typeof value === 'object'
    && [null, Object.prototype].includes(Object.getPrototypeOf(value)),
  '内容块表须为对象',
).transform((nodes, ctx) => {
  const result: Record<string, StrategyNode> = {};
  const { parsedNodes, issues } = indexStructure(nodes);
  const recommended = new Set<string>();

  function report(message: string, ...path: string[]) {
    ctx.addIssue({ code: 'custom', message, path });
  }

  for (const { id, message } of issues) report(message, ...(id === undefined ? [] : [id]));
  for (const [id, { kind, parentId }] of parsedNodes) {
    const check = nodeSchemas[kind].safeParse(nodes[id]);
    if (!check.success) {
      for (const issue of check.error.issues) report(issue.message, id, ...issue.path.map(String));
      continue;
    }
    const node = check.data;
    result[id] = node;
    if (kind === 'solution' && parentId) {
      const name = node.title && htmlText(node.title);
      if (name && RECOMMEND_SOLUTION_MARKERS.some(marker => name.includes(marker))) {
        if (recommended.has(parentId)) report('同一机制下有多个推荐解法', id, 'title');
        recommended.add(parentId);
      }
    }
  }
  return result;
});

function namedEntries<T extends z.ZodType>(schema: T) {
  // z.record 会静默跳过该键，须在解析前按非法 ID 拒绝。
  return z.preprocess((input, ctx) => {
    if (input && typeof input === 'object' && Object.hasOwn(input, '__proto__')) {
      ctx.addIssue({ code: 'custom', message: '资源或令牌 ID 格式错误' });
    }
    return input;
  }, z.record(localId, schema));
}

const assets = namedEntries(z.strictObject({
  path: z.string().regex(ASSET_PATH_RE),
})).refine(entries => new Set(Object.values(entries).map(a => a.path)).size === Object.keys(entries).length,
  '同一路径的资源应复用一个 ID');

export const strategySchema = z.strictObject({
  schema_version: z.enum(STRATEGY_SCHEMA_VERSIONS),
  tokens: z.strictObject({
    colors: namedEntries(z.strictObject({ value: z.string().regex(COLOR_RE) })),
    font_sizes: namedEntries(z.strictObject({ value: z.number().positive(), unit: z.literal(FONT_SIZE_UNIT) })),
  }),
  assets,
  nodes: nodesSchema,
}).superRefine((strategy, ctx) => {
  for (const [id, node] of Object.entries(strategy.nodes)) {
    if ('home' in node && strategy.schema_version !== '1.3.1') {
      ctx.addIssue({ code:'custom', message:'独立首页需要 1.3.1', path:['nodes', id, 'home'] });
    }
  }
});
export type Strategy = z.infer<typeof strategySchema>;
