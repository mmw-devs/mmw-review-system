import { strategySchema, type Strategy } from './strategy-schema';
import { collectHtmlIssues } from './validate-html';

export interface StrategyIssue {
  code: string;
  /** JSON Pointer，空字符串表示整个文件或文件级问题。 */
  path: string;
  message: string;
  /** 仅 JSON 语法错误使用，均为 1 起始。 */
  line?: number;
  column?: number;
}

export interface StrategyValidationResult {
  issues: StrategyIssue[];
  /** 素材待补等提示不改变通过状态。 */
  warnings?: StrategyIssue[];
  /** 仅当 JSON 通过结构校验时返回，供调用方继续核对资源文件。 */
  strategy?: Strategy;
}

interface IssueLike {
  code?: string;
  path?: PropertyKey[];
  message?: string;
  pattern?: string;
  values?: unknown[];
  expected?: string;
  issues?: IssueLike[];
}

const typeNames: Record<string, string> = {
  string: '字符串',
  number: '数字',
  boolean: '布尔值',
  object: '对象',
  array: '数组',
  record: '对象',
  undefined: '未定义（缺少该字段）',
  null: '空值',
};

function typeName(value: unknown): string {
  const name = String(value);
  return typeNames[name] ?? name;
}

function pointer(path: PropertyKey[]): string {
  return path.map(segment => '/' + String(segment).replace(/~/gu, '~0').replace(/\//gu, '~1')).join('');
}

function lineColumn(text: string, offset: number): { line: number; column: number } {
  const position = Math.max(0, Math.min(offset, text.length));
  let line = 1;
  let lineStart = 0;
  for (let index = 0; index < position; index++) {
    if (text[index] === '\n') {
      line++;
      lineStart = index + 1;
    }
  }
  return { line, column: position - lineStart + 1 };
}

function syntaxReason(message: string): string {
  const reasons: [RegExp, string][] = [
    [/^Unexpected end of JSON input/u, 'JSON 内容提前结束'],
    [/^Expected property name or '\}'/u, '属性名后缺少冒号，或对象缺少右花括号 `}`'],
    [/^Expected ',' or '\}' after property value/u, '属性值后缺少逗号或右花括号 `}`'],
    [/^Expected ',' or '\]' after array element/u, '数组元素后缺少逗号或右方括号 `]`'],
    [/^Expected double-quoted property name/u, '属性名必须使用双引号'],
    [/^Expected ':' after property name/u, '属性名后缺少冒号'],
    [/^Unterminated string in JSON/u, '字符串没有正确结束（缺少双引号）'],
    [/^Unexpected token/u, '出现意外的字符'],
  ];
  for (const [pattern, reason] of reasons) {
    if (pattern.test(message)) return reason;
  }
  return message || 'JSON 内容无法解析';
}

function jsonSyntaxIssue(text: string, error: unknown): StrategyIssue {
  const raw = error instanceof Error ? error.message : String(error);
  let line: number | undefined;
  let column: number | undefined;
  const lineColumnMatch = /\(line (\d+) column (\d+)\)/u.exec(raw);
  const positionMatch = /at position (\d+)/u.exec(raw);
  if (lineColumnMatch) {
    line = Number(lineColumnMatch[1]);
    column = Number(lineColumnMatch[2]);
  } else if (positionMatch) {
    const position = lineColumn(text, Number(positionMatch[1]));
    line = position.line;
    column = position.column;
  }
  const clean = raw.replace(/ in JSON at position \d+.*$/u, '').replace(/ \(line \d+ column \d+\)$/u, '');
  const reason = syntaxReason(clean);
  const location = line !== undefined && column !== undefined ? `第 ${line} 行第 ${column} 列` : '无法定位行列';
  return {
    code: 'E_JSON_SYNTAX',
    path: '',
    message: `JSON 语法错误（${location}）：${reason}。`,
    line,
    column,
  };
}

function flattenIssues(issue: IssueLike, inheritedPath: PropertyKey[] = []): IssueLike[] {
  const path = [...inheritedPath, ...(issue.path ?? [])];
  if (issue.code === 'invalid_key' && Array.isArray(issue.issues)) {
    return issue.issues.flatMap(inner => flattenIssues(inner, path));
  }
  return [{ ...issue, path }];
}

function translateIssue(issue: IssueLike): string {
  const message = issue.message ?? '';
  const path = issue.path ?? [];
  const last = path.length ? String(path[path.length - 1]) : '';

  if (message.startsWith('Unrecognized key:')) {
    const keys = message.slice('Unrecognized key:'.length).trim();
    return `存在规范未定义的字段 ${keys}。`;
  }
  if (message.startsWith('Invalid key in record')) return '对象的键名格式错误。';

  const typeMatch = /^Invalid input: expected (.+), received (.+)$/u.exec(message);
  if (typeMatch) {
    const expected = typeMatch[1]!;
    const received = typeMatch[2]!;
    if (received === 'undefined') return `缺少必填字段（应为${typeName(expected)}）。`;
    return `字段类型错误：应为${typeName(expected)}，实际是${typeName(received)}。`;
  }

  if (issue.code === 'invalid_value' || message.startsWith('Invalid option: expected one of')) {
    const values = Array.isArray(issue.values) ? issue.values : [];
    if (values.length === 1) return `只允许取值 \`${JSON.stringify(values[0])}\`。`;
    if (values.length > 1) return `只允许以下取值：${values.map(value => `\`${JSON.stringify(value)}\``).join('、')}。`;
  }
  if (issue.code === 'too_small' || message.startsWith('Too small')) {
    if (path.includes('font_sizes') && last === 'value') return '字号必须为大于 0 的有限数字。';
    if (typeof issue.expected === 'number') return `数值须大于 ${issue.expected}。`;
    return '数值小于允许的最小值。';
  }
  if (message.startsWith('Invalid string: must match pattern')) {
    if (last === 'banner') return '封面须为 `assets` 中登记的资源 ID（只能使用小写字母、数字，并可用 `-` 或 `_` 连接）。';
    const pattern = issue.pattern ?? '';
    if (pattern.includes('#[0-9a-fA-F]{6}')) {
      return '颜色值须为 `#RRGGBB` 形式的六位十六进制颜色。';
    }
    if (pattern.includes('assets') && pattern.includes('\\/')) {
      return '资源路径须为 `assets/` 开头、只含允许字符且带扩展名的相对路径。';
    }
    if (pattern.includes('a-z0-9') && pattern.includes('[-_]')) {
      return 'ID 只能使用小写字母、数字，并可用 `-` 或 `_` 连接。';
    }
    return `格式不符合要求（须匹配 \`${pattern}\`）。`;
  }
  if (message.startsWith('Invalid input: expected one of')) return '取值不在允许范围内。';
  if (message.startsWith('Too big')) return '数值大于允许的最大值。';

  if (message.startsWith('Invalid literal')) return '取值不符合固定要求。';
  return message || '字段不符合规范。';
}

/**
 * 校验一份攻略 JSON 文本。结构错误与内容规则问题会一并返回，不因第一条错误停止。
 */
export function validateStrategyJsonText(text: string): StrategyValidationResult {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    return { issues: [jsonSyntaxIssue(text, error)] };
  }
  const parsed = strategySchema.safeParse(value);
  if (!parsed.success) {
    const issues = parsed.error.issues.flatMap(issue => flattenIssues(issue as IssueLike));
    return {
      issues: issues.map(issue => ({
        code: 'E_JSON_SCHEMA',
        path: issue.path?.length ? pointer(issue.path) : '',
        message: translateIssue(issue),
      })),
    };
  }
  const strategy = parsed.data;
  const warnings: StrategyIssue[] = [];
  const htmlIssues = collectHtmlIssues(strategy, ({ code, source, message }) =>
    warnings.push({ code, path: source, message }));
  return {
    ...(warnings.length ? { warnings } : {}),
    issues: htmlIssues.map(issue => ({
      code: issue.code,
      path: issue.source,
      message: issue.message,
    })),
    strategy,
  };
}
