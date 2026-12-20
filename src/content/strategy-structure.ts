// 独立发布给攻略站。这里的约束只描述攻略数据，不依赖转换器、校验库或页面组件。
export const STRATEGY_SCHEMA_VERSION = '1.0.0';
export const LOCAL_ID_RE = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/u;
export const ASSET_PATH_RE = /^assets\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.[A-Za-z0-9]+$/u;
export const FONT_SIZE_UNIT = 'px';
export const COLOR_RE = /^#[0-9a-fA-F]{6}$/u;
export const TOP_LEVEL_FIELDS = ['schema_version', 'tokens', 'assets', 'nodes'] as const;
export const RECOMMEND_SOLUTION_MARKERS = ['（推荐）', '(推荐)'] as const;

export function hasVisibleText(value: string): boolean {
  return /[^\p{White_Space}\p{Default_Ignorable_Code_Point}]/u.test(value);
}

export function isHttpUrl(value: unknown): value is string {
  if (typeof value !== 'string' || !/^https?:\/\/[^/?#]/i.test(value) || /[\s\\\x00-\x1f\x7f]/u.test(value)) return false;
  const url = URL.parse(value);
  return !!url && !url.username && !url.password;
}

export type FieldDefinition = {
  name: string;
  required: boolean;
  label: string;
} & (
  | { type: 'text' | 'string' | 'title' | 'content' | 'asset' | 'httpUrl' }
  | { type: 'enum'; values: readonly [string, ...string[]] }
);

const heading = { name: 'title', type: 'title', required: true, label: '标题' } as const;
const optionalTitle = { ...heading, required: false } as const;
const section = [
  optionalTitle,
  { name: 'content', type: 'content', required: true, label: '正文' },
] as const;

// 同一父级下，childKinds 依次列出可直接归属的块，顺序与阅读顺序一致。
export const BLOCK_DEFINITIONS = {
  duty: {
    label: '副本块', example: 'demo', childKinds: ['phase'], requiresChild: true,
    fields: [
      { name: 'name', type: 'text', required: true, label: '副本名称' },
      { ...heading, label: '完整文档标题' },
      { name: 'short', type: 'text', required: false, label: '副本简称' },
      { name: 'type', type: 'enum', required: false, label: '副本分类', values: ['raid', 'ultimate', 'trial'] },
      { name: 'description', type: 'string', required: false, label: '页面简介' },
      { name: 'banner', type: 'asset', required: false, label: '封面' },
      { name: 'videoLink', type: 'httpUrl', required: false, label: '视频攻略' },
      { name: 'docLink', type: 'httpUrl', required: false, label: '原文档' },
      { name: 'introduction', type: 'content', required: false, label: '引言和攻略须知' },
      { name: 'preparation', type: 'content', required: false, label: '战前准备' },
    ],
  },
  phase: {
    label: '阶段块', example: 'demo-p1', childKinds: ['content', 'desc', 'group', 'mechanic'],
    fields: [heading], requiresContent: true,
  },
  mechanic: {
    label: '机制块', example: 'demo-p1-m01', childKinds: ['content', 'desc', 'group'], fields: [heading],
  },
  desc: { label: '说明块', example: 'demo-p1-m01-desc01', childKinds: [], fields: section },
  content: { label: '正文块', example: 'demo-p1-content01', childKinds: [], fields: section },
  group: {
    label: '解法块', example: 'demo-p1-m01-g01', childKinds: ['solution'], fields: [optionalTitle],
    requiresChild: true,
  },
  solution: { label: '方案块', example: 'demo-p1-m01-g01-s01', childKinds: [], fields: section },
} as const;

export type NodeKind = keyof typeof BLOCK_DEFINITIONS;
export const STRUCTURAL_KINDS = Object.keys(BLOCK_DEFINITIONS) as NodeKind[];
export interface BlockDefinition {
  label: string;
  example: string;
  childKinds: readonly NodeKind[];
  fields: readonly FieldDefinition[];
  requiresChild?: boolean;
  requiresContent?: boolean;
}

export function blockDefinition(kind: NodeKind): BlockDefinition {
  return BLOCK_DEFINITIONS[kind];
}

// 捕获的编号保留为字符串，避免较长编号和阶段小编号失真。
export const STRUCTURAL_ID_RE = /^(?<duty>[a-z0-9]+(?:_[a-z0-9]+)*)(?:-p(?<phase>[1-9][0-9]*)(?:\.(?<subphase>[1-9][0-9]*))?(?:-m(?<mechanic>0[1-9]|[1-9][0-9]+))?(?:-(?:(?<blockKind>desc|content)(?<block>0[1-9]|[1-9][0-9]+)|g(?<group>0[1-9]|[1-9][0-9]+)(?:-s(?<solution>0[1-9]|[1-9][0-9]+))?))?)?(?![\s\S])/u;

export function parseStructuralId(id: string) {
  const fields = STRUCTURAL_ID_RE.exec(id)?.groups;
  if (!fields?.duty) return undefined;

  const { duty, phase, subphase, mechanic, blockKind, block, group, solution } = fields;
  let kind: NodeKind = 'duty';
  if (solution) kind = 'solution';
  else if (group) kind = 'group';
  else if (blockKind === 'desc' || blockKind === 'content') kind = blockKind;
  else if (mechanic) kind = 'mechanic';
  else if (phase) kind = 'phase';

  return {
    duty, phase, subphase, mechanic, blockKind, block, group, solution, kind,
    parentId: phase ? id.slice(0, id.lastIndexOf('-')) : undefined,
    phaseId: phase ? `${duty}-p${phase}${subphase ? '.' + subphase : ''}` : undefined,
  };
}

export function formatIndex(n: number): string {
  if (!Number.isSafeInteger(n) || n < 1) throw new RangeError('编号须为正的安全整数');
  return String(n).padStart(2, '0');
}

function compare(a = '', b = ''): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// 同一层级内编号格式唯一，先比位数再按字典序比较即可。
function compareNumber(a = '', b = ''): number {
  return a.length - b.length || compare(a, b);
}

export function compareStructuralIds(left: string, right: string): number {
  const a = parseStructuralId(left);
  const b = parseStructuralId(right);
  if (!a || !b) throw new RangeError('结构 ID 格式错误');
  return compare(a.duty, b.duty)
    || compareNumber(a.phase, b.phase)
    || compareNumber(a.subphase, b.subphase)
    || compareNumber(a.mechanic, b.mechanic)
    || compareNumber(a.group, b.group)
    || compareNumber(a.solution, b.solution)
    || compare(a.blockKind, b.blockKind)
    || compareNumber(a.block, b.block);
}

export type ParsedId = NonNullable<ReturnType<typeof parseStructuralId>>;

/** 检查完整的内容块表。字段值和正文内容由调用方单独校验。 */
export function indexStructure(nodes: Readonly<Record<string, unknown>>) {
  const parsedNodes = new Map<string, ParsedId>();
  const childrenIndex = new Map<string, string[]>();
  const issues: { id?: string; message: string }[] = [];
  const populated = new Set<string>();
  let roots = 0;
  for (const [id, node] of Object.entries(nodes)) {
    const parsed = parseStructuralId(id);
    if (!parsed) {
      issues.push({ id, message: '结构 ID 格式错误' });
      continue;
    }
    parsedNodes.set(id, parsed);
    const { parentId, phaseId, kind } = parsed;
    if (parentId) {
      const siblings = childrenIndex.get(parentId) ?? [];
      siblings.push(id);
      childrenIndex.set(parentId, siblings);
    } else {
      roots++;
    }
    if (phaseId && node && typeof node === 'object' && blockDefinition(kind).fields.some(
      field => field.type === 'content' && Object.hasOwn(node, field.name),
    )) populated.add(phaseId);
  }
  if (roots !== 1) issues.push({ message: '整篇攻略须属于唯一副本' });
  for (const [id, { kind, parentId }] of parsedNodes) {
    if (parentId) {
      const parent = parsedNodes.get(parentId);
      if (!parent) issues.push({ id, message: '缺少直接上级内容块 ' + parentId });
      else if (!blockDefinition(parent.kind).childKinds.includes(kind)) {
        issues.push({ id, message: `${kind} 不能直接放在 ${parent.kind} 内` });
      }
    }
    const definition = blockDefinition(kind);
    if (definition.requiresChild && !childrenIndex.has(id)) {
      issues.push({ id, message: kind === 'duty' ? '攻略至少需要一个阶段' : '解法缺少有效方案' });
    }
    if (definition.requiresContent && !populated.has(id)) issues.push({ id, message: '阶段缺少有效正文' });
  }
  for (const siblings of childrenIndex.values()) siblings.sort(compareStructuralIds);
  return { parsedNodes, childrenIndex, issues };
}
