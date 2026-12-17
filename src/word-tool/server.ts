import { randomBytes, randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { createServer } from 'node:http';
import { createReadStream, existsSync } from 'node:fs';
import type { FileHandle } from 'node:fs/promises';
import { mkdir, mkdtemp, open, readFile, readdir, rm, stat, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { submissionSchema } from '../content/strategy-schema';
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
  busy: boolean;
  conversions: number;
  exports: number;
  result?: ConversionSuccess;
  exported?: ExportedZip;
}

class ToolError extends Error {
  constructor(readonly status: number, message: string) {
    super(message);
  }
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
    throw new ToolError(400, '请检查投稿信息：副本短 ID 和副本名称必填，可选字段须符合格式要求。');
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
  try {
    await writeFile(metadataPath, JSON.stringify(submission.data) + '\n', { flag:'wx' });
    const input = names.length === 1
      ? ['--input', join(session.uploads, names[0]!)]
      : ['--volumes', session.uploads];
    const execution = await runConverter([
      ...converterCommand(options), ...input,
      '--metadata', metadataPath, '--out', outDir, '--report', reportPath,
    ]);
    let reportStatus: unknown;
    let issues: Issue[] = [];
    try {
      const report = JSON.parse(await readFile(reportPath, 'utf8')) as unknown;
      if (isRecord(report)) {
        reportStatus = report.status;
        issues = cleanIssues(report.issues);
      }
    } catch {}
    session.exported = undefined;
    if ((execution.code !== 0 && execution.code !== 2) || reportStatus === 'failed') {
      if (!issues.length) issues = [fallbackIssue('转换没有完成，请检查 Word 文件和投稿信息后重试。')];
      session.result = undefined;
      return { status:'failed' as const, issues };
    }
    try {
      const manifest = JSON.parse(await readFile(join(outDir, 'conversion.json'), 'utf8')) as unknown;
      const strategy = JSON.parse(await readFile(join(outDir, 'strategy.json'), 'utf8')) as unknown;
      const summary = summarize(issues, strategy, manifest);
      const needsConfirmation = issues.some(issue => issue.severity === 'appearance');
      session.result = { out: outDir, duty: submission.data.duty, issues, summary, needsConfirmation };
      return { status:'candidate' as const, issues, summary, needsConfirmation };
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
        sendJson(res, error.status, { error:error.message });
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
