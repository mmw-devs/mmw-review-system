// 独立发布给攻略站。这里的约束只描述攻略数据，不依赖转换器、校验库或页面组件。
export const LEGACY_STRATEGY_SCHEMA_VERSION = '1.1.0';
export const STRATEGY_SCHEMA_VERSION = '1.3.1';
export const STRATEGY_SCHEMA_VERSIONS = [LEGACY_STRATEGY_SCHEMA_VERSION, '1.2.0', '1.3.0', STRATEGY_SCHEMA_VERSION] as const;
export const LOCAL_ID_RE = /^[a-z0-9]+(?:[-_][a-z0-9]+)*$/u;
export const ASSET_PATH_RE = /^assets\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+(?:\.scene\.json|\.[A-Za-z0-9]+)$/u;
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
  | { type: 'text' | 'string' | 'title' | 'content' | 'asset' | 'httpUrl' | 'home' }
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
      { name: 'home', type: 'home', required: false, label: '独立副本首页' },
      { name: 'preparation', type: 'content', required: false, label: '战前准备' },
    ],
  },
  phase: {
    label: '阶段块', example: 'demo-p1', childKinds: ['mechanic'], fields: [heading], requiresChild: true,
  },
  mechanic: {
    label: '机制块', example: 'demo-p1-m01', childKinds: ['principle', 'solution'], fields: [heading], requiresChild: true,
  },
  principle: { label: '原理块', example: 'demo-p1-m01-pr01', childKinds: [], fields: section },
  solution: { label: '解法块', example: 'demo-p1-m01-s01', childKinds: [], fields: section },
} as const;

export type NodeKind = keyof typeof BLOCK_DEFINITIONS;
export const STRUCTURAL_KINDS = Object.keys(BLOCK_DEFINITIONS) as NodeKind[];
export interface BlockDefinition {
  label: string;
  example: string;
  childKinds: readonly NodeKind[];
  fields: readonly FieldDefinition[];
  requiresChild?: boolean;
}

export function blockDefinition(kind: NodeKind): BlockDefinition {
  return BLOCK_DEFINITIONS[kind];
}

// 捕获的编号保留为字符串，避免较长编号和阶段小编号失真。
export const STRUCTURAL_ID_RE = /^(?<duty>[a-z0-9]+(?:_[a-z0-9]+)*)(?:-p(?<phase>[1-9][0-9]*)(?:\.(?<subphase>[1-9][0-9]*))?(?:-m(?<mechanic>0[1-9]|[1-9][0-9]+)(?:-pr(?<principle>0[1-9]|[1-9][0-9]+)|-s(?<solution>0[1-9]|[1-9][0-9]+))?)?)?(?![\s\S])/u;

export function parseStructuralId(id: string) {
  const fields = STRUCTURAL_ID_RE.exec(id)?.groups;
  if (!fields?.duty) return undefined;

  const { duty, phase, subphase, mechanic, principle, solution } = fields;
  let kind: NodeKind = 'duty';
  if (solution) kind = 'solution';
  else if (principle) kind = 'principle';
  else if (mechanic) kind = 'mechanic';
  else if (phase) kind = 'phase';

  return {
    duty, phase, subphase, mechanic, principle, solution, kind,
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
    // 机制和原理都没有解法编号，先排在所有解法前面。
    || compareNumber(a.solution, b.solution)
    || compareNumber(a.principle, b.principle);
}

export type ParsedId = NonNullable<ReturnType<typeof parseStructuralId>>;

/** 检查完整的内容块表。字段值和正文内容由调用方单独校验。 */
export function indexStructure(nodes: Readonly<Record<string, unknown>>) {
  const parsedNodes = new Map<string, ParsedId>();
  const childrenIndex = new Map<string, string[]>();
  const issues: { id?: string; message: string }[] = [];
  let roots = 0;
  for (const id of Object.keys(nodes)) {
    const parsed = parseStructuralId(id);
    if (!parsed) {
      issues.push({ id, message: '结构 ID 格式错误' });
      continue;
    }
    parsedNodes.set(id, parsed);
    const { parentId } = parsed;
    if (parentId) {
      const siblings = childrenIndex.get(parentId) ?? [];
      siblings.push(id);
      childrenIndex.set(parentId, siblings);
    } else {
      roots++;
    }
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
      const allowed = definition.childKinds.map(child => blockDefinition(child).label).join('或');
      issues.push({ id, message: definition.label + '至少需要一个' + allowed });
    }
  }
  for (const siblings of childrenIndex.values()) siblings.sort(compareStructuralIds);
  return { parsedNodes, childrenIndex, issues };
}

export interface DutyHome {
  cheatSheet?: string;
  timelineImage?: string;
  waymarks?: { download: string; preview: string; instructions: string };
  macros?: { name?: string; lines: string[] }[];
  references?: { title: string; url: string }[];
  credits?: { name: string; role?: string; avatar?: string; url?: string }[];
}

// 共享字段遍历，HTML、资源和链接仍交给宿主的正文校验器处理。
export type HomeField = { name: string; type: 'asset' | 'content' | 'httpUrl'; value: string };
export function inspectHome(input: unknown) {
  const issues: { path: string; message: string }[] = [];
  const fields: HomeField[] = [];
  function error(path: string, message: string) { issues.push({ path, message }); }
  function object(value: unknown, path: string, keys: string[]) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      error(path, '须为对象');
      return;
    }
    for (const key of Object.keys(value)) if (!keys.includes(key)) error(path + '/' + key, '未知首页字段');
    return value as Record<string, unknown>;
  }
  function field(value: unknown, name: string, type: HomeField['type'] | 'text') {
    if (typeof value !== 'string' || !hasVisibleText(value)) return error(name, '须为非空文字');
    if (type === 'asset' && !LOCAL_ID_RE.test(value)) error(name, '资源 ID 格式错误');
    if (type === 'httpUrl' && !isHttpUrl(value)) error(name, '须为无账号密码的 HTTP(S) 地址');
    if (type !== 'text') fields.push({ name, type, value });
  }
  const home = object(input, '', ['cheatSheet', 'timelineImage', 'waymarks', 'macros', 'references', 'credits']);
  if (home) {
    if (!Object.keys(home).length) error('', '首页至少需要一个栏目');
    for (const key of ['cheatSheet', 'timelineImage']) if (key in home) field(home[key], key, 'content');
    if ('waymarks' in home) {
      const w = object(home.waymarks, 'waymarks', ['download', 'preview', 'instructions']);
      if (w) {
        field(w.download, 'waymarks/download', 'asset');
        field(w.preview, 'waymarks/preview', 'content');
        field(w.instructions, 'waymarks/instructions', 'content');
      }
    }
    const lists = { macros: ['name', 'lines'], references: ['title', 'url'], credits: ['name', 'role', 'avatar', 'url'] };
    for (const [key, keys] of Object.entries(lists)) {
      if (!(key in home)) continue;
      const items = home[key];
      if (!Array.isArray(items) || !items.length) { error(key, '须为非空数组'); continue; }
      items.forEach((item, i) => {
        const path = key + '/' + i;
        const row = object(item, path, keys);
        if (!row) return;
        for (const k of keys) {
          const name = path + '/' + k;
          const value = row[k];
          if (k === 'lines') {
            if (!Array.isArray(value) || !value.some(line => typeof line === 'string' && hasVisibleText(line))) {
              error(name, '宏至少包含一行有效文字');
            } else value.forEach((line, j) => {
              if (typeof line !== 'string' || /[\r\n\0]/u.test(line)) error(name + '/' + j, '每个元素只能保存一行文字');
            });
          } else if (k in row || key === 'references' || (key === 'credits' && k === 'name')) {
            field(value, name, k === 'avatar' ? 'asset' : k === 'url' ? 'httpUrl' : 'text');
          }
        }
      });
    }
  }
  return { issues, fields };
}

type HomeElement = { nodeName: string; value?: string; childNodes?: readonly HomeElement[] };
export function validHomeBody(name: string, root: HomeElement) {
  const children = (e: HomeElement) => (e.childNodes ?? []).filter(n => n.nodeName !== '#text' || n.value?.trim());
  const blocks = children(root);
  if (!blocks.length) return false;
  if (name === 'waymarks/instructions') {
    return blocks.every(n => n.nodeName === 'ol' && children(n).length && children(n).every(c => c.nodeName === 'li'));
  }
  return blocks.every(n => n.nodeName === 'figure' && ['img', 'img,figcaption'].includes(children(n).map(c => c.nodeName).join(',')));
}
