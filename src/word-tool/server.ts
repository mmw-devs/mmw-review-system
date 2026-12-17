import { randomBytes, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { createServer } from 'node:http';
import { createReadStream, existsSync } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { mkdir, mkdtemp, open, readFile, readdir, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compareStructuralIds, parseStructuralId, type NodeKind } from '../content/structural-id';
import { htmlText, submissionSchema } from '../content/strategy-schema';
import { MAX_DOCX_BYTES } from '../word-to-json/docx-package';
import type { Issue } from '../word-to-json/model';
import { writeZip, type ZipFile } from './zip';

export interface WordToolOptions {
  baseDir?: string;
  port?: number;
  openBrowser?: boolean;
  cliPath?: string;
  publicDir?: string;
}

export interface WordTool {
  server: Server;
  token: string;
  url: string;
  baseDir: string;
  close(): Promise<void>;
}

interface Summary {
  nodes: number;
  assets: number;
  files: number;
  duplicates: number;
  strikes: number;
  headings: number;
}

interface ConversionSuccess {
  out: string;
  duty: string;
  issues: Issue[];
  summary: Summary;
  needsConfirmation: boolean;
  previewToken: string;
}

interface ExportedZip {
  path: string;
  filename: string;
  files: number;
  bytes: number;
}

interface Session {
  id: string;
  dir: string;
  uploads: string;
  files: Map<string, number>;
  cover?: { path: string; name: string; size: number };
  busy: boolean;
  conversions: number;
  exports: number;
  result?: ConversionSuccess;
  exported?: ExportedZip;
}

class ToolError extends Error {
  constructor(readonly status: number, message: string, readonly fields?: Record<string, string>) {
    super(message);
  }
}

const submissionFieldMessages: Record<string, string> = {
  duty: '副本短 ID 使用小写字母、数字和下划线。',
  name: '请填写副本名称。',
  short: '副本简称不能为空白。',
  type: '分类只能填写 raid、ultimate 或 trial。',
  description: '攻略简介须为文字。',
  docLink: '原文档链接须为无账号密码的 HTTP(S) 地址。',
  videoLink: '视频攻略链接须为无账号密码的 HTTP(S) 地址。',
  banner: '封面须使用合法的附件名。',
};

function submissionFieldErrors(error: { issues: readonly { path: readonly PropertyKey[] }[] }) {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    const field = String(issue.path[0] ?? '');
    if (field && submissionFieldMessages[field] && !fields[field]) fields[field] = submissionFieldMessages[field]!;
  }
  return fields;
}

const volumeName = /^(?:overview|p[1-9]\d*)\.docx$/iu;
const prefixedVolumeName = /^[\p{L}\p{N}][\p{L}\p{N}_-]*_(?:概述|p[1-9]\d*)\.docx$/iu;
const badName = /[\\/:*?"<>|\x00-\x1f\x7f]/u;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function fallbackIssue(message: string): Issue {
  return { code:'E_TOOL', severity:'error', message, source:[] };
}

function sourceLocation(source: string): string {
  if (source === 'banner') return '封面';
  const file = /^([^/]+\.docx)\/(.*)$/iu.exec(source);
  const filePart = file?.[1];
  const rest = file?.[2] ?? source;
  const body = /^word\/document\.xml\/body\/(.*)$/iu.exec(rest);
  if (!body) {
    const label = /^word\/header\d*\.xml$/iu.test(rest) ? '页眉'
      : /^word\/footer\d*\.xml$/iu.test(rest) ? '页脚'
      : /^word\/footnotes\.xml$/iu.test(rest) ? '脚注'
      : /^word\/endnotes\.xml$/iu.test(rest) ? '尾注' : rest;
    return (filePart ? filePart + '：' : '') + label;
  }
  const labels = Array.from(body[1]!.matchAll(/(tbl|tr|tc|p)\[(\d+)\]/gu), match => {
    switch (match[1]) {
      case 'tbl': return '第' + match[2] + '张表';
      case 'tr': return '第' + match[2] + '行';
      case 'tc': return '第' + match[2] + '格';
      default: return '第' + match[2] + '段';
    }
  });
  return (filePart ? filePart + '：' : '') + (labels.length ? labels.join('') : body[1]!);
}

function pageChain(page: string, nodes: Record<string, unknown>): string[] {
  const chain: string[] = [];
  let id = page;
  for (let guard = 0; id && guard < 16; guard++) {
    const parsed = parseStructuralId(id);
    if (!parsed) break;
    const node = nodes[id];
    let title = isRecord(node) && typeof node.title === 'string'
      ? htmlText(node.title).replace(/\s+/gu, ' ').trim() : '';
    if (!title && isRecord(node) && typeof node.name === 'string') title = node.name;
    if (!title) {
      title = parsed.kind === 'desc' ? '说明' : parsed.kind === 'content' ? '正文'
        : parsed.kind === 'group' ? '解法' : parsed.kind === 'solution' ? '方案'
        : parsed.kind === 'mechanic' ? '机制' : parsed.kind === 'phase' ? '阶段' : '';
    }
    if (title) chain.unshift(title);
    id = parsed.parentId ?? '';
  }
  return chain;
}

type DisplayIssue = Issue & { location: string };

function locateIssues(issues: Issue[], strategy?: unknown, manifest?: unknown): DisplayIssue[] {
  const nodes = isRecord(strategy) && isRecord(strategy.nodes) ? strategy.nodes : {};
  const sources = isRecord(manifest) && Array.isArray(manifest.sources)
    ? manifest.sources.filter((item): item is { source:string; page:string } =>
      isRecord(item) && typeof item.source === 'string' && typeof item.page === 'string')
    : [];
  return issues.map(issue => {
    if (!issue.source.length) return { ...issue, location:'' };
    const first = issue.source[0]!;
    const matched = sources
      .filter(item => first === item.source || first.startsWith(item.source + '/'))
      .sort((left, right) => right.source.length - left.source.length)[0];
    const chain = matched ? pageChain(matched.page, nodes) : [];
    const human = sourceLocation(first);
    const suffix = issue.source.length > 1 ? ' 等 ' + issue.source.length + ' 处' : '';
    const location = (chain.length ? chain.join(' / ') + ' · ' : '') + human + suffix;
    return { ...issue, location };
  });
}

function escapeAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function escapeHtml(value: string): string {
  return escapeAttribute(value).replace(/'/g, '&#39;');
}

function resolveAssets(html: string, assets: Record<string, unknown>, base: string): string {
  return html.replace(/<img\b[^>]*>/giu, tag => tag.replace(/\bdata-asset="([^"]+)"/iu, (whole, id: string) => {
    const entry = assets[id];
    const path = isRecord(entry) && typeof entry.path === 'string' ? entry.path : '';
    if (!/^assets\/[A-Za-z0-9_.-]+$/u.test(path)) return whole;
    return 'src="' + escapeAttribute(base + path) + '" data-asset="' + escapeAttribute(id) + '"';
  }));
}

function renderPreview(strategy: unknown, base: string): string {
  if (!isRecord(strategy)) throw new ToolError(500, '转换结果无法读取。');
  const nodes = isRecord(strategy.nodes) ? strategy.nodes : {};
  const assets = isRecord(strategy.assets) ? strategy.assets : {};
  const entries = Object.keys(nodes).flatMap(id => {
    const parsed = parseStructuralId(id);
    return parsed ? [{ id, parsed }] : [];
  });
  const dutyEntry = entries.find(entry => entry.parsed.kind === 'duty');
  if (!dutyEntry) throw new ToolError(500, '转换结果缺少副本信息。');
  const byId = new Map(entries.map(entry => [entry.id, entry]));
  const children = new Map<string, typeof entries>();
  for (const entry of entries) {
    if (!entry.parsed.parentId) continue;
    const list = children.get(entry.parsed.parentId) ?? [];
    list.push(entry);
    children.set(entry.parsed.parentId, list);
  }
  const rank = (kind: NodeKind, parent: NodeKind): number => {
    if (parent === 'phase') return kind === 'mechanic' ? 1 : kind === 'group' ? 2 : 0;
    if (parent === 'mechanic') return kind === 'group' ? 1 : 0;
    return 0;
  };
  const sortedChildren = (id: string, kind: NodeKind) => (children.get(id) ?? [])
    .slice()
    .sort((left, right) => rank(left.parsed.kind, kind) - rank(right.parsed.kind, kind)
      || compareStructuralIds(left.id, right.id));
  const renderNode = (id: string): string => {
    const entry = byId.get(id);
    const node = nodes[id];
    if (!entry || !isRecord(node)) return '';
    const kind = entry.parsed.kind;
    const title = typeof node.title === 'string' ? resolveAssets(node.title, assets, base) : '';
    const body: string[] = [];
    if (kind === 'duty') {
      if (title) body.push('<h1>' + title + '</h1>');
      if (typeof node.banner === 'string') {
        const asset = assets[node.banner];
        const path = isRecord(asset) && typeof asset.path === 'string' ? asset.path : '';
        if (/^assets\/[A-Za-z0-9_.-]+$/u.test(path)) {
          body.push('<figure class="preview-banner"><img src="' + escapeAttribute(base + path) + '" alt="封面"></figure>');
        }
      }
      if (typeof node.introduction === 'string') body.push(resolveAssets(node.introduction, assets, base));
      if (typeof node.preparation === 'string') body.push(resolveAssets(node.preparation, assets, base));
    } else {
      const tag = kind === 'phase' ? 'h2' : kind === 'mechanic' ? 'h3'
        : kind === 'solution' ? 'h5' : 'h4';
      if (title) body.push('<' + tag + '>' + title + '</' + tag + '>');
      if (typeof node.content === 'string') body.push(resolveAssets(node.content, assets, base));
    }
    for (const child of sortedChildren(id, kind)) body.push(renderNode(child.id));
    const open = kind === 'duty'
      ? '<div class="preview-duty">'
      : '<section class="preview-' + kind + '" id="' + escapeAttribute(id) + '">';
    const close = kind === 'duty' ? '</div>' : '</section>';
    return [open, ...body, close].join('\n');
  };
  const body = renderNode(dutyEntry.id);
  const dutyNode = nodes[dutyEntry.id];
  const documentTitle = isRecord(dutyNode) && typeof dutyNode.title === 'string'
    ? htmlText(dutyNode.title) : '';
  const duty = dutyEntry.parsed.duty;
  return [
    '<!doctype html>',
    '<html lang="zh-CN">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<title>' + escapeHtml(documentTitle || '攻略预览') + '</title>',
    '<link rel="stylesheet" href="' + base + 'guide.css">',
    '<style>',
    'body{margin:0;background:#f5f7fa;color:#1f2933;font-family:"Microsoft YaHei","PingFang SC",system-ui,sans-serif;}',
    '.preview-shell{max-width:1040px;margin:0 auto;padding:18px 16px 60px;background:#fff;}',
    '.preview-notice{margin:0 0 16px;padding:10px 12px;border-radius:6px;background:#fffaeb;color:#8a4b08;font-size:13px;}',
    '.preview-banner img{max-width:100%;height:auto;}',
    '.preview-phase{margin-top:32px;padding-top:8px;border-top:2px solid #e4ebf2;}',
    '.preview-mechanic{margin-top:22px;}',
    '.preview-desc,.preview-content,.preview-group,.preview-solution{margin-top:12px;}',
    'img{max-width:100%;height:auto;} table{border-collapse:collapse;}',
    '</style>',
    '</head>',
    '<body>',
    '<main class="preview-shell">',
    '<p class="preview-notice">转换结果预览，仅供核对，不代表审核通过。</p>',
    '<div data-guide="' + escapeAttribute(duty) + '">',
    body,
    '</div>',
    '</main>',
    '</body>',
    '</html>',
  ].join('\n');
}

function cleanIssues(value: unknown): Issue[] {
  if (!Array.isArray(value)) return [];
  const issues: Issue[] = [];
  for (const item of value) {
    if (!isRecord(item) || typeof item.code !== 'string' || typeof item.message !== 'string') continue;
    const severity = item.severity;
    if (severity !== 'error' && severity !== 'info' && severity !== 'appearance') continue;
    const source = Array.isArray(item.source)
      ? item.source.filter((entry): entry is string => typeof entry === 'string') : [];
    const issue: Issue = { code:item.code, severity, message:item.message, source };
    if (typeof item.assetId === 'string') issue.assetId = item.assetId;
    if (typeof item.original === 'string' && item.original) issue.original = item.original;
    if (Array.isArray(item.imageNumbers)) {
      const numbers = item.imageNumbers.filter((entry): entry is number =>
        typeof entry === 'number' && Number.isSafeInteger(entry));
      if (numbers.length) issue.imageNumbers = numbers;
    }
    issues.push(issue);
  }
  return issues;
}

function sendJson(res: ServerResponse, status: number, body: unknown) {
  const data = Buffer.from(JSON.stringify(body));
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': data.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(data);
}

async function readBody(req: IncomingMessage, limit: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += data.length;
    if (total > limit) throw new ToolError(413, '上传内容超过大小上限。');
    chunks.push(data);
  }
  return Buffer.concat(chunks);
}

async function readJson(req: IncomingMessage, limit = 256 * 1024): Promise<unknown> {
  const body = await readBody(req, limit);
  if (!body.length) return {};
  try {
    return JSON.parse(new TextDecoder('utf-8', { fatal:true }).decode(body));
  } catch {
    throw new ToolError(400, '请求内容不是有效的 JSON。');
  }
}

async function receiveFile(req: IncomingMessage, path: string, limit: number): Promise<number> {
  const declared = Number(req.headers['content-length'] ?? '');
  if (Number.isFinite(declared) && declared > limit) throw new ToolError(413, '文件超过大小上限。');
  let handle: FileHandle;
  try {
    handle = await open(path, 'wx');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new ToolError(409, '同名文件已存在。');
    throw error;
  }
  let total = 0;
  try {
    for await (const chunk of req) {
      const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += data.length;
      if (total > limit) throw new ToolError(413, '文件超过大小上限。');
      let offset = 0;
      while (offset < data.length) {
        const { bytesWritten } = await handle.write(data, offset, data.length - offset);
        if (!bytesWritten) throw new Error('写入失败。');
        offset += bytesWritten;
      }
    }
    await handle.close();
    return total;
  } catch (error) {
    try { await handle.close(); } catch {}
    try { await unlink(path); } catch {}
    throw error;
  }
}

function converterCommand(options: WordToolOptions) {
  const configured = options.cliPath ?? process.env.MMW_WORD_CLI;
  if (configured) return [configured];
  const bundled = join(__dirname, 'word-to-json.cjs');
  if (existsSync(bundled)) return [bundled];
  return ['--import', 'tsx', join(__dirname, '../word-to-json/cli.ts')];
}

function runConverter(args: string[]): Promise<{ code:number; stderr:string }> {
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    delete env.MMW_CONVERSION_WORKER;
    const child = spawn(process.execPath, args, { env, stdio:['ignore','ignore','pipe'], windowsHide:true });
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 8192) stderr += chunk.toString('utf8').slice(0, 8192 - stderr.length);
    });
    const timer = setTimeout(() => {
      child.kill();
      reject(new ToolError(504, '转换耗时过长，已停止。请检查文档或联系维护人员。'));
    }, 180_000);
    child.once('error', error => {
      clearTimeout(timer);
      reject(error);
    });
    child.once('close', code => {
      clearTimeout(timer);
      resolve({ code: code ?? 1, stderr });
    });
  });
}

function summarize(issues: Issue[], strategy: unknown, manifest: unknown): Summary {
  const nodes = isRecord(strategy) && isRecord(strategy.nodes) ? Object.keys(strategy.nodes).length : 0;
  const assets = isRecord(manifest) && Array.isArray(manifest.resources) ? manifest.resources.length : 0;
  const files = isRecord(manifest) && isRecord(manifest.files) ? Object.keys(manifest.files).length : 0;
  const count = (code: string) => issues.filter(issue => issue.code === code).length;
  return {
    nodes, assets, files,
    duplicates: count('I_REUSE'),
    strikes: count('I_STRIKE'),
    headings: count('I_HEADING_LEVEL'),
  };
}

async function convertSession(session: Session, body: unknown, options: WordToolOptions) {
  if (session.busy) throw new ToolError(409, '正在转换，请稍候。');
  if (!session.files.size) throw new ToolError(400, '请先选择 Word 文件。');
  const submission = submissionSchema.safeParse(body);
  if (!submission.success) {
    const fields = submissionFieldErrors(submission.error);
    throw new ToolError(400, Object.values(fields)[0] ?? '请检查投稿信息。', fields);
  }
  const names = [...session.files.keys()];
  if (names.length === 1 && (volumeName.test(names[0]!) || prefixedVolumeName.test(names[0]!))) {
    throw new ToolError(400, '看起来是分卷文件，请同时选择概述和全部阶段分卷。');
  }
  session.busy = true;
  const serial = session.conversions++;
  const outDir = join(session.dir, 'out-' + serial);
  const metadataPath = join(session.dir, 'metadata-' + serial + '.json');
  const reportPath = join(session.dir, 'report-' + serial + '.json');
  const metadata = session.cover ? { ...submission.data, banner:'cover' } : submission.data;
  try {
    await writeFile(metadataPath, JSON.stringify(metadata) + '\n', { flag:'wx' });
    const input = names.length === 1
      ? ['--input', join(session.uploads, names[0]!)]
      : ['--volumes', session.uploads];
    const execution = await runConverter([
      ...converterCommand(options), ...input,
      ...(session.cover ? ['--cover', session.cover.path] : []),
      '--metadata', metadataPath, '--out', outDir, '--report', reportPath,
    ]);
    let reportStatus: unknown;
    let configName: string | undefined;
    let issues: Issue[] = [];
    try {
      const report = JSON.parse(await readFile(reportPath, 'utf8')) as unknown;
      if (isRecord(report)) {
        reportStatus = report.status;
        issues = cleanIssues(report.issues);
        if (typeof report.config === 'string') configName = report.config;
      }
    } catch {}
    session.exported = undefined;
    if ((execution.code !== 0 && execution.code !== 2) || reportStatus === 'failed') {
      if (!issues.length) issues = [fallbackIssue('转换没有完成，请检查 Word 文件和投稿信息后重试。')];
      session.result = undefined;
      return {
        status:'failed' as const, issues:locateIssues(issues),
        ...(configName ? { config:configName } : {}),
      };
    }
    try {
      const manifest = JSON.parse(await readFile(join(outDir, 'conversion.json'), 'utf8')) as unknown;
      const strategy = JSON.parse(await readFile(join(outDir, 'strategy.json'), 'utf8')) as unknown;
      const summary = summarize(issues, strategy, manifest);
      const needsConfirmation = issues.some(issue => issue.severity === 'appearance');
      const previewToken = randomBytes(16).toString('hex');
      session.result = { out: outDir, duty: metadata.duty, issues, summary, needsConfirmation, previewToken };
      return {
        status:'candidate' as const, issues:locateIssues(issues, strategy, manifest), summary, needsConfirmation,
        preview: '/preview/' + session.id + '/' + previewToken + '/',
        ...(configName ? { config:configName } : {}),
      };
    } catch {
      session.result = undefined;
      return { status:'failed' as const, issues:[fallbackIssue('转换结果无法读取，请重新转换。')] };
    }
  } finally {
    session.busy = false;
  }
}

async function exportSession(session: Session, body: unknown, options: WordToolOptions) {
  void options;
  if (!session.result) throw new ToolError(409, '还没有可导出的转换结果。');
  const request = isRecord(body) ? body : {};
  if (session.result.needsConfirmation && request.confirmed !== true) {
    throw new ToolError(409, '存在需要确认的外观差异，请先逐项核对并确认。');
  }
  const outDir = session.result.out;
  const duty = session.result.duty;
  const assetsDir = join(outDir, 'assets');
  const assetEntries = await readdir(assetsDir, { withFileTypes:true });
  const assetNames = assetEntries.filter(entry => entry.isFile()).map(entry => entry.name).sort();
  if (assetNames.length !== assetEntries.length) {
    throw new ToolError(500, '转换结果目录包含无法识别的子目录。');
  }
  const root = 'content/' + duty + '/';
  const files: ZipFile[] = [
    { name: root + 'strategy.json', path: join(outDir, 'strategy.json') },
    { name: root + 'guide.css', path: join(outDir, 'guide.css') },
    ...assetNames.map(name => ({ name: root + 'assets/' + name, path: join(assetsDir, name) })),
  ];
  const zipPath = join(session.dir, 'export-' + session.exports++ + '.zip');
  const written = await writeZip(zipPath, files);
  session.exported = { path: zipPath, filename: duty + '-content.zip', files: written.files, bytes: written.bytes };
  return {
    download: '/api/sessions/' + session.id + '/download',
    filename: session.exported.filename,
    files: session.exported.files,
    bytes: session.exported.bytes,
  };
}

async function serveStatic(res: ServerResponse, publicDir: string, name: string, type: string) {
  const data = await readFile(join(publicDir, name));
  const headers: Record<string, string | number> = {
    'Content-Type': type,
    'Content-Length': data.length,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
  };
  if (name === 'index.html') {
    headers['Content-Security-Policy'] = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'";
  }
  res.writeHead(200, headers);
  res.end(data);
}

async function serveFile(res: ServerResponse, path: string, type: string) {
  let info;
  try {
    info = await stat(path);
  } catch {
    throw new ToolError(404, '文件不存在。');
  }
  if (!info.isFile()) throw new ToolError(404, '文件不存在。');
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': info.size,
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  createReadStream(path).pipe(res);
}

function openBrowser(url: string) {
  const command = process.platform === 'win32' ? 'cmd' : process.platform === 'darwin' ? 'open' : 'xdg-open';
  const args = process.platform === 'win32' ? ['/c', 'start', '', url] : [url];
  try {
    spawn(command, args, { detached:true, stdio:'ignore', windowsHide:true }).unref();
  } catch {}
}

export async function startWordTool(options: WordToolOptions = {}): Promise<WordTool> {
  const ownsBaseDir = !options.baseDir;
  const baseDir = options.baseDir ?? await mkdtemp(join(tmpdir(), 'mmw-word-tool-'));
  await mkdir(baseDir, { recursive:true });
  const publicDir = options.publicDir ?? join(__dirname, 'public');
  const token = randomBytes(24).toString('hex');
  const sessions = new Map<string, Session>();

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://127.0.0.1');
    const path = url.pathname;
    if (req.method === 'GET' && (path === '/' || path === '/index.html')) {
      return serveStatic(res, publicDir, 'index.html', 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && path === '/app.js') return serveStatic(res, publicDir, 'app.js', 'text/javascript; charset=utf-8');
    if (req.method === 'GET' && path === '/style.css') return serveStatic(res, publicDir, 'style.css', 'text/css; charset=utf-8');
    if (req.method === 'GET' && path === '/favicon.ico') {
      res.writeHead(204);
      return res.end();
    }
    if (req.method === 'GET' && path.startsWith('/preview/')) {
      const previewParts = path.split('/').filter(Boolean);
      const session = sessions.get(previewParts[1] ?? '');
      if (!session?.result || previewParts[2] !== session.result.previewToken) {
        throw new ToolError(404, '预览不存在或已失效。');
      }
      const rest = previewParts.slice(3);
      if (!rest.length) {
        const strategy = JSON.parse(await readFile(join(session.result.out, 'strategy.json'), 'utf8')) as unknown;
        const html = renderPreview(strategy, '/preview/' + session.id + '/' + session.result.previewToken + '/');
        const data = Buffer.from(html);
        res.writeHead(200, {
          'Content-Type': 'text/html; charset=utf-8',
          'Content-Length': data.length,
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          'Content-Security-Policy': "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'none'",
        });
        return res.end(data);
      }
      if (rest.length === 1 && rest[0] === 'guide.css') {
        return serveFile(res, join(session.result.out, 'guide.css'), 'text/css; charset=utf-8');
      }
      if (rest.length === 2 && rest[0] === 'assets' && /^[A-Za-z0-9_.-]+$/u.test(rest[1] ?? '')) {
        const name = rest[1]!;
        const type = /\.png$/iu.test(name) ? 'image/png'
          : /\.jpe?g$/iu.test(name) ? 'image/jpeg'
          : /\.gif$/iu.test(name) ? 'image/gif'
          : /\.webp$/iu.test(name) ? 'image/webp' : 'application/octet-stream';
        return serveFile(res, join(session.result.out, 'assets', name), type);
      }
      throw new ToolError(404, '预览文件不存在。');
    }
    if (!path.startsWith('/api/')) throw new ToolError(404, '页面不存在。');
    if (req.headers['x-mmw-token'] !== token) throw new ToolError(401, '工具会话已失效，请重新打开工具页面。');
    const parts = path.split('/').filter(Boolean);
    if (parts[0] !== 'api' || parts[1] !== 'sessions') throw new ToolError(404, '接口不存在。');
    if (parts.length === 2 && req.method === 'POST') {
      const id = randomUUID();
      const dir = join(baseDir, id);
      const uploads = join(dir, 'uploads');
      await mkdir(uploads, { recursive:true });
      sessions.set(id, { id, dir, uploads, files:new Map(), busy:false, conversions:0, exports:0 });
      return sendJson(res, 201, { id });
    }
    const session = sessions.get(parts[2] ?? '');
    if (!session) throw new ToolError(404, '会话不存在或已结束，请刷新页面重试。');
    if (parts.length === 4 && parts[3] === 'files' && req.method === 'PUT') {
      if (session.busy) throw new ToolError(409, '正在转换，请稍候再修改文件。');
      const name = url.searchParams.get('name') ?? '';
      if (!/\.docx$/iu.test(name) || name.length > 200 || name === '.' || name === '..'
        || badName.test(name)) {
        throw new ToolError(400, '只支持上传 .docx 文件，文件名不能包含路径或特殊字符。');
      }
      if (session.files.has(name)) throw new ToolError(409, '同名文件已存在，请删除后重新选择。');
      const current = [...session.files.values()].reduce((sum, size) => sum + size, 0);
      const remaining = MAX_DOCX_BYTES - current;
      if (remaining <= 0) throw new ToolError(413, '全部 Word 文档合计超过 512 MiB。');
      const size = await receiveFile(req, join(session.uploads, name), remaining);
      session.files.set(name, size);
      return sendJson(res, 200, { name, size, total:current + size });
    }
    if (parts.length === 4 && parts[3] === 'cover' && req.method === 'PUT') {
      if (session.busy) throw new ToolError(409, '正在转换，请稍候再修改封面。');
      const name = url.searchParams.get('name') ?? '';
      if (!/\.(?:png|jpe?g|gif|webp)$/iu.test(name) || name.length > 200 || badName.test(name)) {
        throw new ToolError(400, '封面图片只支持 PNG、JPEG、GIF 或 WebP。');
      }
      const path = join(session.dir, 'cover-' + randomUUID());
      const size = await receiveFile(req, path, 64 * 1024 * 1024);
      if (session.cover) await rm(session.cover.path, { force:true }).catch(() => {});
      session.cover = { path, name, size };
      return sendJson(res, 200, { name, size });
    }
    if (parts.length === 4 && parts[3] === 'convert' && req.method === 'POST') {
      const result = await convertSession(session, await readJson(req), options);
      return sendJson(res, 200, result);
    }
    if (parts.length === 4 && parts[3] === 'export' && req.method === 'POST') {
      const result = await exportSession(session, await readJson(req), options);
      return sendJson(res, 200, result);
    }
    if (parts.length === 4 && parts[3] === 'download' && req.method === 'GET') {
      if (!session.exported) throw new ToolError(404, '还没有可下载的内容压缩包。');
      const info = await stat(session.exported.path);
      res.writeHead(200, {
        'Content-Type': 'application/zip',
        'Content-Length': info.size,
        'Content-Disposition': 'attachment; filename="' + session.exported.filename + '"',
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      createReadStream(session.exported.path).pipe(res);
      return;
    }
    throw new ToolError(405, '不支持的请求方法。');
  }

  const server = createServer((req, res) => {
    handle(req, res).catch(error => {
      if (res.headersSent) {
        res.destroy();
        return;
      }
      if (error instanceof ToolError) {
        sendJson(res, error.status, { error:error.message, ...(error.fields ? { fields:error.fields } : {}) });
        return;
      }
      console.error(error);
      sendJson(res, 500, { error:'本地转换工具内部错误，请刷新页面重试。' });
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? 0, '127.0.0.1', () => resolve());
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('无法获取本地服务端口。');
  const url = 'http://127.0.0.1:' + address.port + '/?token=' + token;
  if (options.openBrowser !== false) openBrowser(url);
  return {
    server, token, url, baseDir,
    async close() {
      const closed = new Promise<void>((resolve, reject) => {
        server.close(error => error ? reject(error) : resolve());
      });
      server.closeAllConnections();
      await closed;
      for (const session of sessions.values()) await rm(session.dir, { recursive:true, force:true }).catch(() => {});
      if (ownsBaseDir) await rm(baseDir, { recursive:true, force:true }).catch(() => {});
    },
  };
}
