// 攻略 JSON 可引用的正文样式类。CSS 规则与 CSS 生成只保存在攻略站样式库；
// 本文件只记录审核系统校验和转换器共用的类名契约，修改时需与站点同步。
export const GUIDE_STYLE_CLASSES: ReadonlySet<string> = new Set([
  'guide-body',
  'guide-link',
  'guide-note',
  'guide-center',
  'guide-right',
  'guide-left',
  'guide-both',
  'guide-cell-top',
  'guide-cell-center',
  'guide-cell-bottom',
  'guide-figure',
  'guide-figure-plain',
  'guide-figure-max-w-100',
  'guide-figure-max-w-120',
  'guide-figure-max-w-150',
]);

export const GUIDE_TOKEN_CLASS_RE = /^guide-(color|background|border|font-size)-(.+)$/u;

const GUIDE_IMAGE_CLASS_RE = /^guide-image-([1-9]\d*)-([1-9]\d*)$/u;

export function isGuideImageClass(name: string): boolean {
  const match = GUIDE_IMAGE_CLASS_RE.exec(name);
  if (!match) return false;
  const width = Number(match[1]);
  const height = Number(match[2]);
  return Number.isSafeInteger(width) && Number.isSafeInteger(height)
    && width <= 1_000_000_000 && height <= 1_000_000_000;
}
