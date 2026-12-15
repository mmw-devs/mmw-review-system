import { parseFragment, type DefaultTreeAdapterTypes as Html } from 'parse5';
import { isHttpUrl, LOCAL_ID_RE, type Strategy } from '../content/strategy-schema';
import { parseStructuralId } from '../content/structural-id';
import { ConversionError } from './model';

const inline = new Set('span strong em u s sup sub code br img a'.split(' '));
const blocks = new Set('p h1 h2 h3 h4 h5 h6 pre ul ol li aside blockquote table tbody tr th td figure figcaption'.split(' '));
const attributes = new Map([
  ['img', ['data-asset', 'alt']], ['a', ['href']], ['ol', ['start']],
  ['h6', ['data-heading-level']], ['td', ['rowspan', 'colspan']], ['th', ['rowspan', 'colspan']],
]);
const containers = new Map([
  ['table', ['tbody']], ['tbody', ['tr']], ['tr', ['td', 'th']],
  ['ol', ['li']], ['ul', ['li']],
]);
const structuralTags = new Set([...containers.values()].flat());

// 解析器可在没有语法错误时自动补标签或移动内容。每个原文区间须由
// 同一父级下、按原序排列的子项连续覆盖，且仅允许空元素省略结束标签。
function checkTree(html: string, source: string, visit: (node: Html.Element) => void) {
  function malformed(): never {
    throw new ConversionError('E_HTML_STRUCTURE', 'HTML 结构不完整或被浏览器自动修复，请检查原文嵌套。', source);
  }
  const root = parseFragment(html, { sourceCodeLocationInfo: true, onParseError: malformed });
  const stack = [{ children: root.childNodes, start: 0, end: html.length }];
  while (stack.length) {
    const { children, start, end } = stack.pop()!;
    let cursor = start;
    for (const child of children) {
      const loc = child.sourceCodeLocation;
      if (!loc || loc.startOffset !== cursor) malformed();
      cursor = loc.endOffset;
      if ('value' in child) continue;
      if (!('tagName' in child)) malformed();
      visit(child);
      if (child.tagName === 'br' || child.tagName === 'img') continue;
      const { startTag, endTag } = child.sourceCodeLocation!;
      if (!startTag || !endTag) malformed();
      stack.push({ children: child.childNodes, start: startTag.endOffset, end: endTag.startOffset });
    }
    if (cursor !== end) malformed();
  }
}

function validSitePath(href: string): boolean {
  return href.startsWith('/') && !href.startsWith('//') && !/[\s\\\x00-\x1f\x7f]/u.test(href);
}

export function validateHtml(strategy: Strategy, classes: ReadonlySet<string>): void {
  const { nodes, assets, tokens } = strategy;
  const unused = new Set(Object.keys(assets));
  const pages = new Map<string, Set<string>>();
  const links: { anchors: Set<string>; target: string; source: string }[] = [];

  function image(id: string, source: string) {
    if (!Object.hasOwn(assets, id)) throw new ConversionError('E_ASSET_MISSING', '图片引用的资源不存在。', source);
    unused.delete(id);
  }

  function style(name: string, source: string) {
    if (!classes.has(name)) throw new ConversionError('E_STYLE_UNKNOWN', 'HTML 引用了未登记的样式。', source);
    const token = /^guide-(color|background|border|font-size)-(.+)$/u.exec(name);
    if (token && !Object.hasOwn(token[1] === 'font-size' ? tokens.font_sizes : tokens.colors, token[2]!)) {
      throw new ConversionError('E_TOKEN_MISSING', '样式引用的颜色或字号未定义。', source);
    }
  }

  for (const [id, node] of Object.entries(nodes)) {
    const page = parseStructuralId(id)!.phaseId ?? id;
    const anchors = pages.get(page) ?? new Set<string>();
    pages.set(page, anchors);
    if (anchors.has(id)) throw new ConversionError('E_ANCHOR_DUPLICATE', 'HTML 锚点与内容块 ID 冲突。', id);
    anchors.add(id);
    if ('banner' in node && node.banner) image(node.banner, '/nodes/' + id + '/banner');
    for (const [field, html] of Object.entries(node)) {
      if (!['title', 'content', 'introduction', 'preparation'].includes(field) || typeof html !== 'string') continue;
      const source = '/nodes/' + id + '/' + field;
      function invalid(): never {
        throw new ConversionError('E_HTML_POLICY', '标题或正文含不允许的 HTML 标签或属性。', source);
      }
      checkTree(html, source, ({ tagName, attrs, childNodes, parentNode }) => {
        if (!inline.has(tagName) && (field === 'title' || !blocks.has(tagName))) invalid();
        const parent = parentNode && 'tagName' in parentNode ? parentNode.tagName : '';
        if (structuralTags.has(tagName) && !containers.get(parent)?.includes(tagName)) invalid();
        if (tagName === 'figcaption' && parent !== 'figure') invalid();
        const children = containers.get(tagName);
        if (children && childNodes.some(n => 'tagName' in n
          ? !children.includes(n.tagName)
          : 'value' in n && n.value.trim() !== '')) invalid();
        const allowed = attributes.get(tagName);
        for (const { name, value } of attrs) {
          if (name === 'class') {
            for (const cls of value.split(/[ \t\r\n\f]+/u)) if (cls) style(cls, source);
          } else if (name === 'id') {
            if (!LOCAL_ID_RE.test(value)) invalid();
            if (anchors.has(value)) throw new ConversionError('E_ANCHOR_DUPLICATE', '同页存在重复锚点。', source);
            anchors.add(value);
          } else if (!allowed?.includes(name)) invalid();
          else if (name === 'data-heading-level' && !/^[789]$/.test(value)) invalid();
          else if (name === 'start' && (!/^-?\d+$/.test(value) || !Number.isSafeInteger(Number(value)))) invalid();
          else if (name === 'rowspan' || name === 'colspan') {
            if (!/^[1-9]\d*$/.test(value) || Number(value) > (name === 'rowspan' ? 65534 : 1000)) invalid();
          }
        }
        if (tagName === 'img') {
          if (!attrs.some(a => a.name === 'alt')) invalid();
          image(attrs.find(a => a.name === 'data-asset')?.value ?? '', source);
        }
        if (tagName === 'a') {
          const href = attrs.find(a => a.name === 'href')?.value ?? '';
          if (href.startsWith('#')) links.push({ anchors, target: href.slice(1), source });
          else if (!isHttpUrl(href) && !validSitePath(href)) {
            throw new ConversionError('E_LINK_INVALID', '链接应指向安全的 HTTP(S) 地址、站内路径或当前页锚点。', source);
          }
        }
      });
    }
  }
  for (const { anchors, target, source } of links) {
    if (!anchors.has(target)) throw new ConversionError('E_ANCHOR_MISSING', '当前页不存在链接指定的锚点。', source);
  }
  for (const id of unused) throw new ConversionError('E_ASSET_UNUSED', '资源表包含未引用的图片。', '/assets/' + id);
}
