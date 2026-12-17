import { spawnSync } from 'node:child_process';
import { createReadStream, existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { convertWord, json, type ConversionResult } from './convert';
import { MAX_DOCX_BYTES } from './docx-package';
import { ConversionError, diagnostic, digest, profileSchema, type Issue } from './model';
import { submissionSchema } from '../content/strategy-schema';
import { orderVolumes } from './submission';

const configSchema = profileSchema.extend({
  attachments:z.record(z.string().min(1), z.string().min(1)).default({}),
});

declare const __MMW_BUNDLED__: boolean | undefined;
declare const __MMW_WORD_CONFIGS__: string | undefined;

async function limited(path: string, limit: number): Promise<Buffer> {
  const info = await stat(path);
  if (!info.isFile() || info.size > limit) throw new ConversionError('E_SIZE', '文件过大或不是普通文件。');
  const result = Buffer.alloc(info.size);
  let offset = 0;
  for await (const chunk of createReadStream(path)) {
    offset += chunk.length;
    if (offset > info.size) throw new ConversionError('E_SIZE', '读取时文件大小发生变化。');
    result.set(chunk, offset - chunk.length);
  }
  if (offset !== info.size) throw new ConversionError('E_SIZE', '读取时文件大小发生变化。');
  return result;
}

async function readJson(path: string): Promise<unknown> {
  const bytes = await limited(path, 1024 * 1024);
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal:true }).decode(bytes));
  } catch {
    throw new ConversionError('E_JSON', '元信息与配置须为 UTF-8 JSON。');
  }
}

async function readConfig(duty: string): Promise<{ name:string; value:unknown }> {
  if (typeof __MMW_WORD_CONFIGS__ === 'string') {
    const configs = JSON.parse(__MMW_WORD_CONFIGS__) as Record<string, unknown>;
    const name = Object.hasOwn(configs, duty) ? duty : 'default';
    const selected = configs[name];
    if (!selected) throw new ConversionError('E_PROFILE', '缺少可用的转换配置。');
    return { name, value:selected };
  }
  const dedicated = join(__dirname, '../../config/word', duty + '.json');
  if (existsSync(dedicated)) return { name:duty, value:await readJson(dedicated) };
  return { name:'default', value:await readJson(join(__dirname, '../../config/word/default.json')) };
}

// 输出目录仅在转换通过后排他创建。任何失败都不能留下带完成标记的部分包。
export async function deliver(out: string, result: Extract<ConversionResult, {status:'candidate'}>) {
  const stage = await mkdtemp(join(dirname(out), '.word-stage-'));
  try {
    await mkdir(join(stage, 'assets'));
    const files = new Map<string, string | Uint8Array>([
      ['strategy.json', json(result.strategy)], ['guide.css', result.css],
    ]);
    for (const resource of result.resources) {
      if (resource.path !== 'assets/' + digest(resource.bytes) + '.' + resource.mime.slice(6)
          || !/^image\/(?:png|jpeg|gif|webp)$/.test(resource.mime) || files.has(resource.path)) {
        throw new ConversionError('E_DIGEST', '资源路径和原始字节不一致，已停止交付。');
      }
      files.set(resource.path, resource.bytes);
    }
    if (files.size !== Object.keys(result.manifest.files).length) {
      throw new ConversionError('E_DIGEST', '文件清单与输出数量不一致，已停止交付。');
    }
    for (const [name, data] of files) {
      await writeFile(join(stage, name), data, { flag:'wx' });
    }
    const check = async (dir: string, name: string) => {
      const bytes = await readFile(join(dir, name));
      if (digest(bytes) !== (result.manifest.files as Record<string,string>)[name]) {
        throw new ConversionError('E_DIGEST', '文件摘要不符，已停止交付。');
      }
      return bytes;
    };
    for (const name of files.keys()) await check(stage, name);
    try {
      await mkdir(out);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'EEXIST') {
        throw new ConversionError('E_OUTPUT_EXISTS', '输出目录已存在，请指定新目录。');
      }
      throw error;
    }
    await mkdir(join(out, 'assets'));
    for (const name of files.keys()) {
      await writeFile(join(out, name), await check(stage, name), { flag:'wx' });
      await check(out, name);
    }
    await writeFile(join(out, 'conversion.json'), json(result.manifest), { flag:'wx' });
  } finally {
    await rm(stage, { force:true, recursive:true });
  }
}

function args(argv: string[]) {
  try {
    const { values } = parseArgs({ args:argv, options:{
      input:{ type:'string', multiple:true }, volumes:{ type:'string' }, metadata:{ type:'string' },
      config:{ type:'string' }, out:{ type:'string' }, report:{ type:'string' }, cover:{ type:'string' },
    } });
    const { input = [], volumes, metadata, out } = values;
    if (!!volumes === !!input.length || !metadata || !out || input.some(p => !/\.docx$/i.test(p))) throw new Error();
    return {
      input, volumes, metadata, out:resolve(out), config:values.config,
      report:values.report && resolve(values.report), cover:values.cover && resolve(values.cover),
    };
  } catch {
    throw new ConversionError('E_ARGS', '用法：npm run convert:word -- (--input guide.docx 或 --volumes 目录) --metadata submission.json [--config config.json] --out result');
  }
}

async function readDocuments(paths: string[], directory?: string) {
  if (!directory && paths.length === 1) return { document:await limited(paths[0]!, MAX_DOCX_BYTES) };
  if (directory) {
    const entries = await readdir(directory, { withFileTypes:true });
    if (entries.some(e => !e.isFile())) throw new ConversionError('E_VOLUMES', '分卷目录只允许普通 Word 文件。');
    paths = entries.map(e => join(directory, e.name));
  }
  const names = orderVolumes(paths.map(p => basename(p)));
  const pathsByName = new Map(paths.map(p => [basename(p), p]));
  const volumes = new Map<string, Uint8Array>();
  let remaining = MAX_DOCX_BYTES;
  for (const name of names) {
    const bytes = await limited(pathsByName.get(name)!, remaining);
    remaining -= bytes.byteLength;
    volumes.set(name, bytes);
  }
  return { volumes };
}

function report(issues: Issue[]) {
  // 阻塞项优先，避免几十处连续的删除线提醒淹没真正的问题。
  const info = new Map<string, Issue[]>();
  for (const issue of issues) {
    if (issue.severity !== 'info') {
      console.error(issue.code, issue.source.join(' '), issue.message);
      continue;
    }
    const group = info.get(issue.code) ?? [];
    group.push(issue);
    info.set(issue.code, group);
  }
  for (const [code, group] of info) {
    if (code === 'I_REUSE') {
      console.error('发现 ' + group.length + ' 组重复图片。图号按 Word 正文出现顺序计算，包含表格，不含封面。');
      for (const issue of group) console.error(code, issue.assetId, issue.message);
      continue;
    }
    const first = group[0]!;
    console.error(code, first.source.join(' '), first.message, group.length > 1 ? '同类提醒共 ' + group.length + ' 处。' : '');
  }
}

type ConversionReport = { status:'candidate' | 'failed'; issues:Issue[]; config?:string };

async function writeReport(path: string | undefined, value: ConversionReport) {
  if (path) await writeFile(path, json(value), { flag:'wx' });
}

async function main() {
  let reportPath: string | undefined;
  let configName: string | undefined;
  try {
    const { input, volumes, metadata, out, config, report: resultReport, cover } = args(process.argv.slice(2));
    reportPath = resultReport;
    const submission = submissionSchema.safeParse(await readJson(metadata));
    if (!submission.success) throw new ConversionError('E_SUBMISSION', '投稿信息须包含 duty、name 及规范允许的可选字段。');
    let selectedConfig: unknown;
    if (config) {
      configName = basename(config);
      selectedConfig = await readJson(config);
    } else {
      const selected = await readConfig(submission.data.duty);
      configName = selected.name;
      selectedConfig = selected.value;
    }
    const parsed = configSchema.safeParse(selectedConfig);
    if (!parsed.success) throw new ConversionError('E_PROFILE', '请检查标题、样式、路由与附件配置。');
    const { attachments, ...profile } = parsed.data;
    const files = new Map<string, Uint8Array>();
    const banner = submission.data.banner;
    if (banner && config && Object.hasOwn(attachments, banner)) {
      files.set(banner, await limited(resolve(dirname(config), attachments[banner]!), 64 * 1024 * 1024));
    }
    if (cover) files.set('cover', await limited(cover, 64 * 1024 * 1024));
    const result = await convertWord({ ...await readDocuments(input, volumes), submission:submission.data,
      attachments:files, profile });
    report(result.issues);
    if (result.status === 'failed') {
      await writeReport(reportPath, { status:'failed', issues:result.issues, ...(configName ? { config:configName } : {}) });
      return 1;
    }
    await deliver(out, result);
    console.log('已生成本地候选包，尚需人工审核。');
    await writeReport(reportPath, { status:'candidate', issues:result.issues, ...(configName ? { config:configName } : {}) });
    return result.issues.some(i => i.severity === 'appearance') ? 2 : 0;
  } catch (error) {
    const issue = diagnostic(error instanceof ConversionError ? error :
      new ConversionError('E_IO', '文件读写失败，请检查输入文件和输出目录的上级路径。'));
    report([issue]);
    if (reportPath) {
      try {
        await writeReport(reportPath, { status:'failed', issues:[issue], ...(configName ? { config:configName } : {}) });
      } catch {}
    }
    return 1;
  }
}

if (require.main === module) {
  if (process.env.MMW_CONVERSION_WORKER === '1') {
    main().then(code => { process.exitCode = code; });
  } else {
    const bundled = typeof __MMW_BUNDLED__ !== 'undefined';
    const worker = spawnSync(process.execPath, ['--max-old-space-size=1024', ...(bundled ? [] : ['--import', 'tsx']), __filename,
      ...process.argv.slice(2)], { env:{ ...process.env, MMW_CONVERSION_WORKER:'1' },
      timeout:120000, stdio:'inherit', windowsHide:true });
    if (worker.status === null) console.error('E_WORKER 转换进程超时或异常结束。');
    process.exitCode = worker.status ?? 1;
  }
}
