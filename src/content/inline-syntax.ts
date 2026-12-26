// 两端共用的正文文字节点语法。调用方负责 HTML 解码、选择生效区域及提供素材索引。
export type InlineAssetKind = 'role' | 'job' | 'entity' | 'buff' | 'action';
export type InlineLookup = (kind: InlineAssetKind, key: string) =>
  { status: string; name?: string; iconStatus?: string } | undefined;

export type InlineNode =
  | { type: 'text'; value: string }
  | { type: 'literal'; value: string }
  | { type: 'role' | 'job'; key: string; label?: string }
  | { type: 'entity'; key: string; name: string; count?: string; wave?: string; no?: string }
  | { type: 'status'; key: string; time?: string; stacks?: string }
  | { type: 'skill'; key: string }
  | { type: 'skillName'; name: string }
  | {
    type: 'damage'; damageType: 'magical' | 'physical' | 'special'; amount: string;
    hits?: string; mark?: 'stack' | 'skyward-leap';
  }
  | { type: 'dot'; amount: string }
  | { type: 'waymark'; key: string };

export class InlineSyntaxError extends Error {
  constructor(readonly marker: string, reason: string) {
    super('行内标记 ' + marker + ' ' + reason);
    this.name = 'InlineSyntaxError';
  }
}

const roleKeys = ['tank', 'healer', 'dps', 'melee', 'ranged', 'magic', 'ranged-magic', 'all', 'any'];
const pairedRoles = ['tank', 'healer', 'dps'];
const publicKey = /^[a-z0-9]+(?:-[a-z0-9]+)*$/u;
const integer = /^(?:0|[1-9]\d*)$/u;
const positive = /^[1-9]\d*$/u;
const visible = /[^\p{White_Space}\p{Default_Ignorable_Code_Point}]/u;

function checkText(raw: string, value: string, label: string): string {
  if (!visible.test(value) || /^[\p{White_Space}\uFEFF]|[\p{White_Space}\uFEFF]$/u.test(value)) {
    throw new InlineSyntaxError(raw, label + '须有可见文字，首尾不能有空白');
  }
  if (/<(?:\/?[a-z]|[!?])/iu.test(value)) {
    throw new InlineSyntaxError(raw, label + '不能包含 HTML');
  }
  return value;
}

function quotedName(raw: string, source: string): string {
  if (!/^"(?:[^"\\]|\\["\\])*"$/u.test(source)) {
    throw new InlineSyntaxError(raw, '名称须用双引号包围，只允许转义双引号和反斜杠');
  }
  const value = source.slice(1, -1).replace(/\\(["\\])/gu, '$1');
  if ([...value].length > 32) throw new InlineSyntaxError(raw, '名称不能超过 32 个字符');
  return checkText(raw, value, '名称');
}

function roleKey(raw: string, value: string): string {
  if (roleKeys.includes(value)) return value;
  const pair = value.split('|');
  if (pair.length === 2 && pair[0] !== pair[1] && pair.every(key => pairedRoles.includes(key))) {
    return pair.join('-');
  }
  throw new InlineSyntaxError(raw, '职能无效，双职能须用 | 连接 tank、healer、dps 中的两个不同职能');
}

// 只在当前位置读取一个完整参数，名称内允许空格。每种标记只接受明确列出的参数。
function argumentsOf(raw: string, source: string, allowed: string[]) {
  const args: Record<string, string> = {};
  const next = / +([a-z]+)=("(?:[^"\\]|\\["\\])*"|[^ "]+)(?= |$)/uy;
  while (next.lastIndex < source.length) {
    const match = next.exec(source);
    if (!match) throw new InlineSyntaxError(raw, '参数须写成 参数名=值，参数间用半角空格分隔');
    const key = match[1]!;
    const value = match[2]!;
    if (!allowed.includes(key)) throw new InlineSyntaxError(raw, '不支持参数 ' + key);
    if (Object.hasOwn(args, key)) throw new InlineSyntaxError(raw, '重复指定参数 ' + key);
    if (key === 'name') args[key] = quotedName(raw, value);
    else if (key === 'time') {
      if (value !== '?' && value !== 'permanent' &&
        (!/^(?:0|[1-9]\d*)(?:\.\d+)?s$/u.test(value) || !/[1-9]/u.test(value))) {
        throw new InlineSyntaxError(raw, 'time 须为带 s 的正秒数、permanent 或 ?');
      }
      args[key] = value;
    } else if (key === 'mark' || positive.test(value)) args[key] = value;
    else throw new InlineSyntaxError(raw, key + ' 须为正整数');
  }
  return args;
}

// 比较无前导零的十进制字符串，避免大整数转换为 Number 后丢失精度。
function validAmount(value: string): boolean {
  if (value === '?' || integer.test(value)) return true;
  const [low, high, extra] = value.split('~');
  return !!low && !!high && extra === undefined && integer.test(low) && integer.test(high) &&
    (low.length < high.length || (low.length === high.length && low < high));
}

type Warn = (message: string) => void;

function parseMarker(raw: string, lookup: InlineLookup, warn?: Warn): InlineNode {
  const body = raw.slice(1, -1);
  if (/[{\r\n\u0085\u2028\u2029]/u.test(body)) throw new InlineSyntaxError(raw, '不能嵌套或换行');
  const colon = body.indexOf(':');
  if (colon <= 0) throw new InlineSyntaxError(raw, '缺少类别或冒号');
  const type = body.slice(0, colon);
  const value = body.slice(colon + 1);

  function assetName(kind: InlineAssetKind, key: string, name?: string): string {
    if (!publicKey.test(key)) throw new InlineSyntaxError(raw, '素材键格式错误');
    const ref = kind + ':' + key;
    const asset = lookup(kind, key);
    if (!asset) throw new InlineSyntaxError(raw, '引用了不存在的素材 ' + ref);
    if (asset.status !== 'active') throw new InlineSyntaxError(raw, '引用的素材 ' + ref + ' 已退役');
    const display = name ?? asset.name;
    if (!display || !visible.test(display)) throw new InlineSyntaxError(raw, '素材 ' + ref + ' 缺少名称');
    if (asset.iconStatus === 'placeholder') warn?.('行内标记 ' + raw + ' 的素材 ' + ref + ' 图标待补，使用名称展示');
    return display;
  }

  if (type === 'role' || type === 'job') {
    const split = value.indexOf(':');
    const keyText = split < 0 ? value : value.slice(0, split);
    const label = split < 0 ? '' : value.slice(split + 1);
    if (type === 'job' && roleKeys.includes(keyText)) {
      throw new InlineSyntaxError(raw, 'job 须使用具体职业，职能请使用 role');
    }
    const key = type === 'role' ? roleKey(raw, keyText) : keyText;
    assetName(type, key);
    return label ? { type, key, label: checkText(raw, label, '角标') } : { type, key };
  }
  if (type === 'skill') {
    if (value.startsWith('"')) return { type: 'skillName', name: quotedName(raw, value) };
    assetName('action', value);
    return { type, key: value };
  }
  if (type === 'waymark') {
    if (!/^[A-D1-4]$/u.test(value)) throw new InlineSyntaxError(raw, '场地标点只能是 A–D 或 1–4');
    return { type, key: value };
  }
  if (type === 'dot') {
    if (!integer.test(value)) throw new InlineSyntaxError(raw, '每跳伤害须为非负整数');
    return { type, amount: value };
  }

  const space = value.indexOf(' ');
  const head = space < 0 ? value : value.slice(0, space);
  const tail = value.slice(head.length);
  if (type === 'entity') {
    if (head === '061712' || head === '061707') {
      throw new InlineSyntaxError(raw, '通用实体请使用 ' + (head === '061712' ? 'boss' : 'enemy'));
    }
    const args = argumentsOf(raw, tail, ['name', 'count', 'no', 'wave']);
    if (args.no && args.count && args.count !== '1') {
      throw new InlineSyntaxError(raw, 'no 不能和大于 1 的 count 并用');
    }
    const key = head === 'boss' ? '061712' : head === 'enemy' ? '061707' : head;
    const fallback = head === 'boss' ? 'BOSS' : head === 'enemy' ? '敌人' : undefined;
    const name = assetName('entity', key, args.name ?? fallback);
    return { type, key, ...args, name };
  }
  if (type === 'status') {
    const args = argumentsOf(raw, tail, ['time', 'stacks']);
    assetName('buff', head);
    return { type, key: head, ...args };
  }
  if (type === 'damage') {
    const [damageType, amount, extra] = head.split(':');
    if (damageType !== 'magical' && damageType !== 'physical' && damageType !== 'special') {
      throw new InlineSyntaxError(raw, '伤害类型只能是 magical、physical 或 special');
    }
    if (!amount || extra !== undefined || !validAmount(amount)) {
      throw new InlineSyntaxError(raw, '伤害数值须为非负整数、用 ~ 连接的递增整数区间或 ?');
    }
    const args = argumentsOf(raw, tail, ['hits', 'mark']);
    if (args.mark && args.mark !== 'stack' && args.mark !== 'skyward-leap') {
      throw new InlineSyntaxError(raw, 'mark 只能是 stack 或 skyward-leap');
    }
    return { type, damageType, amount, ...args };
  }
  throw new InlineSyntaxError(raw, '使用了未知类别 ' + type);
}

/**
 * 输入是已解码的单个 HTML 文字节点。literal 保留转义示例，跳过自动词条匹配。
 * 默认遇错即抛出。审核时可传 onError 收集问题，按原文保留坏标记并从下个边界继续。
 */
export function parseInlineText(
  text: string, lookup: InlineLookup, warn?: Warn, onError?: (error: InlineSyntaxError) => void,
): InlineNode[] {
  const nodes: InlineNode[] = [];
  const example = /\{\{[a-zA-Z][a-zA-Z0-9-]*:[^{}\r\n\u0085\u2028\u2029]*\}\}/uy;
  let start = 0;
  for (let i = 0; i < text.length;) {
    const char = text[i];
    if (char !== '{' && char !== '}') {
      i++;
      continue;
    }
    if (start < i) nodes.push({ type: 'text', value: text.slice(start, i) });
    if (text[i + 1] === char) {
      example.lastIndex = i;
      const literal = example.exec(text)?.[0];
      nodes.push({ type: 'literal', value: literal ? literal.slice(1, -1) : char });
      i += literal?.length ?? 2;
    } else {
      const end = char === '}' ? i : text.indexOf('}', i + 1);
      const raw = text.slice(i, end < 0 ? text.length : end + 1);
      try {
        if (char === '}') throw new InlineSyntaxError(raw, '右花括号未配对');
        if (end < 0) throw new InlineSyntaxError(raw, '未闭合，不能跨 HTML 节点');
        nodes.push(parseMarker(raw, lookup, warn));
      } catch (error) {
        if (!onError || !(error instanceof InlineSyntaxError)) throw error;
        onError(error);
        nodes.push({ type: 'literal', value: raw });
      }
      i += raw.length;
    }
    start = i;
  }
  if (start < text.length) nodes.push({ type: 'text', value: text.slice(start) });
  return nodes;
}
