import snapshot from './guide-styles.lock.json';
import { styleLockSchema } from './style-contract-schema';

// 转换器、JSON 校验器和打包后的 Actions 入口都使用这一份离线清单。
export const { revision: styleRevision, contract: guideStyles } = styleLockSchema.parse(snapshot);
const fixed = new Set(guideStyles.staticClasses);
const tokenClasses = Object.values(guideStyles.tokenClasses);
const { imageClass } = guideStyles;

export function parseGuideTokenClass(name: string) {
  for (const { prefix, table } of tokenClasses) {
    if (name.startsWith(prefix) && name.length > prefix.length) return { table, id: name.slice(prefix.length) };
  }
  return null;
}

export function isGuideStyleClass(name: string): boolean {
  if (fixed.has(name)) return true;
  if (!name.startsWith(imageClass.prefix)) return false;
  const match = /^([1-9]\d*)-([1-9]\d*)$/u.exec(name.slice(imageClass.prefix.length));
  return !!match && Number(match[1]) <= imageClass.maxEmu && Number(match[2]) <= imageClass.maxEmu;
}
