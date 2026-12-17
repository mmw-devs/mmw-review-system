import type { Element } from '@xmldom/xmldom';
import { parseFragment, type DefaultTreeAdapterTypes as Html } from 'parse5';
import type { Docx } from './docx-package';
import { type Block, ConversionError } from './model';
import { attr, child, children, numberInRange, part, val, W } from './xml';

type Item = NonNullable<Block['list']>;
interface Counter {
  tag: Item['tag'];
  start: number;
  next: number;
  restart: number;
}

function unsupported(source: string): never {
  throw new ConversionError('E_NUMBERING', '列表编号定义缺失或无法完整表达，请检查列表格式与层级。', source);
}

function definitions(root: Element | undefined, tag: 'num' | 'abstractNum') {
  const result = new Map<string, Element>();
  for (const node of children(root, tag)) {
    const id = attr(node, tag + 'Id');
    if (!id || result.has(id)) unsupported('numbering.xml');
    result.set(id, node);
  }
  return result;
}

// 只解析实际使用的级别。导出模板经常为未使用级别填充空的编号样式。
function makeCounter(base: Element, instance: Element, depth: number, source: string): Counter {
  const sameLevel = (e: Element) => attr(e, 'ilvl') === String(depth);
  const overrides = children(instance, 'lvlOverride').filter(sameLevel);
  const levels = children(base, 'lvl').filter(sameLevel);
  if (levels.length > 1 || overrides.length > 1) unsupported(source);
  const override = overrides[0];
  const level = child(override, 'lvl') ?? levels[0];
  if (!level || !sameLevel(level) || child(level, 'lvlPicBulletId')) unsupported(source);
  const format = val(level, 'numFmt');
  const label = val(level, 'lvlText');
  if (format === 'decimal') {
    if (label !== undefined && label !== '%' + (depth + 1) + '.') unsupported(source);
  } else if (format === 'bullet') {
    if (label !== undefined && !/^[•●○◦▪▫·o–—\uF0B7\uF0A7-]$/u.test(label)) unsupported(source);
  } else unsupported(source);
  const start = numberInRange(val(override, 'startOverride') ?? val(level, 'start') ?? '0', 0, 2147483647, source);
  // lvlRestart 从 1 开始指代上层编号，0 表示不随上层重启。
  const restart = numberInRange(val(level, 'lvlRestart') ?? String(depth), 0, depth, source);
  return { tag: format === 'decimal' ? 'ol' : 'ul', start, next: start, restart };
}

/** 计数器按具体 numId 隔离，跨段落及 HTML 片段持续计数。 */
export class Numbering {
  private readonly abstracts: Map<string, Element>;
  private readonly instances: Map<string, Element>;
  private readonly counters = new Map<string, Map<number, Counter>>();

  constructor(doc: Docx) {
    const root = part(doc, 'numbering');
    if (root && (root.localName !== 'numbering' || root.namespaceURI !== W)) unsupported('numbering.xml');
    this.abstracts = definitions(root, 'abstractNum');
    this.instances = definitions(root, 'num');
  }

  next(numPr: Element | undefined, source: string): Block['list'] {
    if (!numPr) return;
    const id = val(numPr, 'numId');
    if (id === '0') return;
    const instance = id && this.instances.get(id);
    const baseId = instance && val(instance, 'abstractNumId');
    const base = baseId && this.abstracts.get(baseId);
    if (!id || !instance || !base) unsupported(source);
    const depth = numberInRange(val(numPr, 'ilvl') ?? '0', 0, 8, source);
    const levels = this.counters.get(id) ?? new Map<number, Counter>();
    const counter = levels.get(depth) ?? makeCounter(base, instance, depth, source);
    levels.set(depth, counter);
    this.counters.set(id, levels);
    for (const other of levels.values()) {
      if (other.restart === depth + 1) other.next = other.start;
    }
    if (counter.next > 2147483647) unsupported(source);
    return { id, depth, value: counter.next++, tag: counter.tag };
  }
}

export function renderBlocks(blocks: readonly Block[]): string {
  const open: Item[] = [];
  const out: string[] = [];
  function closeTo(length: number) {
    while (open.length > length) out.push(`</li></${open.pop()!.tag}>`);
  }
  for (const { html, list, source } of blocks) {
    if (!list) {
      closeTo(0);
      out.push(html);
      continue;
    }
    const { depth, tag, id, value } = list;
    if (depth > open.length) unsupported(source);
    closeTo(depth + 1);
    const current = open[depth];
    if (current && current.id === id && current.tag === tag && current.value + 1 === value) {
      out.push('</li>');
    } else {
      closeTo(depth);
      out.push(tag === 'ol' && value !== 1 ? `<ol start="${value}">` : `<${tag}>`);
    }
    open[depth] = list;
    out.push('<li>', html);
  }
  closeTo(0);
  return out.join('');
}

/** 从浏览器看到的列表独立计算每一项的级别和编号，不复用渲染器的计数逻辑。 */
export function verifyLists(html: string, items: readonly Item[], source: string): void {
  if (!items.length && !/<\/?(?:[ou]l|li)\b/iu.test(html)) return;
  function loss(): never {
    throw new ConversionError('E_CONTENT_LOSS', '列表项的顺序、编号或嵌套与原文不一致。', source);
  }
  let index = 0;
  function visit(node: Html.ChildNode, depth: number) {
    if (!('tagName' in node)) return;
    const tag = node.tagName;
    if (tag === 'li') loss();
    if (tag !== 'ol' && tag !== 'ul') {
      for (const child of node.childNodes) visit(child, depth);
      return;
    }
    const start = node.attrs.find(a => a.name === 'start')?.value;
    if (start !== undefined && (tag !== 'ol' || !/^\d+$/u.test(start))) loss();
    if (node.attrs.some(a => a.name === 'reversed' || a.name === 'type')) loss();
    let value = start === undefined ? 1 : Number(start);
    const first = index;
    for (const item of node.childNodes) {
      if ('value' in item && !item.value.trim()) continue;
      if (!('tagName' in item) || item.tagName !== 'li' || item.attrs.some(a => a.name === 'value')) loss();
      const expected = items[index++];
      if (!expected || expected.tag !== tag || expected.depth !== depth || expected.id !== items[first]?.id) loss();
      if (tag === 'ol' && expected.value !== value++) loss();
      for (const child of item.childNodes) visit(child, depth + 1);
    }
    if (index === first) loss();
  }
  for (const node of parseFragment(html, { onParseError: loss }).childNodes) visit(node, 0);
  if (index !== items.length) loss();
}
