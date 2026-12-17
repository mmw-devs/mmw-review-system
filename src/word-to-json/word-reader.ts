import type { Element } from '@xmldom/xmldom';
import type { Docx } from './docx-package';
import { ConversionError, diagnostic, digest, excerpt, type Block, type Issue, type Profile } from './model';
import { alternative, inventoryOf, type Inventory } from './inventory';
import { Properties } from './word-properties';
import { Numbering } from './lists';
import { readTable } from './table';
import { A, R, W, WP, MC, attr, child, children, escapeHtml, numberInRange } from './xml';
import type { Resources } from './resources';
import type { Styles } from './styles';

const revision = /^(?:ins|del|delText|delInstrText|moveFrom.*|moveTo.*|.*PrChange|.*GridChange|cellIns|cellDel|cellMerge|numberingChange|customXml(?:Ins|Del|Move).*)$/;
const markers = new Set(['proofErr', 'bookmarkEnd', 'commentRangeStart', 'commentRangeEnd', 'commentReference', 'lastRenderedPageBreak']);

function unsupported(source: string): never {
  throw new ConversionError('E_UNSUPPORTED', '无法完整表达该 Word 对象，请改为普通图文或表格。', source);
}

function textOf(e: Element) {
  return Array.from(e.getElementsByTagNameNS(W, 't')).map(node => node.textContent ?? '').join('');
}

// 选择兼容表示后再遍历内容，避免同时计算 Choice 和 Fallback。
function* elements(parent: Element, source: string, issues: Issue[]): Generator<[Element, string]> {
  for (const [index, e] of children(parent).entries()) {
    const path = source + '/' + e.localName + '[' + (index + 1) + ']';
    if (e.namespaceURI === MC && e.localName === 'AlternateContent') {
      const choice = alternative(e, path);
      const text = excerpt(choice.textContent ?? '');
      issues.push({ severity:'info', code:'I_ALTERNATE', message:'已选用一种兼容表示，未重复输出。', source:[path],
        ...(text ? { original:text } : {}) });
      yield* elements(choice, path + '/' + choice.localName, issues);
    } else if (e.namespaceURI !== W) {
      unsupported(path);
    } else if (!markers.has(e.localName!)) yield [e, path];
  }
}

export function readWord(doc: Docx, profile: Profile, styles: Styles, resources: Resources, issues: Issue[], volume = '') {
  const prefix = volume ? volume + '/' : '';
  // 书签、关系和媒体名仅在所属 Word 内唯一。
  const bookmark = (name: string) => 'bookmark-' + digest(prefix + name);
  const root = doc.xml(doc.main);
  const body = child(root, 'body');
  if (!body || children(root).length !== 1) throw new ConversionError('E_BODY', '请提供包含唯一正文的 Word 文档。', doc.main);
  const props = new Properties(doc, profile, styles, issues);
  const numbering = new Numbering(doc);
  const rels = doc.relations.get(doc.main);
  const inventory = new Map<string, Inventory>();
  const anchors = new Map<string, string>();
  const pendingLinks = new Set<string>();
  let current: Inventory;
  let offset = 0;
  let owner = '';
  const headings: string[] = [];
  let tableNumber = 0;
  const layout = new Set<string>();

  for (const rel of rels?.values() ?? []) {
    if (!['header','footer','footnotes','endnotes'].some(k => rel.type === R + '/' + k)) continue;
    const other = doc.xml(rel.target);
    if (Array.from(other.getElementsByTagNameNS(W, '*')).some(e =>
      ['t','drawing','tbl','object','pict','sym','instrText','altChunk','fldSimple','delText'].includes(e.localName!))) {
      const text = excerpt(other.textContent ?? '');
      issues.push({ severity:'error', code:'E_RELATED_CONTENT', message:'页眉、页脚或注释部件含有正文，请确认其归属。',
        source:[prefix + rel.target], ...(text ? { original:text } : {}) });
    }
  }

  function drawing(e: Element, source: string) {
    const inline = e.getElementsByTagNameNS(WP, 'inline')[0];
    const images = e.getElementsByTagNameNS(A, 'blip');
    const ref = images[0];
    const transforms = Array.from(e.getElementsByTagNameNS(A, 'xfrm'));
    // Word 会把未裁剪的图片保存为 <a:srcRect/>，未填写的边距均为零。
    const rectangles = e.getElementsByTagNameNS(A, 'srcRect');
    if (rectangles.length > 1 || Array.from(rectangles).some(rect =>
      rect.children.length || Array.from(rect.attributes).some(edge =>
        edge.namespaceURI !== 'http://www.w3.org/2000/xmlns/' &&
        (!['l', 't', 'r', 'b'].includes(edge.name) || !/^[+-]?0+(?:\.0+)?%?$/.test(edge.value))))) {
      throw new ConversionError('E_DRAWING', '图片含裁剪或无法识别的裁剪参数，请改为已裁好的原图。', source);
    }
    if (!inline || images.length !== 1 || !ref || ref.hasAttributeNS(R, 'link') ||
      e.getElementsByTagNameNS(WP, 'anchor').length ||
      e.getElementsByTagNameNS(A, 't').length || e.getElementsByTagNameNS(W, 't').length ||
      children(ref).some(n => n.localName !== 'extLst') ||
      transforms.some(t => ['rot','flipH','flipV'].some(k => !['0','false',null].includes(t.getAttribute(k))))) {
      throw new ConversionError('E_DRAWING', '图片含浮动定位、变换、外链或其他未支持的图形内容。', source);
    }
    const rel = rels?.get(ref.getAttributeNS(R, 'embed') ?? '');
    const bytes = rel && doc.files.get(rel.target);
    if (!rel || rel.external || rel.type !== R + '/image' || !bytes) {
      throw new ConversionError('E_ASSET_MISSING', '图片关系无效，请重新插入图片。', source);
    }
    const section = headings.filter(Boolean).join(' / ') || '首页';
    const id = resources.add(bytes, source, doc.types.get(rel.target), {
      part:prefix + rel.target, section:section + (source.includes('/tbl[') ? '，第' + tableNumber + '张表' : ''),
    });
    current.images.push({ offset, id });
    const info = inline.getElementsByTagNameNS(WP, 'docPr')[0];
    const alt = info?.getAttribute('descr') ?? info?.getAttribute('title') ?? '';
    const size = inline.getElementsByTagNameNS(WP, 'extent')[0];
    const emu = (name: string) => numberInRange(size?.getAttribute(name) ?? undefined, 1, 1000000000, source);
    const cls = size ? ' class="' + styles.image(emu('cx'), emu('cy')) + '"' : '';
    return '<img data-asset="' + id + '" alt="' + escapeHtml(alt) + '"' + cls + '>';
  }

  function anchor(e: Element, source: string) {
    const name = attr(e, 'name');
    if (!name) throw new ConversionError('E_BOOKMARK', '书签缺少名称。', source);
    const id = bookmark(name);
    if (anchors.has(id)) throw new ConversionError('E_BOOKMARK', '书签重名。', source);
    anchors.set(id, owner);
    return '<span id="' + id + '"></span>';
  }

  function paragraph(p: Element, source: string): Block {
    const format = props.paragraph(p, source);
    const before = current.images.length;
    let text = '';
    let hasLink = false;
    let nonLinkText = false;
    const append = (s: string, linked: boolean) => {
      text += s;
      offset += s.length;
      if (!linked && s.trim()) nonLinkText = true;
      return escapeHtml(s);
    };

    function content(parent: Element, path: string, linked = false): string {
      const result: string[] = [];
      for (const [e, ref] of elements(parent, path, issues)) {
        switch (e.localName) {
          case 'r':
            result.push(props.format(e, format, content(e, ref, linked), ref));
            break;
          case 'pPr': case 'rPr': break;
          case 't':
            if (e.children.length) unsupported(ref);
            result.push(append(e.textContent ?? '', linked));
            break;
          case 'tab': result.push(append('\t', linked)); break;
          case 'noBreakHyphen': result.push(append('\u2011', linked)); break;
          case 'softHyphen': result.push(append('\u00ad', linked)); break;
          case 'cr': case 'br':
            if (['page','column'].includes(attr(e, 'type') ?? '')) layout.add(ref);
            append('\n', linked);
            result.push(format.code ? '\n' : '<br>');
            break;
          case 'drawing': result.push(drawing(e, ref)); break;
          case 'bookmarkStart': result.push(anchor(e, ref)); break;
          case 'hyperlink': {
            if (linked) unsupported(ref);
            const name = attr(e, 'anchor');
            const rid = e.getAttributeNS(R, 'id');
            const rel = rid && rels?.get(rid);
            let href: string;
            if (rel && rel.external && rel.type === R + '/hyperlink') {
              // Word 可把 #/plan/... 一类站内路由拆到 anchor。保留斜杠和已有的转义序列。
              href = rel.target;
              if (name) {
                const url = new URL(rel.target);
                url.hash = name;
                href = url.href;
              }
            } else if (!rid && name) {
              href = '#' + bookmark(name);
              pendingLinks.add(href.slice(1));
            } else throw new ConversionError('E_LINK', '超链接关系无效。', ref);
            hasLink = true;
            current.links.push({ offset, href });
            result.push('<a href="' + escapeHtml(href) + '">' + content(e, ref, true) + '</a>');
            break;
          }
          case 'object': throw new ConversionError('E_EMBEDDED', '嵌入文件无法完整转换，请将内容转为正文或表格。', ref);
          case 'instrText': case 'fldChar': case 'fldSimple':
            throw new ConversionError('E_FIELD', '文档含有未展开的域，请先转换为静态内容。', ref);
          default: unsupported(ref);
        }
      }
      return result.join('');
    }

    const inline = content(p, source);
    const list = numbering.next(format.num, source);
    if (list) current.lists.push(list);
    const level = hasLink && !nonLinkText ? undefined : format.level;
    if (list && (level || format.title)) {
      throw new ConversionError('E_HEADING_NUMBER', '标题使用自动编号，请先将编号转换为可见文本。', source);
    }
    const tag = format.code ? 'pre' : format.level ? 'h' + Math.min(6, format.level) : 'p';
    const attrs = (format.level && format.level > 6 ? ' data-heading-level="' + format.level + '"' : '')
      + (format.classes.length ? ' class="' + format.classes.join(' ') + '"' : '');
    let html = '<' + tag + attrs + '>' + (format.code ? '<code>' + inline + '</code>' : inline) + '</' + tag + '>';
    if (format.quote) html = '<blockquote>' + html + '</blockquote>';
    if (owner === source && /^[·\s【]*(防护|治疗|进攻)职能注意[】·\s：:]*$/.test(text)) {
      html = '<aside class="guide-note">' + html + '</aside>';
    }
    return { kind:'paragraph', source, text, level, list, inline, html, isTitle:format.title,
      hasImage:current.images.length > before };
  }

  function read(container: Element, path: string): Block[] {
    const blocks: Block[] = [];
    const top = container === body;
    for (const [e, source] of elements(container, path, issues)) {
      if (top) {
        owner = source;
        offset = 0;
      }
      try {
        if (revision.test(e.localName!) ||
            (top && Array.from(e.getElementsByTagNameNS(W, '*')).some(n => revision.test(n.localName!)))) {
          throw new ConversionError('E_REVISION', '存在未处理修订，请先接受或拒绝修订。', source);
        }
        if ((top && e.localName === 'sectPr') || (!top && e.localName === 'tcPr')) continue;
        if (top) current = inventoryOf(e, source);
        if (e.localName === 'p') {
          const block = paragraph(e, source);
          if (top && block.level && block.text.trim()) {
            headings.length = block.level - 1;
            const label = block.text.replace(/[\p{Cc}\p{Cf}]/gu, ' ').trim();
            headings.push(label.length > 40 ? label.slice(0, 40) + '…' : label);
          }
          blocks.push(block);
        } else if (e.localName === 'tbl') {
          if (top) tableNumber++;
          blocks.push(readTable(e, source, styles, read, current.merged));
        } else unsupported(source);
        if (top) inventory.set(source, current);
      } catch (err) {
        if (!top || !(err instanceof ConversionError)) throw err;
        const issue = diagnostic(err);
        const text = excerpt(textOf(e));
        if (text) issue.original = text;
        issues.push(issue);
      }
    }
    return blocks;
  }

  const blocks = read(body, prefix + doc.main + '/body');
  if (layout.size) issues.push({ code:'A_PAGE_BREAK', severity:'appearance', message:'分页或分栏符以换行呈现，请核对排版。', source:[...layout] });
  if (profile.title === 'first-text') {
    const first = blocks.find(b => b.kind === 'paragraph' && b.text.trim());
    if (first && !first.level && !first.list) first.isTitle = true;
  }
  for (const id of pendingLinks) {
    if (!anchors.has(id)) issues.push({ code:'E_BOOKMARK', severity:'error', message:'存在失效的文档内书签。', source:[prefix + doc.main] });
  }
  return { blocks, inventory, anchors };
}
