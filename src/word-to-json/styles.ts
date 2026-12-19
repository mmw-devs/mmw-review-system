import type { Strategy } from '../content/strategy-schema';
import { ConversionError, digest } from './model';

// 动态值只允许结构化的颜色、字号和尺寸，不接受来自文档的 CSS。
export class Styles {
  readonly tokens: Strategy['tokens'] = { colors: {}, font_sizes: {} };
  readonly roles = new Map<string, string>();
  readonly rules = new Map<string, string>([
    ['guide-note', 'border-inline-start:3px solid currentColor;padding-inline:1em'],
    ['guide-center', 'text-align:center'], ['guide-right', 'text-align:right'],
    ['guide-left', 'text-align:left'], ['guide-both', 'text-align:justify'],
  ]);

  private token(prefix: 'color' | 'background' | 'border' | 'font-size', role: string, value: string, property: string) {
    const id = digest(JSON.stringify([role, value]));
    const name = 'guide-' + prefix + '-' + id;
    // 文字、背景和边框共用 tokens.colors，站点只为它们生成 --guide-color-*。
    const variable = prefix === 'font-size' ? '--guide-font-size-' : '--guide-color-';
    this.rules.set(name, property + ':var(' + variable + id + ')');
    this.roles.set(name, role);
    return { id, name };
  }

  color(kind: 'color' | 'background' | 'border', role: string, hex: string, source: string) {
    if (!/^[A-Fa-f0-9]{6}$/.test(hex)) throw new ConversionError('E_COLOR', '无法解析原文颜色。', source);
    const value = '#' + hex.toUpperCase();
    const { id, name } = this.token(kind, role, value, kind === 'color' ? 'color' : kind + '-color');
    this.tokens.colors[id] = { value };
    return name;
  }

  size(role: string, halfPoints: number) {
    const value = Number((halfPoints * 2 / 3).toFixed(4));
    const { id, name } = this.token('font-size', role, value + 'px', 'font-size');
    this.tokens.font_sizes[id] = { value, unit: 'px' };
    return name;
  }

  image(width: number, height: number) {
    const name = 'guide-image-' + width + '-' + height;
    this.rules.set(name, 'width:' + width / 9525 + 'px;max-width:100%;height:auto;aspect-ratio:' + width + '/' + height);
    return name;
  }

  css() {
    // 站点为每条选择器加上页面作用域，并从 tokens 注入变量值。
    return [
      '.guide-body{white-space:pre-wrap}',
      '.guide-body p:empty{min-height:1em}',
      ...Array.from(this.rules, ([name, rule]) => '.' + name + '{' + rule + '}'),
    ].join('\n') + '\n';
  }
}
