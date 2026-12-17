import type { Element } from '@xmldom/xmldom';
import type { Docx } from './docx-package';
import { ConversionError } from './model';

export const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
export const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
export const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
export const WP = 'http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing';
export const MC = 'http://schemas.openxmlformats.org/markup-compatibility/2006';

export function children(parent?: Element, tag?: string) {
  if (!parent) return [];
  return Array.from(parent.children).filter(e => !tag || (e.namespaceURI === W && e.localName === tag));
}

export function child(parent: Element | undefined, tag: string) {
  return children(parent, tag)[0];
}

export function attr(e: Element | undefined, key = 'val') {
  return e?.getAttributeNS(W, key) ?? undefined;
}

export function val(e: Element | undefined, tag: string) {
  return attr(child(e, tag));
}

export function part(doc: Docx, type: string) {
  const rel = [...(doc.relations.get(doc.main)?.values() ?? [])].find(r => r.type === R + '/' + type);
  return rel && doc.xml(rel.target);
}

export function escapeHtml(s: string) {
  return s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;').replaceAll('\r', '&#13;');
}

export function numberInRange(s: string | undefined, min: number, max: number, source: string): number {
  if (!s || !/^\d+$/.test(s) || +s < min || +s > max) {
    throw new ConversionError('E_WORD_VALUE', 'Word 属性数值缺失或超出支持范围。', source);
  }
  return +s;
}
