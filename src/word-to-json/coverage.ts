import { parseFragment, type DefaultTreeAdapterTypes as Html } from 'parse5';
import { parseStructuralId } from '../content/strategy-structure';
import { ConversionError, type Block, type Issue, type Profile } from './model';
import { convertInlineRoles, roleMarker, type RoleReplacement } from './inline-roles';
import { IMPLICIT_MECHANIC_TITLE, type PlanNode } from './structure';
import type { Inventory } from './inventory';
import type { readWord } from './word-reader';
import { verifyLists } from './lists';
import { renderBody } from './notes';
import { escapeHtml } from './xml';

function loss(source: string): never {
  throw new ConversionError('E_CONTENT_LOSS', '原文与输出的文字、图片、链接、表格或顺序不一致。', source);
}

// 逐片段复核实体解码后的字符和图文交错顺序。图片去重不影响出现次数。
export function verifyFragment(html: string, records: Inventory[], source: string, title: boolean,
  changes: readonly RoleReplacement[][] = []) {
  const expected: Inventory = { text:'', images:[], links:[], boundaries:[], merged:[], lists:[] };
  const replacements: RoleReplacement[] = [];
  if (changes.length && changes.length !== records.length) loss(source);
  for (const [index,record] of records.entries()) {
    const start = expected.text.length;
    for (const change of changes[index] ?? []) {
      if (title || change.offset < 0 || !record.text.startsWith(change.original, change.offset)
        || roleMarker(change.original) !== change.marker) loss(source);
      replacements.push({ ...change, offset:start + change.offset });
    }
    for (const { offset, id } of record.images) expected.images.push({ offset:start + offset, id });
    for (const { offset, href } of record.links) expected.links.push({ offset:start + offset, href });
    expected.text += record.text;
    for (const mark of record.boundaries) expected.boundaries.push(mark.replace(/\d+$/, n => String(start + Number(n))));
    for (const item of record.lists) expected.lists.push(item);
  }
  let text = '';
  let images = 0, links = 0, boundary = 0, replacement = 0;
  function mark(kind: string) {
    if (expected.boundaries[boundary++] !== kind + ':' + text.length) loss(source);
  }
  // 逐个核实生成的标记，再按源词长度计算图片和容器的偏移。
  // 双写括号始终是原文字面量，不能靠猜图标名称来恢复缩写。
  function restore(value: string) {
    const braces = /[{}]/gu;
    let cursor = 0;
    for (let match = braces.exec(value); match; match = braces.exec(value)) {
      text += value.slice(cursor, match.index);
      if (value[match.index + 1] === match[0]) {
        text += match[0];
        cursor = match.index + 2;
      } else {
        const change = replacements[replacement++];
        if (!change || text.length !== change.offset || !value.startsWith(change.marker, match.index)) loss(source);
        text += change.original;
        cursor = match.index + change.marker.length;
      }
      braces.lastIndex = cursor;
    }
    text += value.slice(cursor);
  }
  function visit(node: Html.ChildNode, verbatim = title) {
    if ('value' in node) {
      if (verbatim) text += node.value;
      else restore(node.value);
      return;
    }
    if (!('tagName' in node)) return;
    const attr = (name: string) => node.attrs.find(a => a.name === name)?.value;
    if (node.tagName === 'br') text += '\n';
    if (node.tagName === 'img') {
      mark('img');
      const image = expected.images[images++];
      if (image?.offset !== text.length || image.id !== attr('data-asset')) loss(source);
    }
    if (node.tagName === 'a') {
      const link = expected.links[links++];
      if (link?.offset !== text.length || link.href !== attr('href')) loss(source);
    }
    const kind = /^(?:p|pre|h[1-6])$/.test(node.tagName) ? 'p'
      : node.tagName === 'table' ? 'tbl' : node.tagName === 'tr' ? 'tr'
      : node.tagName === 'td' || node.tagName === 'th' ? 'tc' : node.tagName === 'a' ? 'hyperlink' : '';
    if (kind) mark(kind);
    for (const child of node.childNodes) visit(child, verbatim || node.tagName === 'pre' || node.tagName === 'code');
    if (kind) mark('/' + kind);
  }
  if (title) mark('p');
  for (const node of parseFragment(html).childNodes) visit(node);
  if (title) mark('/p');
  if (text !== expected.text || images !== expected.images.length || links !== expected.links.length ||
      boundary !== expected.boundaries.length || replacement !== replacements.length) loss(source);
  if (expected.lists.length || html.includes('<li>')) verifyLists(html, expected.lists, source);
}

export function assemble(plan: Record<string, PlanNode>, word: ReturnType<typeof readWord>, profile: Profile, issues: Issue[]) {
  const macros: { lines: string[] }[] = [];
  const positions = new Map(word.blocks.map((b, index) => [b.source, index]));
  const targets = new Map<string, { page:string; pointer:string; index:number; replacements?: RoleReplacement[] }>();
  const nodes: Record<string, Record<string, string>> = Object.create(null);
  const derived: { source:string; pointer:string }[] = [];
  const fragments: { page:string; node:Record<string,string>; field:string; html:string }[] = [];
  for (const [id, entry] of Object.entries(plan)) {
    const key = parseStructuralId(id)!;
    const page = key.phaseId ?? key.duty;
    const node: Record<string,string> = {};
    nodes[id] = node;
    for (const field of ['title', 'introduction', 'preparation', 'content'] as const) {
      const value = entry[field];
      if (value === undefined) continue;
      const pointer = '/nodes/' + id + '/' + field;
      if (typeof value === 'string') {
        // 补全的首个机制追溯到阶段标题，从同阶段连续机制提取的阶段标题追溯到首个机制。
        const implicit = id === page + '-m01' && value === IMPLICIT_MECHANIC_TITLE;
        const origin = plan[implicit ? page : id + '-m01']?.title;
        if (!origin || typeof origin === 'string' || (!implicit && !origin.text.includes(value))) loss(pointer);
        derived.push({ source:origin.source, pointer });
        node[field] = escapeHtml(value);
        continue;
      }
      let blocks: Block[] = Array.isArray(value) ? value : [value];
      if (field === 'introduction' || field === 'preparation') {
        blocks = blocks.filter(block => {
          if (!block.macro || block.list || block.hasImage || /<(?:a|img)\b|\bid=/u.test(block.html)) return true;
          const record = word.inventory.get(block.source);
          if (!record || targets.has(block.source) || record.text !== block.text || record.images.length || record.links.length) loss(block.source);
          const lines = block.text.split('\n');
          if (lines.at(-1) === '') lines.pop();
          if (!block.text.trim()) return true;
          const target = '/nodes/' + id + '/home/macros/' + macros.length + '/lines';
          targets.set(block.source, { page, pointer: target, index: 0 });
          macros.push({ lines });
          return false;
        });
        if (!blocks.length) continue;
      }
      let previous = -1;
      const records = blocks.map(({ source }, index) => {
        const pos = positions.get(source);
        const record = word.inventory.get(source);
        if (pos === undefined || pos <= previous || !record || targets.has(source)) loss(source);
        previous = pos;
        targets.set(source, { page, pointer, index });
        return record;
      });
      const changes: RoleReplacement[][] = [];
      const html = Array.isArray(value) ? renderBody(blocks.map(block => {
        const result = convertInlineRoles(block.html, block.source, issues);
        changes.push(result.replacements);
        if (result.replacements.length) targets.get(block.source)!.replacements = result.replacements;
        return { ...block, html:result.html };
      })) : value.inline;
      verifyFragment(html, records, blocks[0]?.source ?? pointer, field === 'title', changes);
      fragments.push({ node, page, field, html });
    }
  }
  for (const block of word.blocks) if (!targets.has(block.source)) loss(block.source);

  // 只改写生成器构造的书签属性。源文字中的引号、尖括号此前已转义。
  for (const { node, page, field, html } of fragments) {
    node[field] = html.replace(/href="#(bookmark-[a-f0-9]{64})"/g, (original, anchor:string) => {
      const source = word.anchors.get(anchor);
      const dest = source && targets.get(source);
      if (!dest) throw new ConversionError('E_BOOKMARK', '书签目标未归入页面。', page);
      if (dest.page === page) return original;
      const route = profile.routes[dest.page];
      if (!Object.hasOwn(profile.routes, dest.page) || !route || route.split('/').includes('..')) {
        throw new ConversionError('E_ROUTE', '跨页书签缺少有效的目标页面路由。', dest.page);
      }
      return 'href="' + route + '#' + anchor + '"';
    });
  }
  const sources = word.blocks.map(({ source }) => {
    const { merged } = word.inventory.get(source)!;
    return { source, ...targets.get(source)!, ...(merged.length ? { merged } : {}) };
  });
  return { nodes, sources, derived, macros };
}
