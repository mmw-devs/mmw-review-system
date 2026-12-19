import assert from 'node:assert/strict';
import test from 'node:test';
import { guideStyles, isGuideStyleClass, parseGuideTokenClass } from '../src/content/style-contract';
import { guideStyleContractSchema } from '../src/content/style-contract-schema';

test('审核系统继承全部站点固定类、令牌前缀和图片尺寸边界', () => {
  for (const name of guideStyles.staticClasses) assert.ok(isGuideStyleClass(name), name);
  for (const { prefix, table } of Object.values(guideStyles.tokenClasses)) {
    assert.deepEqual(parseGuideTokenClass(prefix + 'demo'), { table, id: 'demo' });
  }
  const { prefix, maxEmu } = guideStyles.imageClass;
  assert.ok(isGuideStyleClass(prefix + maxEmu + '-1'));
  assert.ok(!isGuideStyleClass(prefix + (maxEmu + 1) + '-1'));
});

test('无效或含冲突前缀的清单不能覆盖离线版本', () => {
  const { imageClass, staticClasses, tokenClasses } = guideStyles;
  for (const invalid of [
    { version: 2 }, { css: '.guide-other{}' }, { staticClasses: [] },
    { staticClasses: [...staticClasses, staticClasses[0]] },
    { staticClasses: ['guide-<invalid>'] },
    { staticClasses: [tokenClasses.color.prefix + 'fake'] },
    { imageClass: { ...imageClass, maxEmu: 0 } },
    { imageClass: { ...imageClass, prefix: tokenClasses.color.prefix } },
    { tokenClasses: { ...tokenClasses, background: tokenClasses['font-size'] } },
  ]) assert.equal(guideStyleContractSchema.safeParse({ ...guideStyles, ...invalid }).success, false);
});
