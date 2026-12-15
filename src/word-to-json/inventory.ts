import type { Element } from '@xmldom/xmldom';
import { W, MC, A, WP, child, children, attr } from './xml';
import { ConversionError, type Block } from './model';

const supported = new Set([W, WP, A, 'http://schemas.openxmlformats.org/drawingml/2006/picture']);

export function alternative(e: Element, source: string) {
  const options = children(e).filter(o => o.namespaceURI === MC);
  const choice = options.find(o => o.localName === 'Choice' && o.getAttribute('Requires')?.trim()
    .split(/\s+/).every(prefix => supported.has(o.lookupNamespaceURI(prefix) ?? '')))
    ?? options.find(o => o.localName === 'Fallback');
  if (!choice || !choice.children.length) throw new ConversionError('E_ALTERNATE', '缺少可读取的兼容内容。', source);
  return choice;
}

export interface Inventory {
  text: string;
  images: { offset: number; id: string }[];
  links: { offset: number; href: string }[];
  boundaries: string[];
  merged: string[];
  lists: NonNullable<Block['list']>[];
}

// 独立读取 XML 的可见字符和容器边界。相同字符数、图片总数不能证明
// 图片在同一段落内，也不能证明文字仍属于同一单元格。
export function inventoryOf(root: Element, source: string): Inventory {
  const boundaries: string[] = [];
  let text = '';
  function mark(kind: string) {
    boundaries.push(kind + ':' + text.length);
  }
  function scan(e: Element) {
    if (e.namespaceURI === MC && e.localName === 'AlternateContent') {
      scan(alternative(e, source));
      return;
    }
    const name = e.namespaceURI === W ? e.localName : null;
    switch (name) {
      case 't': text += e.textContent ?? ''; return;
      case 'tab': if (e.parentNode?.localName === 'r') text += '\t'; return;
      case 'br': case 'cr': text += '\n'; return;
      case 'noBreakHyphen': text += '\u2011'; return;
      case 'softHyphen': text += '\u00ad'; return;
      case 'drawing': mark('img'); return;
      case 'tc': {
        const props = child(e, 'tcPr');
        const merge = child(props, 'vMerge') ?? child(props, 'hMerge');
        // 仅跳过标准续格，表格读取器另外验证其为空且起始格存在。
        if (merge && attr(merge) !== 'restart') return;
        break;
      }
    }
    const container = name && ['p', 'tbl', 'tr', 'tc', 'hyperlink'].includes(name);
    if (container) mark(name);
    for (const nested of children(e)) scan(nested);
    if (container) mark('/' + name);
  }
  scan(root);
  return { text, boundaries, images:[], links:[], merged:[], lists:[] };
}
