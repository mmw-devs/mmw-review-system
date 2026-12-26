import { parseFragment, type DefaultTreeAdapterTypes as Html } from 'parse5';
import type { Issue } from './model';
import { escapeHtml } from './xml';

// offset 与 Inventory 使用相同的坐标，从顶层段落或表格起按 UTF-16 计数。
export interface RoleReplacement {
  offset: number;
  original: string;
  marker: string;
}

export function roleMarker(word: string): string | undefined {
  if (word === 'T' || word === 'H' || word === 'D') {
    return '{role:' + (word === 'T' ? 'tank' : word === 'H' ? 'healer' : 'dps') + '}';
  }
  const role = /^(?:MT|ST)$/u.test(word) ? 'tank'
    : /^H[12]$/u.test(word) ? 'healer' : /^D[1-4]$/u.test(word) ? 'dps' : undefined;
  return role && '{role:' + role + ':' + word + '}';
}

interface Run {
  start: number;
  end: number;
  format: string;
  htmlStart: number;
  htmlEnd: number;
}

// 在完整的行上判断词界，防止加粗、着色等把 DOT、非T、D3/4 拆成可转换的词。
function candidates(text: string, context: { braces: number; command: boolean }, ambiguous: (word: string, offset: number) => void) {
  const found: RoleReplacement[] = [];
  // 作者未套宏样式时，也保留以斜杠命令开头的整行。
  if (/^\s*\/[\p{L}][\p{L}\d]*(?:\s|$)/u.test(text)) context.command = true;
  if (context.command) return found;
  const tokens = /[{}]|(?:https?:\/\/|ftp:\/\/|www\.)[^\s，。；！？、（）【】]+|([A-Za-z0-9_]+)/giu;
  for (const match of text.matchAll(tokens)) {
    const token = match[0];
    if (!match[1]) {
      // 网址中的占位符一起保留，网址末尾也可能恰好结束外层示例。
      for (const brace of token.match(/[{}]/gu) ?? []) {
        context.braces = brace === '{' ? context.braces + 1 : Math.max(0, context.braces - 1);
      }
      continue;
    }
    if (context.braces) continue;
    const original = /^[1-8][THD]$/u.test(token) ? token[1]! : token;
    const marker = roleMarker(original);
    if (!marker) continue;
    const offset = match.index + token.length - original.length;
    const left = text.slice(Math.max(0, match.index - 24), match.index).trimEnd();
    const right = text.slice(offset + original.length, offset + original.length + 24).trimStart();
    if (/(?:非|球)$/u.test(left) || /^(?:字\s*)?[形型]/u.test(right)) continue;
    if (/^[\/／~～-]\s*\d+\b/u.test(right)) continue;
    if (original === 'D' && token === 'D') {
      if (/^(?:点(?!名)|标|[\/／]\s*[ABC]\b)/u.test(right) ||
        /(?:标点|场标|点位|\b[ABC]\s*[、，,或和\/／])$/u.test(left)) continue;
      if (/(?:去|前往|靠近|站在|到|移动至|走向)$/u.test(left) || /^(?:集合|方向|外侧|内侧)/u.test(right)) {
        ambiguous(original, offset);
        continue;
      }
    }
    found.push({ offset, original, marker });
  }
  return found;
}

const literal = (text: string) => escapeHtml(text.replace(/[{}]/gu, '$&$&'));

/** 只处理 Word 生成的正文。保留原始 HTML、书签与属性，仅替换对应的文字区间。 */
export function convertInlineRoles(html: string, source: string, issues: Issue[]) {
  const replacements: RoleReplacement[] = [];
  if (!/[{}THD]/u.test(html)) return { html, replacements };
  const output: string[] = [];
  let cursor = 0;
  let offset = 0;
  let line = '';
  const runs: Run[] = [];
  // 图片、链接和书签隔断单词，但不能让原文示例中的后半段变成标记。
  const context = { braces: 0, command: false };

  function remind(code: string, word: string, pos: number, reason: string) {
    issues.push({ code, severity:'info', source:[source],
      message:'原文偏移 ' + (offset + pos) + ' 的“' + word + '”' + reason + '，已保留原文。' });
  }
  function flush() {
    if (!runs.length) return;
    const matches = candidates(line, context, (word, pos) =>
      remind('I_ROLE_AMBIGUOUS', word, pos, '可能指输出职能或场地标点'));
    let next = 0;
    for (const run of runs) {
      let pos = run.start;
      const chunks: string[] = [];
      while (next < matches.length && matches[next]!.offset < run.end) {
        const change = matches[next++]!;
        const end = change.offset + change.original.length;
        if (end > run.end) {
          remind('I_ROLE_FORMAT', change.original, change.offset, '跨越不同格式，无法完整替换');
          continue;
        }
        chunks.push(literal(line.slice(pos, change.offset)), change.marker);
        replacements.push({ ...change, offset:offset + change.offset });
        pos = end;
      }
      if (chunks.length || /[{}]/u.test(line.slice(run.start, run.end))) {
        output.push(html.slice(cursor, run.htmlStart), chunks.join(''), literal(line.slice(pos, run.end)));
        cursor = run.htmlEnd;
      }
    }
    offset += line.length;
    line = '';
    runs.length = 0;
  }

  function visit(node: Html.ChildNode, format = '', code = false) {
    if ('value' in node) {
      if (code) { offset += node.value.length; return; }
      const loc = node.sourceCodeLocation!;
      const start = line.length;
      line += node.value;
      const prior = runs.at(-1);
      // 相邻、同格式的 Word run 可以共同表示一个完整缩写。
      if (prior && prior.format === format) {
        prior.end = line.length;
        prior.htmlEnd = loc.endOffset;
      } else {
        runs.push({ start, end:line.length, format, htmlStart:loc.startOffset, htmlEnd:loc.endOffset });
      }
      return;
    }
    if (!('tagName' in node)) return;
    const tag = node.tagName;
    const inline = /^(?:strong|em|u|s|sup|sub|span)$/u.test(tag) && !node.attrs.some(a => a.name === 'id');
    if (!inline) flush();
    if (tag === 'br') { offset++; context.command = false; }
    const next = inline ? format + html.slice(node.sourceCodeLocation!.startOffset, node.sourceCodeLocation!.startTag!.endOffset) : '';
    for (const child of node.childNodes) visit(child, next, code || tag === 'code' || tag === 'pre');
    if (!inline) flush();
    if (/^(?:p|pre|h[1-6])$/u.test(tag)) {
      context.braces = 0;
      context.command = false;
    }
  }
  for (const node of parseFragment(html, { sourceCodeLocationInfo:true }).childNodes) visit(node);
  flush();
  return { html:output.join('') + html.slice(cursor), replacements };
}
