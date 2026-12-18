import type { Strategy } from '../content/strategy-schema';
import { GUIDE_STYLE_CLASSES } from '../content/style-contract';
import { ConversionError, digest } from './model';

// 只登记 JSON 使用的样式类与令牌；CSS 规则和 CSS 生成由攻略站样式库维护。
export class Styles {
  readonly tokens: Strategy['tokens'] = { colors: {}, font_sizes: {} };
  readonly roles = new Map<string, string>();
  readonly classes = new Set<string>(GUIDE_STYLE_CLASSES);

  private token(prefix: string, role: string, value: string) {
    const id = digest(JSON.stringify([role, value]));
    const name = 'guide-' + prefix + '-' + id;
    this.classes.add(name);
    this.roles.set(name, role);
    return { id, name };
  }

  color(kind: 'color' | 'background' | 'border', role: string, hex: string, source: string) {
    if (!/^[A-Fa-f0-9]{6}$/.test(hex)) throw new ConversionError('E_COLOR', '无法解析原文颜色。', source);
    const value = '#' + hex.toUpperCase();
    const { id, name } = this.token(kind, role, value);
    this.tokens.colors[id] = { value };
    return name;
  }

  size(role: string, halfPoints: number) {
    const value = Number((halfPoints * 2 / 3).toFixed(4));
    const { id, name } = this.token('font-size', role, value + 'px');
    this.tokens.font_sizes[id] = { value, unit: 'px' };
    return name;
  }

  image(width: number, height: number) {
    const name = 'guide-image-' + width + '-' + height;
    this.classes.add(name);
    return name;
  }

  cell(align: 'top' | 'center' | 'bottom') {
    const name = 'guide-cell-' + align;
    this.classes.add(name);
    return name;
  }
}
