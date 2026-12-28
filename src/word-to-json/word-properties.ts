import type { Element } from '@xmldom/xmldom';
import type { Docx } from './docx-package';
import { ConversionError, type Profile, type Issue } from './model';
import { A, W, attr, child, children, numberInRange, part, val } from './xml';
import type { Styles } from './styles';

function enabled(e?: Element) {
  return !!e && !['0', 'false', 'off', 'none'].includes(attr(e) ?? '');
}

const highlights = new Map(Object.entries({
  yellow: 'FFFF00', red: 'FF0000', blue: '0000FF', green: '00FF00', cyan: '00FFFF',
  magenta: 'FF00FF', darkBlue: '000080', darkCyan: '008080', darkGreen: '008000',
  darkMagenta: '800080', darkRed: '800000', darkYellow: '808000', darkGray: '808080',
  lightGray: 'C0C0C0', black: '000000', white: 'FFFFFF',
}));

export class Properties {
  private readonly definitions = new Map<string, Element>();
  private readonly defaults = new Map<string, string>();
  private readonly theme = new Map<string, string>();
  private readonly docDefaults?: Element;

  constructor(doc: Docx, private profile: Profile, private styles: Styles, private issues: Issue[]) {
    const sheet = part(doc, 'styles');
    this.docDefaults = child(sheet, 'docDefaults');
    for (const style of children(sheet, 'style')) {
      const id = attr(style, 'styleId');
      if (!id || this.definitions.has(id)) throw new ConversionError('E_STYLE', 'Word 样式 ID 为空或重复。');
      this.definitions.set(id, style);
      if (['1', 'true', 'on'].includes(attr(style, 'default') ?? '')) this.defaults.set(attr(style, 'type') ?? '', id);
    }
    const scheme = part(doc, 'theme')?.getElementsByTagNameNS(A, 'clrScheme')[0];
    for (const color of children(scheme)) {
      const value = children(color)[0];
      const hex = value?.getAttribute('lastClr') ?? value?.getAttribute('val');
      if (hex && color.localName) this.theme.set(color.localName, hex);
    }
  }

  private chain(id: string | undefined, source: string) {
    const list: Element[] = [];
    while (id) {
      const e = this.definitions.get(id);
      if (!e || list.includes(e) || list.length > 64) throw new ConversionError('E_STYLE', '样式缺失、继承过深或存在循环。', source);
      list.push(e);
      id = val(e, 'basedOn');
    }
    return list;
  }

  paragraph(p: Element, source: string) {
    const direct = child(p, 'pPr');
    const id = val(direct, 'pStyle') ?? this.defaults.get('paragraph');
    const chain = this.chain(id, source);
    const layers = [direct, ...chain.map(s => child(s, 'pPr')), child(child(this.docDefaults, 'pPrDefault'), 'pPr')];
    const find = (tag: string) => layers.map(l => child(l, tag)).find(Boolean);
    const outline = attr(find('outlineLvl'));
    const labels = chain.flatMap(s => [attr(s, 'styleId')!, val(s, 'name') ?? '']);
    const mapped = labels.find(s => Object.hasOwn(this.profile.headings, s));
    const named = labels.map(s => /^(?:heading|标题)\s*([1-9])$/i.exec(s)?.[1]).find(Boolean);
    const level = outline !== undefined ? numberInRange(outline, 0, 9, source) + 1
      : mapped ? this.profile.headings[mapped] : named ? +named : undefined;
    const align = attr(find('jc'));
    const classes = align && ['center', 'left', 'right', 'both'].includes(align) ? ['guide-' + align] : [];
    const background = this.background(find('shd'), id ?? 'paragraph', source);
    if (background) classes.push(background);
    return {
      id, chain, classes, num: find('numPr'), level: level === 10 ? undefined : level,
      title: labels.some(s => /^(?:title|标题)$/i.test(s)),
      macro: labels.some(s => s === 'Macro' || s === '宏'),
      code: labels.some(s => this.profile.codeStyles.includes(s)),
      quote: labels.some(s => /^(?:quote|引用)$/i.test(s)),
    };
  }

  private color(e: Element, fill: boolean, source: string) {
    const key = attr(e, fill ? 'themeFill' : 'themeColor');
    if (!key || key === 'none') return attr(e, fill ? 'fill' : 'val');
    const alias = new Map(Object.entries({ dark1:'dk1', dark2:'dk2', light1:'lt1', light2:'lt2',
      text1:'dk1', text2:'dk2', background1:'lt1', background2:'lt2', hyperlink:'hlink', followedHyperlink:'folHlink' }));
    const base = this.theme.get(alias.get(key) ?? key);
    const prefix = fill ? 'themeFill' : 'theme';
    if (!base || !/^[0-9a-f]{6}$/i.test(base) || attr(e, prefix + 'Tint') || attr(e, prefix + 'Shade')) {
      throw new ConversionError('E_THEME', '主题色缺失或带有尚未支持的明暗调整。', source);
    }
    return base;
  }

  background(e: Element | undefined, role: string, source: string) {
    if (!e || attr(e) === 'nil') return;
    const color = this.color(e, true, source);
    if (color && color !== 'auto') return this.styles.color('background', role, color, source);
  }

  format(r: Element, p: ReturnType<Properties['paragraph']>, html: string, source: string) {
    const direct = child(r, 'rPr');
    const style = val(direct, 'rStyle') ?? this.defaults.get('character');
    const role = [p.id, style].join('/');
    const character = this.chain(style, source);
    const inherited = [...character, ...p.chain].map(s => child(s, 'rPr'));
    const defaults = child(child(this.docDefaults, 'rPrDefault'), 'rPr');
    const layers = [direct, ...inherited, defaults];
    const get = (key: string) => layers.map(l => child(l, key)).find(Boolean);
    const toggle = (key: string) => {
      const local = child(direct, key);
      return local ? enabled(local) : inherited.reduce((v, l) => v !== enabled(child(l, key)), enabled(child(defaults, key)));
    };
    if (toggle('vanish') || enabled(get('webHidden')) || enabled(get('specVanish'))) {
      throw new ConversionError('E_HIDDEN', '存在隐藏文字，请确认可见内容。', source);
    }
    if (!html) return html;
    const classes = [];
    const colorNode = get('color');
    const color = colorNode && this.color(colorNode, false, source);
    if (color && color !== 'auto') classes.push(this.styles.color('color', role, color, source));
    const mark = attr(get('highlight'));
    const background = mark && mark !== 'none'
      ? this.styles.color('background', role, highlights.get(mark) ?? '', source)
      : this.background(get('shd'), role, source);
    if (background) classes.push(background);
    const size = attr(get('sz'));
    if (size) classes.push(this.styles.size(role, numberInRange(size, 1, 3276, source)));
    if (classes.length) html = '<span class="' + classes.join(' ') + '">' + html + '</span>';
    if (toggle('b')) html = '<strong>' + html + '</strong>';
    if (toggle('i')) html = '<em>' + html + '</em>';
    if (enabled(get('u'))) html = '<u>' + html + '</u>';
    if (toggle('strike') || enabled(get('dstrike'))) {
      html = '<s>' + html + '</s>';
      this.issues.push({ code:'I_STRIKE', severity:'info', message:'已保留删除线，请检查是否表示方案作废。', source:[source] });
    }
    const vertical = attr(get('vertAlign'));
    if (vertical === 'superscript') html = '<sup>' + html + '</sup>';
    if (vertical === 'subscript') html = '<sub>' + html + '</sub>';
    if (!p.code && character.some(s => this.profile.codeStyles.includes(attr(s, 'styleId')!) ||
      this.profile.codeStyles.includes(val(s, 'name') ?? ''))) html = '<code>' + html + '</code>';
    return html;
  }
}
