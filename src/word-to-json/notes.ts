import { renderBlocks } from './lists';
import { headingLabel, type Block } from './model';

// 只认独立的提示标题。颜色、单格表和普通句中的“注意”都不能单独触发高亮。
export function isNoticeTitle(block: Block): boolean {
  if (block.kind !== 'paragraph' || block.list || block.html.includes('<pre')) return false;
  const text = block.level ? headingLabel(block.text) : block.text;
  return /^[·•【\s]*(?:(?:防护|治疗|进攻)职能注意|注意事项|注意)[】·•\s：:]*$/u.test(text);
}

export function wrapNotice(html: string): string {
  return '<aside class="guide-note">' + html + '</aside>';
}

// 在正文已经分配到具体字段之后再划分提示，提示不会跨越原理、解法或首页栏目。
export function renderBody(blocks: readonly Block[]): string {
  const out: string[] = [];
  let start = 0;
  let inNotice = false;
  function flush(end: number) {
    if (end === start) return;
    const html = renderBlocks(blocks.slice(start, end));
    out.push(inNotice ? wrapNotice(html) : html);
    start = end;
  }

  for (const [index, block] of blocks.entries()) {
    const title = isNoticeTitle(block);
    // 单格提示表已有独立边界，不能再套一层提示。
    if (title || (inNotice && (block.level || block.html.includes('<aside')))) {
      flush(index);
      inNotice = title;
    }
  }
  flush(blocks.length);
  return out.join('');
}
