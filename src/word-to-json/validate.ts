import type { Strategy } from '../content/strategy-schema';
import { collectHtmlIssues } from '../content/validate-html';
import { ConversionError } from './model';

export { collectHtmlIssues } from '../content/validate-html';

/**
 * 保留转换器的单错误抛出口：收集器按原顺序找到第一条问题后抛出，
 * 调用方（内容 PR 校验）改用 collectHtmlIssues 取得完整清单。
 */
export function validateHtml(strategy: Strategy, classes: ReadonlySet<string>): void {
  const first = collectHtmlIssues(strategy, classes)[0];
  if (first) throw new ConversionError(first.code, first.message, first.source);
}
