import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { strategySchema, submissionSchema, type Strategy } from '../content/strategy-schema';
import { readDocx, MAX_DOCX_BYTES, MAX_EXPANDED_BYTES } from './docx-package';
import { readWord } from './word-reader';
import { ConversionError, diagnostic, digest, type Issue, type Profile, profileSchema } from './model';
import { orderVolumes } from './submission';
import { Resources, type Resource } from './resources';
import { Styles } from './styles';
import { phaseMarker, splitDocument } from './structure';
import { assemble } from './coverage';
import { validateHtml } from './validate';

export type ConversionRequest = {
  submission: unknown;
  attachments?: ReadonlyMap<string, Uint8Array>;
  profile?: unknown;
  revision?: { head:string; workflow:string };
} & ({ document:Uint8Array; volumes?:never } | { volumes:ReadonlyMap<string, Uint8Array>; document?:never });

async function readInputs(request: ConversionRequest, profile: Profile, styles: Styles, resources: Resources,
  issues: Issue[], inputs: Record<string,string>) {
  const word: ReturnType<typeof readWord> = { blocks:[], inventory:new Map(), anchors:new Map() };
  const names = request.volumes ? orderVolumes([...request.volumes.keys()]) : [''];
  let compressed = MAX_DOCX_BYTES;
  let expanded = MAX_EXPANDED_BYTES;
  for (const [index, name] of names.entries()) {
    const bytes = name ? request.volumes?.get(name) : request.document;
    if (!(bytes instanceof Uint8Array) || bytes.byteLength > compressed) {
      throw new ConversionError('E_DOCX_LIMIT', '全部 Word 文档合计不得超过 512 MiB。', name);
    }
    compressed -= bytes.byteLength;
    inputs[name ? 'volume/' + name : 'document'] = digest(bytes);
    try {
      const doc = await readDocx(Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes), expanded);
      for (const data of doc.files.values()) expanded -= data.byteLength;
      const part = readWord(doc, index ? { ...profile, title:'style' } : profile, styles, resources, issues, name);
      if (name) {
        const first = part.blocks.find(b => b.text.trim() || b.hasImage || b.kind === 'table');
        const misplaced = part.blocks.find(b => {
          if (!b.level || b.level > 6 || b.isTitle) return false;
          const phase = phaseMarker(b.text)?.[2];
          return phase && (!index || phase.split('.')[0] !== String(index));
        });
        if (misplaced || (index && (!first?.level || first.level > 6 || phaseMarker(first.text)?.[2] !== String(index)))) {
          throw new ConversionError('E_VOLUME_PHASE', index ? '阶段文件须从对应的 P 标题开始，且不能混入其他阶段。'
            : '概述中含有阶段标题，请检查分卷边界。', misplaced?.source ?? first?.source ?? name);
        }
      }
      for (const block of part.blocks) word.blocks.push(block);
      for (const [source, record] of part.inventory) word.inventory.set(source, record);
      for (const [anchor, source] of part.anchors) word.anchors.set(anchor, source);
    } catch (error) {
      if (name && error instanceof ConversionError && !error.source.startsWith(name)) {
        throw new ConversionError(error.code, error.message, error.source ? name + '/' + error.source : name);
      }
      throw error;
    }
  }
  return word;
}

export function json(data: unknown) {
  return JSON.stringify(data, null, 2) + '\n';
}

// tsx 在受信的开发分支运行，绑定实际使用的脚本与依赖，不读取投稿目录的代码。
function sourcesHash(directory: string) {
  const files = readdirSync(directory).filter(f => f.endsWith('.ts')).sort();
  return digest(json(files.map(file => [file, digest(readFileSync(join(directory, file)))])));
}

function tools() {
  return {
    node: process.version,
    converter: sourcesHash(__dirname),
    contract: sourcesHash(join(__dirname, '../content')),
    lock: digest(readFileSync(join(__dirname, '../../package-lock.json'))),
    styles: digest(readFileSync(join(__dirname, 'styles.ts'))),
  };
}

function sorted(issues: Issue[]) {
  return issues.sort((a, b) => {
    // 图片按第一次出现的正文顺序列出，不能按 XML 标签名把段落排到所有表格前面。
    if (a.code === 'I_REUSE' || b.code === 'I_REUSE') {
      return Number(a.code === 'I_REUSE') - Number(b.code === 'I_REUSE');
    }
    const left = (a.source[0] ?? '') + '/' + a.code;
    const right = (b.source[0] ?? '') + '/' + b.code;
    return left < right ? -1 : left > right ? 1 : 0;
  });
}

function candidate(strategy: Strategy, resources: Resource[], styles: Styles, duty: string,
  mapping: Pick<ReturnType<typeof assemble>, 'sources'|'derived'>,
  inputs: Record<string, string>, issues: Issue[], revision: ConversionRequest['revision']) {
  const css = styles.css(duty);
  const versions = tools();
  const manifest = {
    complete: true, status: 'candidate', scope: revision ? 'pull-request' : 'local',
    ...(revision ? { revision } : {}),
    fingerprint: digest(json({ versions, inputs })), versions, inputs,
    files: {
      'strategy.json': digest(json(strategy)),
      'guide.css': digest(css),
      ...Object.fromEntries(resources.map(r => [r.path, r.sha256])),
    },
    sources: mapping.sources,
    derived: mapping.derived,
    resources: resources.map(({ bytes, ...metadata }) => metadata),
    styles: Object.fromEntries(styles.roles),
    issues: sorted(issues),
  };
  return { status:'candidate' as const, strategy, resources, css, manifest, issues };
}

export type ConversionResult = ReturnType<typeof candidate> | { status:'failed'; issues: Issue[] };

export async function convertWord(request: ConversionRequest): Promise<ConversionResult> {
  const issues: Issue[] = [];
  const failure = (): ConversionResult => ({ status:'failed', issues:sorted(issues) });
  try {
    if (request.revision && ![request.revision.head, request.revision.workflow].every(v => /^[0-9a-f]{40}$/.test(v))) {
      throw new ConversionError('E_REVISION_ID', '投稿或转换器提交版本无效。');
    }
    const metadata = submissionSchema.safeParse(request.submission);
    if (!metadata.success) throw new ConversionError('E_SUBMISSION', '请核对投稿元信息中的副本短 ID、名称及可选字段。');
    const profile = profileSchema.safeParse(request.profile === undefined ? {} : request.profile);
    if (!profile.success) throw new ConversionError('E_PROFILE', '转换配置格式无效。');
    const { duty, banner, ...details } = metadata.data;
    const styles = new Styles();
    const resources = new Resources(issues);
    const cover = banner ? request.attachments?.get(banner) : undefined;
    if (banner && !cover) throw new ConversionError('E_BANNER', '未提供指定的封面文件。');
    const coverId = cover && resources.add(cover, 'banner');
    const inputs: Record<string,string> = {};
    let word: ReturnType<typeof readWord>;
    try {
      word = await readInputs(request, profile.data, styles, resources, issues, inputs);
    } finally {
      resources.reportDuplicates();
    }
    const plan = splitDocument(word.blocks, duty, issues, profile.data.headingRules);
    if (issues.some(i => i.severity === 'error')) return failure();

    const mapping = assemble(plan, word, profile.data);
    Object.assign(mapping.nodes[duty]!, details, coverId ? { banner:coverId } : {});
    const files = [...resources.items.values()];
    const result = strategySchema.safeParse({
      schema_version:'1.0.0', tokens:styles.tokens, nodes:mapping.nodes,
      assets:Object.fromEntries(files.map(item => [item.id, { path:item.path }])),
    });
    if (!result.success) {
      for (const issue of result.error.issues) {
        const pointer = '/' + issue.path.join('/');
        const source = mapping.sources.find(t => t.pointer === pointer)?.source;
        issues.push({ code:'E_STRATEGY', severity:'error', source:[source ?? pointer],
          message:issue.code === 'custom' ? issue.message : '攻略字段不符合 JSON 规范，请核对此处的标题和正文。' });
      }
      return failure();
    }
    validateHtml(result.data, new Set(styles.rules.keys()));
    return candidate(result.data, files, styles, duty, mapping, {
      ...inputs, submission:digest(json(metadata.data)), profile:digest(json(profile.data)),
      ...(cover ? { banner:digest(cover) } : {}),
    }, issues, request.revision);
  } catch (error) {
    issues.push(diagnostic(error));
    return failure();
  }
}
