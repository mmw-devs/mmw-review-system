import { readFileSync } from 'node:fs';
import { Ajv } from 'ajv';
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';

export interface UnitSpec {
  dutyId: string;
  unitId: string;
  kind: 'home' | 'phase';
}

export interface BodyNode {
  type: string;
  value?: string;
  children?: BodyNode[];
  url?: string;
  title?: string;
  alt?: string;
  id?: string;
  depth?: number;
  ordered?: boolean;
  start?: number;
  checked?: boolean | null;
  lang?: string;
  align?: Array<'left' | 'center' | 'right' | null>;
}

export interface Section {
  type: 'content' | 'mechanic' | 'solution' | 'note';
  id: string;
  title: string;
  mechanicId?: string;
  blocks: BodyNode[];
}

export interface ConvertedUnit extends UnitSpec {
  schemaVersion: 'md-json-poc/1';
  title: string;
  sections: Section[];
}

interface MdNode {
  type: string;
  value?: string;
  children?: MdNode[];
  url?: string;
  title?: string | null;
  alt?: string | null;
  identifier?: string;
  depth?: number;
  ordered?: boolean | null;
  start?: number | null;
  checked?: boolean | null;
  lang?: string | null;
  meta?: string | null;
  align?: Array<'left' | 'center' | 'right' | null>;
  position?: { start: { line: number; column: number } };
}

export class ConversionError extends Error {
  readonly code: string;
  readonly line: number | undefined;
  readonly column: number | undefined;

  constructor(code: string, message: string, position?: { line: number; column: number }) {
    super(message);
    this.name = 'ConversionError';
    this.code = code;
    this.line = position?.line;
    this.column = position?.column;
  }
}

const schema = JSON.parse(readFileSync(new URL('./unit.schema.json', import.meta.url), 'utf8')) as object;
const ajv = new Ajv({ allErrors: true, strict: true });
const checkSchema = ajv.compile(schema);
const parser = unified().use(remarkParse).use(remarkGfm);
const idPattern = /^[a-z][a-z0-9-]*$/;
const structuralPrefix = /^(机制|解法|注意)[：:]/u;
const structuredHeading = /^(机制|解法|注意)[：:]\s*(.+?)\s+\{#([^{}\s]+)\}\s*$/u;

function fail(code: string, message: string, node?: MdNode): never {
  throw new ConversionError(code, message, node?.position?.start);
}

function plainText(node: MdNode): string {
  if (node.type === 'html') fail('UNSUPPORTED_NODE', '不支持原始 HTML。', node);
  if (node.type === 'image' || node.type === 'imageReference') {
    fail('INVALID_HEADING', '标题不能包含图片。', node);
  }
  if (node.value !== undefined) return node.value;
  if (node.children) return node.children.map(plainText).join('');
  fail('UNSUPPORTED_NODE', `标题中不支持 ${node.type} 节点。`, node);
}

function safeLink(url: string, node?: MdNode): void {
  if (url.startsWith('#')) {
    if (!idPattern.test(url.slice(1))) fail('INVALID_ANCHOR', `无效锚点：${url}`, node);
    return;
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    fail('UNSAFE_LINK', `只支持当前文档锚点和 http/https/mailto 链接：${url}`, node);
  }
  if (!['http:', 'https:', 'mailto:'].includes(parsed.protocol)) {
    fail('UNSAFE_LINK', `不支持链接协议：${parsed.protocol}`, node);
  }
  if (/[\u0000-\u001f\u007f]/u.test(url)) fail('UNSAFE_LINK', '链接不能包含控制字符。', node);
}

function walkNodes(nodes: readonly BodyNode[], visit: (node: BodyNode) => void): void {
  for (const node of nodes) {
    visit(node);
    if (node.children) walkNodes(node.children, visit);
  }
}

/** Runtime validation is deliberately separate from TypeScript's static types. */
export function validateUnit(value: unknown): asserts value is ConvertedUnit {
  if (!checkSchema(value)) {
    const details = (checkSchema.errors ?? []).slice(0, 4)
      .map((error) => `${error.instancePath || '/'} ${error.message ?? ''}`).join('; ');
    throw new ConversionError('SCHEMA_INVALID', `业务 JSON 不符合 PoC 契约：${details}`);
  }
  const unit = value as ConvertedUnit;
  const ids = new Set<string>();
  const mechanics = new Set<string>();
  const links: string[] = [];
  const registerId = (id: string): void => {
    if (ids.has(id)) throw new ConversionError('DUPLICATE_ID', `重复 ID：${id}`);
    ids.add(id);
  };
  for (const section of unit.sections) {
    registerId(section.id);
    if (section.type === 'mechanic') mechanics.add(section.id);
    if (section.type === 'solution' && (!section.mechanicId || !mechanics.has(section.mechanicId))) {
      throw new ConversionError('INVALID_MECHANIC_REFERENCE', `解法 ${section.id} 未引用前面的机制。`);
    }
    if (section.type !== 'solution' && section.mechanicId !== undefined) {
      throw new ConversionError('INVALID_MECHANIC_REFERENCE', '只有解法区块使用 mechanicId。');
    }
    walkNodes(section.blocks, (node) => {
      if (node.type === 'heading' && node.id) registerId(node.id);
      if (node.type === 'link' && node.url) {
        safeLink(node.url);
        if (node.url.startsWith('#')) links.push(node.url.slice(1));
      }
      if (node.type === 'table') {
        const rows = node.children ?? [];
        const columns = rows[0]?.children?.length ?? 0;
        if (!columns || rows.some((row) => row.children?.length !== columns) || node.align?.length !== columns) {
          throw new ConversionError('INVALID_TABLE', '表格各行列数和对齐定义必须一致。');
        }
      }
    });
  }
  for (const id of links) {
    if (!ids.has(id)) throw new ConversionError('MISSING_ANCHOR', `锚点不存在：#${id}`);
  }
}

/** Converts a single explicitly identified unit; source titles never choose its identity. */
export function convertMarkdown(markdown: string, spec: UnitSpec): ConvertedUnit {
  if (!spec || !idPattern.test(spec.dutyId) || !idPattern.test(spec.unitId) || !['home', 'phase'].includes(spec.kind)) {
    throw new ConversionError('INVALID_SPEC', '副本、单元和类型必须由有效的固定单元配置提供。');
  }
  const root = parser.parse(markdown) as MdNode;
  const sourceNodes = root.children ?? [];
  const definitions = new Map<string, MdNode>();
  const registerDefinitions = (node: MdNode): void => {
    if (node.type === 'definition' && node.identifier) {
      if (!definitions.has(node.identifier)) definitions.set(node.identifier, node);
    }
    for (const child of node.children ?? []) registerDefinitions(child);
  };
  registerDefinitions(root);
  const visibleNodes = sourceNodes.filter((node) => node.type !== 'definition');
  const titles = visibleNodes.filter((node) => node.type === 'heading' && node.depth === 1);
  if (titles.length !== 1) {
    fail(titles.length ? 'MULTIPLE_TITLES' : 'TITLE_REQUIRED', '文档必须且只能包含一个一级标题。', titles[1] ?? visibleNodes[0]);
  }
  const titleNode = titles[0]!;
  if (visibleNodes[0] !== titleNode) fail('TITLE_REQUIRED', '文档第一个正文块必须是一级标题。', visibleNodes[0]);
  const title = plainText(titleNode).trim();
  if (!title) fail('TITLE_REQUIRED', '一级标题不能为空。', titleNode);

  const ids = new Set<string>();
  const links: Array<{ id: string; source: MdNode }> = [];
  const registerId = (id: string, source: MdNode): void => {
    if (!idPattern.test(id)) fail('INVALID_ID', `无效 ID：${id}`, source);
    if (ids.has(id)) fail('DUPLICATE_ID', `重复 ID：${id}`, source);
    ids.add(id);
  };
  const mapNode = (node: MdNode): BodyNode => {
    const result: BodyNode = { type: node.type };
    switch (node.type) {
      case 'text': case 'inlineCode':
        result.value = node.value ?? '';
        return result;
      case 'code':
        if (node.meta) fail('UNSUPPORTED_NODE', 'PoC 不支持代码块附加属性。', node);
        result.value = node.value ?? '';
        if (node.lang) result.lang = node.lang;
        return result;
      case 'paragraph': case 'strong': case 'emphasis': case 'delete': case 'blockquote':
      case 'tableRow': case 'tableCell':
        result.children = (node.children ?? []).filter((child) => child.type !== 'definition').map(mapNode);
        return result;
      case 'heading': {
        result.depth = node.depth ?? 2;
        const text = plainText(node);
        const suffix = /\s+\{#([^{}\s]+)\}\s*$/u.exec(text);
        if (suffix) {
          registerId(suffix[1]!, node);
          result.id = suffix[1]!;
          const copied = structuredClone(node);
          const trimSuffix = (current: MdNode): boolean => {
            if (current.type === 'text' && current.value?.includes(suffix[0])) {
              current.value = current.value.slice(0, current.value.lastIndexOf(suffix[0]));
              return true;
            }
            return [...(current.children ?? [])].reverse().some(trimSuffix);
          };
          if (!trimSuffix(copied)) fail('INVALID_ID', '锚点必须是标题末尾的普通文本。', node);
          result.children = (copied.children ?? []).map(mapNode);
        } else {
          result.children = (node.children ?? []).map(mapNode);
        }
        return result;
      }
      case 'link': case 'image':
      case 'linkReference': case 'imageReference': {
        const reference = node.type.endsWith('Reference');
        const definition = reference ? definitions.get(node.identifier ?? '') : node;
        if (!definition?.url) fail('UNRESOLVED_REFERENCE', '无法解析链接或图片引用。', node);
        const image = node.type === 'image' || node.type === 'imageReference';
        result.type = image ? 'image' : 'link';
        result.url = definition.url;
        if (definition.title !== null && definition.title !== undefined) result.title = definition.title;
        if (image) result.alt = node.alt ?? '';
        else {
          safeLink(result.url, node);
          if (result.url.startsWith('#')) links.push({ id: result.url.slice(1), source: node });
          result.children = (node.children ?? []).map(mapNode);
        }
        return result;
      }
      case 'list':
        result.ordered = node.ordered ?? false;
        if (result.ordered) result.start = node.start ?? 1;
        result.children = (node.children ?? []).map(mapNode);
        return result;
      case 'listItem':
        if (node.checked !== undefined && node.checked !== null) result.checked = node.checked;
        result.children = (node.children ?? []).filter((child) => child.type !== 'definition').map(mapNode);
        return result;
      case 'table':
        result.align = node.align ?? [];
        result.children = (node.children ?? []).map(mapNode);
        return result;
      case 'break': case 'thematicBreak':
        return result;
      default:
        fail('UNSUPPORTED_NODE', `不支持 ${node.type} 节点，不能静默丢弃。`, node);
    }
  };

  const sections: Section[] = [];
  let current: Section | undefined;
  let activeMechanic: string | undefined;
  let contentSectionCount = 0;
  const defaultSection = (node: MdNode): Section => {
    if (!current) {
      registerId('overview', node);
      current = { type: 'content', id: 'overview', title: '正文', blocks: [] };
      sections.push(current);
    }
    return current;
  };
  for (const node of visibleNodes.slice(1)) {
    if (node.type === 'heading') {
      const text = plainText(node).trim();
      if (structuralPrefix.test(text)) {
        const match = structuredHeading.exec(text);
        if (!match) fail('INVALID_HEADING', '结构标题必须使用“机制/解法/注意：名称 {#固定id}”。', node);
        const [, label, headingTitle, id] = match;
        if ((label === '机制' && node.depth !== 2) || (label === '解法' && node.depth !== 3)
          || (label === '注意' && node.depth !== 2 && node.depth !== 3)) {
          fail('INVALID_HEADING', '机制使用二级标题，解法使用三级标题，注意使用二级或三级标题。', node);
        }
        if (label === '解法' && !activeMechanic) {
          fail('SOLUTION_WITHOUT_MECHANIC', '解法必须属于前面明确的机制。', node);
        }
        registerId(id!, node);
        const type = label === '机制' ? 'mechanic' : label === '解法' ? 'solution' : 'note';
        current = { type, id: id!, title: headingTitle!.trim(), blocks: [] };
        if (type === 'solution') current.mechanicId = activeMechanic!;
        if (type === 'mechanic') activeMechanic = id;
        else if (node.depth === 2) activeMechanic = undefined;
        sections.push(current);
        continue;
      }
      if (node.depth === 2) {
        activeMechanic = undefined;
        const contentId = `content-${++contentSectionCount}`;
        registerId(contentId, node);
        current = { type: 'content', id: contentId, title: '正文', blocks: [] };
        sections.push(current);
      }
    }
    defaultSection(node).blocks.push(mapNode(node));
  }
  for (const link of links) {
    if (!ids.has(link.id)) fail('MISSING_ANCHOR', `锚点不存在：#${link.id}`, link.source);
  }
  const unit: ConvertedUnit = { schemaVersion: 'md-json-poc/1', ...spec, title, sections };
  validateUnit(unit);
  return unit;
}

export function imageReferences(unit: ConvertedUnit): string[] {
  validateUnit(unit);
  const urls: string[] = [];
  for (const section of unit.sections) {
    walkNodes(section.blocks, (node) => {
      if (node.type === 'image') urls.push(node.url!);
    });
  }
  return urls;
}

export function rewriteImages(unit: ConvertedUnit, mapping: ReadonlyMap<string, string>): ConvertedUnit {
  validateUnit(unit);
  const output = structuredClone(unit);
  for (const section of output.sections) {
    walkNodes(section.blocks, (node) => {
      if (node.type !== 'image') return;
      const replacement = mapping.get(node.url!);
      if (!replacement) throw new ConversionError('MISSING_IMAGE_MAPPING', `图片没有产物映射：${node.url}`);
      node.url = replacement;
    });
  }
  validateUnit(output);
  return output;
}
