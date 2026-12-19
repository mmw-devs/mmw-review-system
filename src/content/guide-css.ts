import type { Strategy } from './strategy-schema';
import type { StrategyIssue } from './strategy-validation';

// 与攻略站的内容读取规则一致，只检查正文样式约定，不执行 CSS。
export function inspectGuideCss(css: string) {
  const source = css.replace(/\/\*[\s\S]*?\*\//gu, '');
  const classes = new Set<string>();
  const variables = new Set<string>();
  for (const match of source.matchAll(/\.(-?[_a-zA-Z][_a-zA-Z0-9-]*)/gu)) classes.add(match[1]!);
  for (const match of source.matchAll(/var\(\s*(--[._a-zA-Z0-9-]+)/gu)) variables.add(match[1]!);
  // 报告首个十六进制值或函数名，避免把 CSS 函数的任意参数写入 PR 评论。
  const colorLiteral = /#[0-9a-fA-F]{3,8}\b|\b(?:rgba?|hsla?)(?=\([^)]*\))/u.exec(source)?.[0];
  return { classes, variables, colorLiteral };
}

export function collectGuideCssIssues(
  css: ReturnType<typeof inspectGuideCss>,
  tokens: Strategy['tokens'],
): StrategyIssue[] {
  const issues: StrategyIssue[] = [];
  if (css.colorLiteral) {
    issues.push({
      code: 'E_CSS_COLOR_LITERAL', path: '',
      message: `检测到直接写入的颜色值（\`${css.colorLiteral}\`）。请将原文颜色保存在 \`tokens.colors\` 中，在 \`guide.css\` 中引用颜色变量或站点主题变量。`,
    });
  }
  const known = new Set([
    ...Object.keys(tokens.colors).map(id => '--guide-color-' + id),
    ...Object.keys(tokens.font_sizes).map(id => '--guide-font-size-' + id),
  ]);
  for (const name of css.variables) {
    if (known.has(name) || name.startsWith('--site-')) continue;
    issues.push({
      code: 'E_CSS_VARIABLE_UNKNOWN', path: '',
      message: `样式变量 \`${name}\` 未定义。请核对颜色或字号令牌，背景和边框也使用 \`--guide-color-<ID>\`。`,
    });
  }
  return issues;
}
