import { parseFragment, type DefaultTreeAdapterTypes as Html } from 'parse5';
import { getAsset } from '@mmw-devs/xivstrat-reference';
import { parseInlineText } from './inline-syntax';
import type { Strategy } from './strategy-schema';
import { blockDefinition, isHttpUrl, LEGACY_STRATEGY_SCHEMA_VERSION, LOCAL_ID_RE, parseStructuralId, inspectHome, validHomeBody } from './strategy-structure';
import { TABLE_STYLE_CLASSES, validateTableLayout } from './table-layout';
import { isGuideStyleClass, parseGuideTokenClass } from './style-contract';

const inline = new Set('span strong em u s sup sub code br img a'.split(' '));
const blocks = new Set('p h1 h2 h3 h4 h5 h6 pre ul ol li aside blockquote table tbody tr th td figure figcaption'.split(' '));
const attributes = new Map([
  ['img', ['data-asset', 'alt']], ['figure', ['data-diagram']], ['a', ['href']], ['ol', ['start']],
  ['h6', ['data-heading-level']], ['td', ['rowspan', 'colspan']], ['th', ['rowspan', 'colspan']],
]);
const containers = new Map([
  ['table', ['tbody']], ['tbody', ['tr']], ['tr', ['td', 'th']],
  ['ol', ['li']], ['ul', ['li']],
]);
const structuralTags = new Set([...containers.values()].flat());

export interface HtmlValidationIssue {
  code: string;
  message: string;
  source: string;
}

class MalformedHtml extends Error {}

// 解析器可在没有语法错误时自动补标签或移动内容。每个原文区间须由
// 同一父级下、按原序排列的子项连续覆盖，且仅允许空元素省略结束标签。
function checkTree(
  html: string,
  visit: (node: Html.Element, inNote: boolean) => void,
  visitText?: (text: string) => void,
) {
  function malformed(): never {
    throw new MalformedHtml('HTML 结构不完整或被浏览器自动修复，请检查原文嵌套。');
  }
  const root = parseFragment(html, { sourceCodeLocationInfo: true, onParseError: malformed });
  const stack = [{ children: root.childNodes, start: 0, end: html.length, inNote: false, verbatim: false }];
  while (stack.length) {
    const { children, start, end, inNote, verbatim } = stack.pop()!;
    let cursor = start;
    for (const child of children) {
      const loc = child.sourceCodeLocation;
      if (!loc || loc.startOffset !== cursor) malformed();
      cursor = loc.endOffset;
      if ('value' in child) {
        if (!verbatim) visitText?.(child.value);
        continue;
      }
      if (!('tagName' in child)) malformed();
      visit(child, inNote);
      if (child.tagName === 'br' || child.tagName === 'img') continue;
      const { startTag, endTag } = child.sourceCodeLocation!;
      if (!startTag || !endTag) malformed();
      stack.push({
        children: child.childNodes, start: startTag.endOffset, end: endTag.startOffset,
        inNote: inNote || child.tagName === 'aside',
        verbatim: verbatim || child.tagName === 'pre' || child.tagName === 'code',
      });
    }
    if (cursor !== end) malformed();
  }
  return root;
}

function validSitePath(href: string): boolean {
  return href.startsWith('/') && !href.startsWith('//') && !/[\s\\\x00-\x1f\x7f]/u.test(href);
}

/** 在同一棵 HTML 树上检查结构、样式、资源和适用版本的正文标记。 */
export function collectHtmlIssues(strategy: Strategy, warn?: (issue: HtmlValidationIssue) => void): HtmlValidationIssue[] {
  const { nodes, assets, tokens } = strategy;
  const issues: HtmlValidationIssue[] = [];
  const unused = new Set(Object.keys(assets));
  const pages = new Map<string, Set<string>>();
  const links: { anchors: Set<string>; target: string; source: string }[] = [];

  function report(code: string, message: string, source: string) {
    issues.push({ code, message, source });
  }

  function image(id: string, source: string) {
    if (!Object.hasOwn(assets, id)) {
      report('E_ASSET_MISSING', `图片引用的资源 ID ${id ? `\`${id}\`` : '（空）'} 未在 \`assets\` 中登记。`, source);
      return;
    }
    unused.delete(id);
  }

  function style(name: string, source: string) {
    const token = parseGuideTokenClass(name);
    if (token) {
      const { table, id } = token;
      if (!Object.hasOwn(tokens[table], id)) {
        report('E_TOKEN_MISSING', `样式类 \`${name}\` 引用的令牌 \`${id}\` 未在 \`tokens.${table}\` 中定义。`, source);
      }
      return;
    }
    if (!isGuideStyleClass(name)) {
      report('E_STYLE_UNKNOWN', `样式类 \`${name}\` 未在攻略站样式库中定义。`, source);
    }
  }

  for (const [id, node] of Object.entries(nodes)) {
    const { phaseId, kind } = parseStructuralId(id)!;
    const page = phaseId ?? id;
    const anchors = pages.get(page) ?? new Set<string>();
    pages.set(page, anchors);
    if (anchors.has(id)) report('E_ANCHOR_DUPLICATE', `HTML 锚点与内容块 ID \`${id}\` 冲突。`, `/nodes/${id}`);
    anchors.add(id);
    const fields = blockDefinition(kind).fields.map(({ name, type }) => ({ name, type, value: Reflect.get(node, name) }));
    if ('home' in node) {
      for (const field of inspectHome(node.home).fields) fields.push({ ...field, name: 'home/' + field.name });
    }
    for (const { name: field, type, value: html } of fields) {
      if (typeof html !== 'string') continue;
      const source = '/nodes/' + id + '/' + field;
      if (type === 'asset') image(html, source);
      if (type !== 'title' && type !== 'content') continue;
      const policy = (message: string) => report('E_HTML_POLICY', message, source);
      const malformed = (message = 'HTML 结构不完整或被浏览器自动修复，请检查原文嵌套。') =>
        report('E_HTML_STRUCTURE', message, source);
      const checkInline = type === 'content' && strategy.schema_version !== LEGACY_STRATEGY_SCHEMA_VERSION;
      const tableLayout = type === 'content' && ['1.3.0', '1.3.1'].includes(strategy.schema_version);
      function validateText(text: string) {
        parseInlineText(text, getAsset,
          message => warn?.({ code: 'W_INLINE_PLACEHOLDER', message, source }),
          error => report('E_INLINE_SYNTAX', error.message, source));
      }
      try {
        if (field.startsWith('home/') && !validHomeBody(field.slice(5), parseFragment(html))) {
          policy('首页图片须用 figure 包裹单张图片，标点步骤须用有序列表。');
        }
        const root = checkTree(html, ({ tagName, attrs, childNodes, parentNode }, inNote) => {
          if (!inline.has(tagName) && (type === 'title' || !blocks.has(tagName))) {
            policy(type === 'title'
              ? `标题只允许行内标签，发现 \`<${tagName}>\`。`
              : `正文不允许使用 \`<${tagName}>\` 标签。`);
          }
          const parent = parentNode && 'tagName' in parentNode ? parentNode.tagName : '';
          if (structuralTags.has(tagName) && !containers.get(parent)?.includes(tagName)) {
            const allowedParents = [...containers].filter(([, children]) => children.includes(tagName))
              .map(([container]) => `<${container}>`);
            policy(`\`<${tagName}>\` 不能直接放在 \`<${parent || '片段根'}>\` 内，只能放在 ${allowedParents.join('、')} 内。`);
          }
          if (tagName === 'figcaption' && parent !== 'figure') {
            policy('`<figcaption>` 必须直接放在 `<figure>` 内。');
          }
          const children = containers.get(tagName);
          if (children) {
            const illegal = childNodes.find(n => 'tagName' in n
              ? !children.includes(n.tagName)
              : 'value' in n && n.value.trim() !== '');
            if (illegal) {
              const found = 'tagName' in illegal ? `\`<${illegal.tagName}>\`` : '非空文字';
              const expected = children.map(tag => `<${tag}>`).join('、');
              policy(`\`<${tagName}>\` 只能直接包含 ${expected}，发现 ${found}。`);
            }
          }
          if (tagName === 'aside' && inNote) policy('提示不能嵌套在另一条提示内。');
          const allowed = attributes.get(tagName);
          let hasNoteStyle = false;
          for (const { name, value } of attrs) {
            if (name === 'class') {
              for (const cls of value.split(/[ \t\r\n\f]+/u)) {
                if (!cls) continue;
                if (!tableLayout && TABLE_STYLE_CLASSES.some(name => name === cls)) {
                  policy(`样式类 \`${cls}\` 只能用于 1.3.0 及以上攻略正文。`);
                  continue;
                }
                if (cls === 'guide-note') hasNoteStyle = true;
                if (cls === 'guide-space-before' && tagName !== 'p') policy('guide-space-before 只能用于 <p>。');
                style(cls, source);
              }
            } else if (name === 'id') {
              if (!LOCAL_ID_RE.test(value)) {
                policy(`锚点 \`id="${value}"\` 格式错误，只能使用小写字母、数字，并可用 \`-\` 或 \`_\` 连接。`);
              } else if (anchors.has(value)) {
                report('E_ANCHOR_DUPLICATE', `同页存在重复锚点 \`id="${value}"\`。`, source);
              } else {
                anchors.add(value);
              }
            } else if (tableLayout && name === 'data-compact-cols') {
              // 属性位置与列号需要和展开后的合并网格一起检查。
              continue;
            } else if (!allowed?.includes(name)) {
              policy(`\`<${tagName}>\` 不允许属性 \`${name}\`。`);
            } else if (name === 'data-heading-level' && !/^[789]$/.test(value)) {
              policy(`\`<h6>\` 的 \`data-heading-level\` 只能是 7、8 或 9，当前为 \`"${value}"\`。`);
            } else if (name === 'start' && (!/^-?\d+$/.test(value) || !Number.isSafeInteger(Number(value)))) {
              policy(`\`<ol>\` 的 \`start\` 须为安全整数，当前为 \`"${value}"\`。`);
            } else if (name === 'rowspan' || name === 'colspan') {
              const max = name === 'rowspan' ? 65534 : 1000;
              if (!/^[1-9]\d*$/.test(value) || Number(value) > max) {
                policy(`\`<${tagName}>\` 的 \`${name}\` 须为 1 到 ${max} 的整数，当前为 \`"${value}"\`。`);
              }
            }
          }
          if ((tagName === 'aside') !== hasNoteStyle) {
            policy('提示须使用 <aside class="guide-note">，guide-note 只用于 aside。');
          }
          if (tagName === 'img') {
            if (!attrs.some(a => a.name === 'alt')) policy('`<img>` 缺少 `alt` 属性。');
            image(attrs.find(a => a.name === 'data-asset')?.value ?? '', source);
          }
          if (tagName === 'figure') {
            const diagram = attrs.find(a => a.name === 'data-diagram')?.value;
            if (diagram !== undefined) {
              if (!Object.hasOwn(assets, diagram)) {
                report('E_ASSET_MISSING', `动态站位图引用的资源 ID ${diagram ? `\`${diagram}\`` : '（空）'} 未在 \`assets\` 中登记。`, source);
              } else {
                unused.delete(diagram);
                if (!assets[diagram]!.path.endsWith('.scene.json')) {
                  policy(`动态站位图资源 \`${diagram}\` 的路径须以 \`.scene.json\` 结尾，当前为 \`${assets[diagram]!.path}\`。`);
                }
              }
            }
          }
          if (tagName === 'a') {
            const href = attrs.find(a => a.name === 'href')?.value ?? '';
            if (href.startsWith('#')) links.push({ anchors, target: href.slice(1), source });
            else if (!isHttpUrl(href) && !validSitePath(href)) {
              report('E_LINK_INVALID',
                `链接地址 \`${href || '（空）'}\` 须为不含账号密码的 HTTP(S) 地址、以单个 \`/\` 开头的站内路径，或以 \`#\` 开头的当前页锚点。`,
                source);
            }
          }
        }, checkInline ? validateText : undefined);
        if (tableLayout) {
          for (const message of validateTableLayout(root)) report('E_TABLE_LAYOUT', message, source);
        }
      } catch (error) {
        if (error instanceof MalformedHtml) malformed(error.message);
        else throw error;
      }
    }
  }
  for (const { anchors, target, source } of links) {
    if (!anchors.has(target)) {
      report('E_ANCHOR_MISSING', `当前页不存在链接指定的锚点 \`#${target}\`。`, source);
    }
  }
  for (const id of unused) {
    report('E_ASSET_UNUSED', `资源 ID \`${id}\` 已在 \`assets\` 中登记，但未被任何正文或封面引用。`, '/assets/' + id);
  }
  return issues;
}
