import { submissionSchema, type Submission } from '../content/strategy-schema';
import { ConversionError } from './model';

const fields = new Map<string, keyof Submission>([
  ['副本名称', 'name'], ['副本简称', 'short'], ['副本分类', 'type'],
  ['攻略简介', 'description'], ['原文档链接', 'docLink'], ['视频攻略链接', 'videoLink'],
]);

function invalid(message: string): never {
  throw new ConversionError('E_SUBMISSION', message, 'PR/攻略信息');
}

// 只读取指定章节的逐行键值，跳过模板注释和其他章节的代码示例。
export function parseSubmission(duty: string, body: string, previous?: unknown): Submission {
  if (typeof body !== 'string') invalid('请填写 PR 描述。');
  const base = previous === undefined ? undefined : submissionSchema.safeParse(previous);
  if (base && (!base.success || base.data.duty !== duty)) invalid('已有投稿信息无效或与副本目录不匹配。');
  const submitted: Record<string, string> = {};
  const seen = new Set<string>();
  let found = false;
  let active = false;
  let fence = '';
  let comment = false;
  for (const raw of body.split(/\r\n?|\n/)) {
    const line = raw.trim();
    if (fence) {
      if (line.startsWith(fence) && /^(?:`+|~+)$/u.test(line)) fence = '';
      continue;
    }
    if (comment || line.startsWith('<!--')) {
      comment = !line.includes('-->');
      continue;
    }
    if (!active) {
      fence = /^(?:`{3,}|~{3,})/u.exec(line)?.[0] ?? '';
      if (fence) continue;
    }
    if (/^#{1,2}[ \t]/u.test(line)) {
      active = /^##[ \t]+攻略信息$/u.test(line);
      if (active && found) invalid('请只保留一个「攻略信息」章节。');
      found ||= active;
      continue;
    }
    if (!active || !line) continue;
    const split = line.search(/[:：]/u);
    const label = line.slice(0, split).trim();
    const field = fields.get(label);
    if (split < 1 || !field) invalid('请按模板逐行填写攻略信息，不要增加其他字段。');
    if (seen.has(field)) invalid(label + '重复填写。');
    seen.add(field);
    const value = line.slice(split + 1).trim();
    if (value) submitted[field] = value;
  }
  if (!found && !base) invalid('首次投稿请在 PR 描述中添加「## 攻略信息」并填写副本名称。');
  const parsed = submissionSchema.safeParse({ ...base?.data, ...submitted, duty });
  if (!parsed.success) {
    const key = parsed.error.issues[0]?.path[0];
    const label = [...fields].find(([, field]) => field === key)?.[0] ?? '副本目录名';
    invalid('请检查' + label + '，副本名称必填，分类限 raid、ultimate 或 trial，链接须为无账号密码的 HTTP(S) 地址。');
  }
  return parsed.data;
}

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
