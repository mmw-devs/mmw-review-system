import { parseFragment, type DefaultTreeAdapterTypes as Html } from 'parse5';
import { parseStructuralId } from '../content/strategy-structure';
import { ConversionError, type Block, type Profile } from './model';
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
export function verifyFragment(html: string, records: Inventory[], source: string, title: boolean) {
  const expected: Inventory = { text:'', images:[], links:[], boundaries:[], merged:[], lists:[] };
  for (const record of records) {
    const start = expected.text.length;
    for (const { offset, id } of record.images) expected.images.push({ offset:start + offset, id });
    for (const { offset, href } of record.links) expected.links.push({ offset:start + offset, href });
    expected.text += record.text;
    for (const mark of record.boundaries) expected.boundaries.push(mark.replace(/\d+$/, n => String(start + Number(n))));
    for (const item of record.lists) expected.lists.push(item);
  }
  let text = '';
  let images = 0, links = 0, boundary = 0;
  function mark(kind: string) {
    if (expected.boundaries[boundary++] !== kind + ':' + text.length) loss(source);
  }
  function visit(node: Html.ChildNode) {
    if ('value' in node) text += node.value;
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
    node.childNodes.forEach(visit);
    if (kind) mark('/' + kind);
  }
  if (title) mark('p');
  parseFragment(html).childNodes.forEach(visit);
  if (title) mark('/p');
  if (text !== expected.text || images !== expected.images.length || links !== expected.links.length ||
      boundary !== expected.boundaries.length) loss(source);
  if (expected.lists.length || html.includes('<li>')) verifyLists(html, expected.lists, source);
}

export function assemble(plan: Record<string, PlanNode>, word: ReturnType<typeof readWord>, profile: Profile) {
  const positions = new Map(word.blocks.map((b, index) => [b.source, index]));
  const targets = new Map<string, { page:string; pointer:string; index:number }>();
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
      const blocks: Block[] = Array.isArray(value) ? value : [value];
      let previous = -1;
      const records = blocks.map(({ source }, index) => {
        const pos = positions.get(source);
        const record = word.inventory.get(source);
        if (pos === undefined || pos <= previous || !record || targets.has(source)) loss(source);
        previous = pos;
        targets.set(source, { page, pointer, index });
        return record;
      });
      const html = Array.isArray(value) ? renderBody(blocks) : value.inline;
      verifyFragment(html, records, blocks[0]?.source ?? pointer, field === 'title');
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
  return { nodes, sources, derived };
}
