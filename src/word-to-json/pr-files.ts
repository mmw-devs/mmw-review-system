import { createHash } from 'node:crypto';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { strategySchema } from '../content/strategy-schema';
import { parseStructuralId } from '../content/structural-id';
import { MAX_DOCX_BYTES } from './docx-package';
import { ConversionError } from './model';
import { orderVolumes, parseSubmission } from './submission';

const MiB = 1024 * 1024;
const sha = z.string().regex(/^[a-f0-9]{40}$/);
const branch = z.object({ sha, ref:z.string(), repo:z.object({ full_name:z.string() }) });
const pull = z.object({
  number:z.int().positive(), state:z.literal('open'), head:branch, base:branch,
  body:z.string().nullable(), title:z.string(), user:z.object({ id:z.int().positive() }),
});
const live = pull.extend({ changed_files:z.int().min(1).max(2999) });
const change = z.object({
  filename:z.string().min(1), previous_filename:z.string().min(1).optional(), status:z.string(),
});
const entry = z.object({ path:z.string(), sha, type:z.string(), mode:z.string(), size:z.int().optional() });
type Entry = z.infer<typeof entry>;

function stop(message: string): never {
  throw new ConversionError('E_PR_INPUT', message);
}

// 只读固定仓库的 Git 数据。直接按 blob SHA 取原始字节，不检出投稿分支，也不跟随下载重定向。
function api(repository: string, token: string, request: typeof fetch) {
  async function get(path: string, raw = false) {
    const res = await request('https://api.github.com/repos/' + repository + '/' + path, {
      method:'GET', redirect:'error', signal:AbortSignal.timeout(60000),
      headers:{
        Accept:raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
        Authorization:'Bearer ' + token, 'X-GitHub-Api-Version':'2022-11-28',
      },
    });
    if (res.status !== 200) stop('获取 GitHub 投稿数据失败，请检查只读权限并重试。');
    return res;
  }

  async function json(path: string): Promise<unknown> {
    return (await get(path)).json();
  }

  async function directory(commit: string, duty: string): Promise<Map<string, Entry>> {
    const revision = z.object({ sha, tree:z.object({ sha }) }).parse(await json('git/commits/' + commit));
    if (revision.sha !== commit) stop('提交版本不一致，请重新运行。');
    let tree = revision.tree.sha;
    for (const name of ['content', duty, '']) {
      const data = z.object({ sha, truncated:z.literal(false), tree:z.array(entry) })
        .parse(await json('git/trees/' + tree));
      const entries = new Map(data.tree.map(item => [item.path, item]));
      if (data.sha !== tree || entries.size !== data.tree.length) stop('无法确认目录清单，请重新运行。');
      if (!name) return entries;
      const sub = entries.get(name);
      if (!sub) return new Map();
      if (sub.type !== 'tree' || sub.mode !== '040000') stop('副本目录必须是普通 Git 目录。');
      tree = sub.sha;
    }
    return new Map();
  }

  async function blob(item: Entry) {
    const response = await get('git/blobs/' + item.sha, true);
    if (!response.body) stop('无法读取文件内容。');
    const bytes = Buffer.alloc(item.size!);
    let index = 0;
    for await (const chunk of response.body) {
      if (index + chunk.byteLength > bytes.length) stop('文件超过声明大小。');
      bytes.set(chunk, index);
      index += chunk.byteLength;
    }
    const hash = createHash('sha1').update('blob ' + bytes.length + '\0').update(bytes).digest('hex');
    if (index !== bytes.length || hash !== item.sha) stop('文件与提交中的内容不一致，请重新运行。');
    return bytes;
  }
  return { json, directory, blob };
}

function fileSize(item: Entry, max: number) {
  if (item.type !== 'blob' || item.mode !== '100644' || !item.size || item.size < 0 || item.size > max) {
    stop('文件过大、为空或不是普通文件，请检查投稿目录。');
  }
  return item.size;
}

async function previousSubmission(client: ReturnType<typeof api>, commit: string, duty: string) {
  const previous = (await client.directory(commit, duty)).get('strategy.json');
  if (!previous) return;
  fileSize(previous, 24 * MiB);
  const strategy = strategySchema.safeParse(JSON.parse(new TextDecoder('utf-8', { fatal:true })
    .decode(await client.blob(previous))));
  const root = strategy.success && strategy.data.nodes[duty];
  if (!root || !('name' in root)) stop('目标分支的现有攻略与副本目录不匹配或格式无效。');
  if (root.banner) stop('已有攻略包含封面，当前 Word 投稿流程无法继承封面，请保留原资源并联系维护者。');
  const { name, short, type, description, docLink, videoLink } = root;
  return { duty, name, short, type, description, docLink, videoLink };
}

export async function preparePullRequest(event: unknown, repository: string, token: string,
  temp: string, request: typeof fetch = fetch): Promise<string | undefined> {
  if (!token || !/^[\w.-]+\/[\w.-]+$/.test(repository)) stop('缺少仓库身份或只读凭据。');
  const pr = z.object({ pull_request:pull }).parse(event).pull_request;
  const local = (name: string) => name.toLowerCase() === repository.toLowerCase();
  if (!local(pr.head.repo.full_name) || !local(pr.base.repo.full_name) ||
      pr.base.ref !== 'lane/content' || !pr.head.ref.startsWith('content/')) {
    stop('仅处理同仓库提交到 lane/content 的内容 PR。');
  }
  const client = api(repository, token, request);
  const path = 'pulls/' + pr.number;
  async function current() {
    const latest = live.parse(await client.json(path));
    if (JSON.stringify(pull.parse(latest)) !== JSON.stringify(pr)) {
      stop('PR 版本或描述已更新，请等待新一轮转换。');
    }
    return latest.changed_files;
  }
  const count = await current();
  const files = new Set<string>();
  const paths: string[] = [];
  for (let page = 1; page <= Math.ceil(count / 100); page++) {
    const changes = z.array(change).max(100).parse(await client.json(path + '/files?per_page=100&page=' + page));
    for (const file of changes) {
      if (file.status === 'renamed' && !file.previous_filename) stop('重命名记录不完整。');
      files.add(file.filename);
      paths.push(file.filename);
      if (file.previous_filename) paths.push(file.previous_filename);
    }
  }
  if (files.size !== count || paths.some(p => !p.startsWith('content/'))) stop('内容 PR 的文件清单不完整或越界。');
  const word = paths.find(p => /\.docx$/i.test(p));
  if (!word) {
    await current();
    return;
  }
  const duty = word.split('/')[1];
  if (!duty || parseStructuralId(duty)?.kind !== 'duty' ||
      paths.some(p => !p.startsWith('content/' + duty + '/') || p.split('/').length !== 3 || !/\.docx$/i.test(p))) {
    stop('每个 Word 投稿 PR 仅可修改 content/同一副本短 ID/ 下的 Word 文件。');
  }
  const entries = await client.directory(pr.head.sha, duty);
  const documents = [...entries.keys()].filter(name => /\.docx$/i.test(name));
  // 单篇使用固定文件名，避免将缺少阶段卷的概述当成完整攻略。
  const names = documents.length === 1 && documents[0] === 'guide.docx' ? documents : orderVolumes(documents);
  let total = 0;
  for (const name of names) total += fileSize(entries.get(name)!, 100 * MiB);
  if (total > MAX_DOCX_BYTES) stop('合计文件大小超过转换上限。');
  const prior = await previousSubmission(client, pr.base.sha, duty);
  const submission = parseSubmission(duty, pr.body ?? '', prior);
  const dir = join(temp, 'word-input');
  await mkdir(dir);
  for (const name of names) {
    await writeFile(join(dir, name), await client.blob(entries.get(name)!), { flag:'wx' });
  }
  if (await current() !== count) stop('变更范围已更新，请等待新一轮转换。');
  await writeFile(join(temp, 'submission.json'), JSON.stringify(submission) + '\n', { flag:'wx' });
  return duty;
}

async function main() {
  const { GH_TOKEN, GITHUB_EVENT_PATH, GITHUB_REPOSITORY, RUNNER_TEMP, GITHUB_OUTPUT } = process.env;
  if (!GH_TOKEN || !GITHUB_EVENT_PATH || !GITHUB_REPOSITORY || !RUNNER_TEMP || !GITHUB_OUTPUT) stop('缺少 Actions 运行参数。');
  const duty = await preparePullRequest(JSON.parse(await readFile(GITHUB_EVENT_PATH, 'utf8')),
    GITHUB_REPOSITORY, GH_TOKEN, RUNNER_TEMP);
  await appendFile(GITHUB_OUTPUT, duty ? 'active=true\nduty=' + duty + '\n' : 'active=false\n');
}

if (require.main === module) main().catch(error => {
  console.error(error instanceof ConversionError ? error.message : '无法核对 PR 或读取投稿文件，请检查输入并重新运行。');
  process.exitCode = 1;
});
