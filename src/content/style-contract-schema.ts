import { z } from 'zod';

// 只接收站点导出的数据，规则中不允许携带脚本、正则表达式或 CSS。
const prefix = z.string().regex(/^guide-[a-z0-9]+(?:-[a-z0-9]+)*-$/u);
const color = z.strictObject({ prefix, table: z.literal('colors') });
export const guideStyleContractSchema = z.strictObject({
  version: z.literal(1),
  staticClasses: z.array(z.string().regex(/^guide-[a-z0-9]+(?:-[a-z0-9]+)*$/u)).min(1),
  tokenClasses: z.strictObject({
    color, background: color, border: color,
    'font-size': z.strictObject({ prefix, table: z.literal('font_sizes') }),
  }),
  imageClass: z.strictObject({ prefix, maxEmu: z.int().positive() }),
}).refine(({ staticClasses, tokenClasses, imageClass }) => {
  const prefixes = [...Object.values(tokenClasses), imageClass].map(entry => entry.prefix);
  return new Set(staticClasses).size === staticClasses.length && prefixes.every((prefix, index) =>
    !prefixes.some((other, i) => i !== index && other.startsWith(prefix))
    && !staticClasses.some(name => name.startsWith(prefix)));
}, '站点清单中存在重复类名或冲突的样式前缀');

export const styleLockSchema = z.strictObject({
  revision: z.string().regex(/^[a-f0-9]{40}$/u),
  contract: guideStyleContractSchema,
});
