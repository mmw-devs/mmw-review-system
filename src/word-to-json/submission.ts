import { ConversionError } from './model';

// 文件名只负责确定读入顺序。返回原始拼写，以兼容区分大小写的文件系统。
export function orderVolumes(names: readonly string[]): string[] {
  const volumes = new Map<number, string>();
  let prefix: string | undefined;
  for (const name of names) {
    const standard = /^(?:overview|p([1-9]\d*))\.docx$/iu.exec(name);
    const local = /^([\p{L}\p{N}][\p{L}\p{N}_-]*)_(?:概述|p([1-9]\d*))\.docx$/iu.exec(name);
    if (!standard && !local) {
      throw new ConversionError('E_VOLUMES', '请使用 overview.docx、p1.docx 等文件名，或统一前缀的「名称_概述.docx」「名称_P1.docx」。');
    }
    const current = local?.[1]?.toLowerCase() ?? '';
    prefix ??= current;
    if (prefix !== current) throw new ConversionError('E_VOLUMES', '同一份攻略的所有分卷须使用相同的命名前缀。');
    const index = Number(standard?.[1] ?? local?.[2] ?? 0);
    if (!Number.isSafeInteger(index)) throw new ConversionError('E_VOLUMES', '阶段编号过大。');
    if (volumes.has(index)) throw new ConversionError('E_VOLUMES', index ? 'P' + index + ' 分卷重复。' : '概述分卷重复。');
    volumes.set(index, name);
  }
  if (!volumes.has(0)) throw new ConversionError('E_VOLUMES', '缺少概述分卷。');
  if (volumes.size < 2) throw new ConversionError('E_VOLUMES', '请至少提交一个阶段分卷。');
  return Array.from({ length:volumes.size }, (_, index) => {
    const name = volumes.get(index);
    if (!name) throw new ConversionError('E_VOLUMES', '缺少 P' + index + ' 分卷，请从 P1 开始连续编号。');
    return name;
  });
}
