import { parseFragment } from 'parse5';
import { z } from 'zod';
import { parseStructuralId, type NodeKind } from './structural-id';

export const LOCAL_ID_RE = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/u;
const localId = z.string().regex(LOCAL_ID_RE);
const visible = /[^\p{White_Space}\p{Default_Ignorable_Code_Point}]/u;
const nonBlank = z.string().regex(visible);

export function isHttpUrl(value: string): boolean {
  if (!/^https?:\/\/[^/?#]/i.test(value) || /[\s\\\x00-\x1f\x7f]/u.test(value)) return false;
  const url = URL.parse(value);
  return !!url && !url.username && !url.password;
}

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
    if (node.tagName === 'img' && node.attrs.some(a => a.name === 'data-asset' && LOCAL_ID_RE.test(a.value))) {
      image = true;
    }
    for (let i = node.childNodes.length - 1; i >= 0; i--) stack.push(node.childNodes[i]!);
  }
  return { text: text.join(''), image };
}

export function htmlText(html: string): string {
  return inspectHtml(html).text;
}

const title = z.string().refine(html => visible.test(htmlText(html)), '标题须有实质文字');
const body = z.string().refine(html => {
  const { text, image } = inspectHtml(html);
  return image || visible.test(text);
}, '正文须有实质文字或图片');

const httpLink = z.string().refine(isHttpUrl, '链接须为无账号密码的 HTTP(S) 地址');
const metadata = {
  name: nonBlank,
  short: nonBlank.optional(),
  type: z.enum(['raid', 'ultimate', 'trial']).optional(),
  description: z.string().optional(),
  videoLink: httpLink.optional(),
  docLink: httpLink.optional(),
};

export const submissionSchema = z.strictObject({
  ...metadata,
  duty: z.string().refine(id => parseStructuralId(id)?.kind === 'duty', '副本短 ID 格式错误'),
  banner: nonBlank.regex(/^(?!\.{1,2}$)[^\\/:*\x00-\x1f?"<>|]+$/u, '封面须使用附件名').optional(),
});
export type Submission = z.infer<typeof submissionSchema>;

const heading = z.strictObject({ title });
const section = z.strictObject({ title: title.optional(), content: body });
const nodeSchemas = {
  duty: z.strictObject({
    ...metadata, title, banner: localId.optional(),
    introduction: body.optional(), preparation: body.optional(),
  }),
  phase: heading,
  mechanic: heading,
  desc: section,
  content: section,
  group: z.strictObject({ title: title.optional() }),
  solution: section,
} satisfies Record<NodeKind, z.ZodType>;

export type DutyNode = z.infer<typeof nodeSchemas.duty>;
export type StrategyNode = z.infer<(typeof nodeSchemas)[NodeKind]>;

// 动态键决定节点结构。先校验各节点，再核对集合，避免依赖 JSON 键顺序。
const nodesSchema = z.custom<Record<string, unknown>>(
  value => value !== null && typeof value === 'object'
    && [null, Object.prototype].includes(Object.getPrototypeOf(value)),
  '内容块表须为对象',
).transform((nodes, ctx) => {
  const result: Record<string, StrategyNode> = {};
  const duties = new Set<string>();
  const phases = new Set<string>();
  const populated = new Set<string>();
  const groups = new Set<string>();
  const withSolutions = new Set<string>();
  const recommended = new Set<string>();

  function report(message: string, ...path: string[]) {
    ctx.addIssue({ code: 'custom', message, path });
  }

  for (const [id, value] of Object.entries(nodes)) {
    const parsed = parseStructuralId(id);
    if (!parsed) {
      report('结构 ID 格式错误', id);
      continue;
    }
    const { kind, duty, parentId, phaseId } = parsed;
    duties.add(duty);
    if (parentId && !Object.hasOwn(nodes, parentId)) report('缺少直接上级内容块', id);
    if (kind === 'phase') phases.add(id);
    if (kind === 'group') groups.add(id);

    const check = nodeSchemas[kind].safeParse(value);
    if (!check.success) {
      for (const issue of check.error.issues) report(issue.message, id, ...issue.path.map(String));
      continue;
    }
    const node = check.data;
    result[id] = node;
    if (phaseId && 'content' in node) populated.add(phaseId);
    if (kind === 'solution' && parentId) {
      withSolutions.add(parentId);
      const name = node.title && htmlText(node.title);
      if (name && (name.includes('（推荐）') || name.includes('(推荐)'))) {
        if (recommended.has(parentId)) report('同一解法下有多个推荐方案', id, 'title');
        recommended.add(parentId);
      }
    }
  }
  if (duties.size !== 1) report('整篇攻略须属于唯一副本');
  if (!phases.size) report('攻略至少需要一个阶段');
  for (const id of phases) if (!populated.has(id)) report('阶段缺少有效正文', id);
  for (const id of groups) if (!withSolutions.has(id)) report('解法缺少有效方案', id);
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
  path: z.string().regex(/^assets\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.[A-Za-z0-9]+$/u),
})).refine(entries => new Set(Object.values(entries).map(a => a.path)).size === Object.keys(entries).length,
  '同一路径的资源应复用一个 ID');

export const strategySchema = z.strictObject({
  schema_version: z.literal('1.0.0'),
  tokens: z.strictObject({
    colors: namedEntries(z.strictObject({ value: z.string().regex(/^#[0-9a-fA-F]{6}$/u) })),
    font_sizes: namedEntries(z.strictObject({ value: z.number().positive(), unit: z.literal('px') })),
  }),
  assets,
  nodes: nodesSchema,
});
export type Strategy = z.infer<typeof strategySchema>;
