import type { Element } from '@xmldom/xmldom';
import { renderBlocks } from './lists';
import { ConversionError, type Block } from './model';
import type { Styles } from './styles';
import { W, attr, child, children, numberInRange, val } from './xml';

interface Cell {
  colspan: number;
  rowspan: number;
  classes: string[];
  blocks: Block[];
}

function cellsOrRows(container: Element, tag: 'tc' | 'tr', source: string) {
  const allowed = tag === 'tc' ? ['trPr', 'tblPrEx'] : ['tblPr', 'tblGrid'];
  allowed.push('proofErr', 'commentRangeStart', 'commentRangeEnd');
  return children(container).filter(e => {
    if (e.namespaceURI === W && e.localName === tag) return true;
    if (e.namespaceURI === W && allowed.includes(e.localName ?? '')) return false;
    throw new ConversionError('E_TABLE_GRID', '行或单元格含未支持的容器，请检查表格结构。', source);
  });
}

function cellStyles(pr: Element | undefined, styles: Styles, source: string) {
  const classes: string[] = [];
  const shd = child(pr, 'shd');
  if (shd && attr(shd) !== 'nil') {
    // solid 的图案前景色覆盖整个单元格，clear 只显示背景填充色。
    const solid = attr(shd) === 'solid';
    const fill = attr(shd, solid ? 'color' : 'fill');
    if (attr(shd, 'themeFill') || !['clear', 'solid', undefined].includes(attr(shd)) ||
        (solid && (!fill || fill === 'auto' || attr(shd, 'themeColor')))) {
      throw new ConversionError('E_TABLE_STYLE', '请将单元格主题色或图案改为明确的纯色底纹。', source);
    }
    if (fill && fill !== 'auto') classes.push(styles.color('background', 'table-cell', fill, source));
  }
  const align = val(pr, 'vAlign');
  if (align === 'center' || align === 'top' || align === 'bottom') {
    const name = 'guide-cell-' + align;
    styles.rules.set(name, 'vertical-align:' + (align === 'center' ? 'middle' : align));
    classes.push(name);
  }
  return classes;
}

function renderCell(cell: Cell, tag: 'td' | 'th') {
  const rows = cell.rowspan > 1 ? ` rowspan="${cell.rowspan}"` : '';
  const cols = cell.colspan > 1 ? ` colspan="${cell.colspan}"` : '';
  const classes = cell.classes.length ? ` class="${cell.classes.join(' ')}"` : '';
  return `<${tag}${rows}${cols}${classes}>${renderBlocks(cell.blocks)}</${tag}>`;
}

export function readTable(e: Element, source: string, styles: Styles,
  read: (container: Element, source: string) => Block[], merged: string[] = []): Block {
  const rows: { cells: Cell[]; header: boolean }[] = [];
  let width = children(child(e, 'tblGrid'), 'gridCol').length;
  let above = new Map<number, Cell>();
  let text = '';
  let hasImage = false;
  for (const [rowIndex, tr] of cellsOrRows(e, 'tr', source).entries()) {
    const line = source + '/tr[' + (rowIndex + 1) + ']';
    const trPr = child(tr, 'trPr');
    if (['gridBefore', 'gridAfter'].some(key => (val(trPr, key) ?? '0') !== '0')) {
      throw new ConversionError('E_TABLE_GRID', '行首或行尾存在跳过的列，请补全表格网格。', line);
    }
    const flag = child(trPr, 'tblHeader');
    const header = !!flag && !['0', 'false', 'off'].includes(attr(flag) ?? '');
    const cells: Cell[] = [];
    const below = new Map<number, Cell>();
    let col = 0;
    let left: Cell | undefined;
    for (const [index, tc] of cellsOrRows(tr, 'tc', line).entries()) {
      const path = line + '/tc[' + (index + 1) + ']';
      const pr = child(tc, 'tcPr');
      const span = child(pr, 'gridSpan');
      const colspan = span ? numberInRange(attr(span), 1, 1000, path) : 1;
      const vertical = child(pr, 'vMerge');
      const horizontal = child(pr, 'hMerge');
      const merge = vertical ?? horizontal;
      const action = merge && (attr(merge) ?? 'continue');
      if ((vertical && horizontal) || (action !== undefined && action !== 'continue' && action !== 'restart')) {
        throw new ConversionError('E_TABLE_MERGE', '合并方式不明确，请使用标准跨列与跨行合并。', path);
      }
      const blocks = read(tc, path);
      if (action === 'continue') {
        // 续格只允许 Word 生成的空段占位。将正文移到起始格会改变阅读顺序。
        if (blocks.length > 1 || blocks.some(b => b.kind !== 'paragraph' || b.text || b.inline || b.hasImage || b.list)) {
          throw new ConversionError('E_TABLE_MERGE', '合并续格仍有内容，请核对后移到合并起始格。', path);
        }
        const start = vertical ? above.get(col) : left;
        if (!start || (vertical && (start.colspan !== colspan || start.rowspan >= 65534))
          || (horizontal && start.colspan + colspan > 1000)) {
          throw new ConversionError('E_TABLE_MERGE', '合并续格无法匹配起始格或合并范围过大。', path);
        }
        if (blocks[0]) merged.push(blocks[0].source);
        if (vertical) {
          start.rowspan++;
          below.set(col, start);
          left = undefined;
        } else {
          start.colspan += colspan;
        }
      } else {
        const cell: Cell = { blocks, colspan, rowspan: 1, classes: cellStyles(pr, styles, path) };
        cells.push(cell);
        if (vertical) below.set(col, cell);
        left = horizontal ? cell : undefined;
        for (const block of blocks) {
          text += block.text;
          hasImage ||= !!block.hasImage;
        }
      }
      col += colspan;
    }
    width ||= col;
    if (!col || col !== width) throw new ConversionError('E_TABLE_GRID', '行宽与表格网格不一致，请核对合并范围。', line);
    rows.push({ cells, header });
    above = below;
  }
  if (!rows.length) throw new ConversionError('E_TABLE_GRID', '表格没有行，请检查原文。', source);
  const body = rows.map(({ cells, header }) =>
    '<tr>' + cells.map(cell => renderCell(cell, header ? 'th' : 'td')).join('') + '</tr>').join('');
  let html = '<table><tbody>' + body + '</tbody></table>';
  const first = rows[0]!.cells;
  if (rows.length === 1 && first.length === 1) {
    const heading = first[0]!.blocks.find(block => block.text.trim() || block.hasImage);
    if (heading?.kind === 'paragraph' && /^[·•【]?\s*(?:防护|治疗|进攻)职能注意\s*[·•】:：]?$/u.test(heading.text.trim())) {
      html = '<aside class="guide-note">' + html + '</aside>';
    }
  }
  return { source, kind: 'table', html, inline: '', text, hasImage };
}
