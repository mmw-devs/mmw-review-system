import { posix } from 'node:path';
import { validateStrategyJsonText, type StrategyIssue } from '../content/strategy-validation';
import type { Comment, Context, Core, GithubClient, PullRequest, PullRequestFile } from './types';

const CONTENT_BASE = 'lane/content';
const CONTENT_ROOT = 'content';
const CHECK_CONTEXT = 'content-json-validation';
const COMMENT_MARKER = '<!-- content-json-validation -->';
const HEAD_SHA_PATTERN = /^[0-9a-f]{40}$/iu;
const MAX_COMMENT_ISSUES = 200;
const MAX_COMMENT_CHARS = 60_000;
const MAX_SUMMARY_ISSUES = 1000;
const MAX_SUMMARY_CHARS = 900_000;

interface ValidationIssue extends StrategyIssue {
  /** 仓库内的相对路径，例如 `content/demo/strategy.json`。 */
  file: string;
}

interface GuideReport {
  dir: string;
  fileIssues: Map<string, ValidationIssue[]>;
}

interface TreeBlob {
  sha: string;
}

export interface ContentValidationResult {
  skipped: boolean;
  state: 'success' | 'failure' | 'error';
  description: string;
  headSha?: string;
  issueCount?: number;
}

class ValidationInfraError extends Error {}

const validId = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;

function clip(text: string, limit = 140): string {
  return text.length <= limit ? text : `${text.slice(0, limit - 1)}…`;
}

function sameRepository(left: unknown, right: string): boolean {
  return typeof left === 'string' && left.toLowerCase() === right.toLowerCase();
}

function pointerSegment(value: string): string {
  return value.replace(/~/gu, '~0').replace(/\//gu, '~1');
}

function issueLine(issue: ValidationIssue): string {
  if (issue.line !== undefined && issue.column !== undefined && !issue.path) return `- ${issue.message}`;
  const location = issue.path ? `\`${issue.path}\`` : '整个文件';
  if (issue.code === 'E_INLINE_SYNTAX') {
    // 标记来自投稿正文，避免它在报告里被解释成 Markdown 或提及其他账号。
    const message = clip(issue.message.replace(/[\r\n]+/gu, ' '), 600);
    const fence = '`'.repeat(1 + Math.max(0, ...Array.from(message.matchAll(/`+/gu), m => m[0].length)));
    return `- ${location}：${fence} ${message} ${fence}`;
  }
  return `- ${location}：${issue.message}`;
}

function buildReport(
  guides: GuideReport[],
  total: number,
  maxIssues: number,
  maxChars: number,
): string {
  const header = [
    '## content-json-validation 检查未通过',
    '',
    `共发现 ${total} 处不符合攻略 JSON 规范的地方。请按文件声明的版本核对格式、字段、行内标记、样式类和资源引用。`,
    '',
  ].join('\n');
  const parts: string[] = [header];
  let length = header.length;
  let listed = 0;

  outer: for (const guide of guides) {
    let guideAdded = false;
    for (const [file, issues] of guide.fileIssues) {
      let fileAdded = false;
      for (const issue of issues) {
        if (listed >= maxIssues) break outer;
        const guideHeader = `### \`${guide.dir}\`\n\n`;
        const fileHeader = `#### \`${file}\`\n\n`;
        const line = issueLine(issue) + '\n';
        const addition = (guideAdded ? '' : guideHeader) + (fileAdded ? '' : fileHeader) + line;
        if (length + addition.length > maxChars - 700) break outer;
        if (!guideAdded) {
          parts.push(guideHeader);
          length += guideHeader.length;
          guideAdded = true;
        }
        if (!fileAdded) {
          parts.push(fileHeader);
          length += fileHeader.length;
          fileAdded = true;
        }
        parts.push(line);
        length += line.length;
        listed++;
      }
    }
  }
  if (listed < total) {
    parts.push(`\n> 此处只列出前 ${listed} 处，共 ${total} 处。其余问题请查看本次 Actions 运行摘要。\n`);
  }
  parts.push(
    '\n> 只修正 JSON 排版、字段格式、样式类名和资源引用，移除误提交的 CSS 文件。不要修改、移动、增删任何攻略文字内容（标题、正文、图注、提示、链接文字等）。若修复必须改动文字，请不要自行改写，先向作者确认。\n',
  );
  return parts.join('');
}

async function readBlobText(
  github: GithubClient,
  owner: string,
  repo: string,
  path: string,
  blob: TreeBlob,
): Promise<string> {
  const { data } = await github.rest.git.getBlob({ owner, repo, file_sha: blob.sha });
  if (data.encoding !== 'base64' || typeof data.content !== 'string') {
    throw new ValidationInfraError(`无法读取 ${path} 的内容。`);
  }
  return Buffer.from(data.content, 'base64').toString('utf8');
}

/**
 * 校验内容 PR 涉及的攻略 JSON 与配套文件，发布包含每个不合规位置和原因的评论，
 * 并返回应写到 PR 当前提交 SHA 上的检查状态。只读取 PR 数据，不执行待审分支中的代码。
 */
export async function validateContentPr({
  github,
  context,
  core,
}: {
  github: GithubClient;
  context: Context;
  core: Core;
}): Promise<ContentValidationResult> {
  const { owner, repo } = context.repo;
  const eventPr = context.payload.pull_request;
  const number = eventPr?.number ?? context.payload.issue?.number;
  let headSha = typeof eventPr?.head?.sha === 'string' ? eventPr.head.sha : undefined;

  try {
    if (!validId(number) || !eventPr) throw new ValidationInfraError('事件缺少可靠的 PR 编号。');
    const { data: pr } = await github.rest.pulls.get({ owner, repo, pull_number: number });
    headSha = pr.head?.sha;
    if (pr.number !== number || pr.state !== 'open' || pr.base?.ref !== CONTENT_BASE) {
      return {
        skipped: true,
        state: 'success',
        description: '非打开的 lane/content PR，跳过 content-json-validation。',
        headSha,
      };
    }
    if (typeof headSha !== 'string' || !HEAD_SHA_PATTERN.test(headSha)) {
      throw new ValidationInfraError('无法读取 PR 的当前提交 SHA。');
    }
    if (eventPr.head?.sha && eventPr.head.sha !== headSha) {
      return {
        skipped: true,
        state: 'success',
        description: 'PR 已有新提交，本次检查已过期，以新提交的检查为准。',
        headSha,
      };
    }
    if (!sameRepository(pr.head?.repo?.full_name, `${owner}/${repo}`)) {
      return {
        skipped: true,
        state: 'success',
        description: '非本仓库分支的内容 PR，跳过 JSON 校验，交给其他检查处理。',
        headSha,
      };
    }
    if (!Number.isSafeInteger(pr.changed_files) || pr.changed_files < 0) {
      throw new ValidationInfraError('无法确认 PR 的完整文件数量。');
    }

    const files = await github.paginate<PullRequestFile>(github.rest.pulls.listFiles, {
      owner, repo, pull_number: number, per_page: 100,
    });
    if (!Array.isArray(files) || files.length !== pr.changed_files
      || files.some(file => !file || typeof file.filename !== 'string' || !file.filename
        || (file.status === 'renamed' && !file.previous_filename)
        || (file.previous_filename !== undefined && typeof file.previous_filename !== 'string'))) {
      throw new ValidationInfraError('无法取得完整的 PR 文件清单。');
    }

    const { data: treeData } = await github.rest.git.getTree({
      owner, repo, tree_sha: headSha, recursive: '1',
    });
    if (treeData.truncated) {
      throw new ValidationInfraError('仓库文件树超出 GitHub API 上限，无法核对完整资源文件。');
    }
    const blobs = new Map<string, TreeBlob>();
    for (const entry of treeData.tree ?? []) {
      if (entry.path && entry.type === 'blob' && entry.sha) blobs.set(entry.path, { sha: entry.sha });
    }

    const findGuide = (filePath: string): string | undefined => {
      if (!filePath.startsWith(`${CONTENT_ROOT}/`)) return undefined;
      let dir = posix.dirname(filePath);
      while (dir === CONTENT_ROOT || dir.startsWith(`${CONTENT_ROOT}/`)) {
        if (blobs.has(`${dir}/strategy.json`)) return dir;
        if (dir === CONTENT_ROOT) break;
        dir = posix.dirname(dir);
      }
      return undefined;
    };
    // 改名时两端都可能影响攻略。只按当前提交的文件树判定 CSS 是否仍在包内。
    const changedPaths = new Set(files.flatMap(file =>
      file.previous_filename ? [file.filename, file.previous_filename] : [file.filename]));
    const cssByDir = new Map<string, string[]>();
    for (const path of changedPaths) {
      const dir = findGuide(path);
      if (dir) cssByDir.set(dir, []);
    }
    for (const path of blobs.keys()) {
      if (!path.startsWith(`${CONTENT_ROOT}/`) || !/\.css$/iu.test(path)) continue;
      const dir = findGuide(path);
      if (dir) {
        cssByDir.get(dir)?.push(path);
      } else if (changedPaths.has(path)) {
        // 单独提交 CSS 或将其移出攻略目录也不能绕过检查。
        const parent = posix.dirname(path);
        const paths = cssByDir.get(parent) ?? [];
        paths.push(path);
        cssByDir.set(parent, paths);
      }
    }
    const guideDirs = [...cssByDir.keys()].sort();

    const stillCurrent = async (): Promise<boolean> => {
      const { data: latest } = await github.rest.pulls.get({ owner, repo, pull_number: number });
      return latest.number === number && latest.state === 'open'
        && latest.head?.sha === headSha && latest.base?.ref === CONTENT_BASE;
    };

    const findComment = async (): Promise<Comment | undefined> => {
      const comments = await github.paginate<Comment>(github.rest.issues.listComments, {
        owner, repo, issue_number: number, per_page: 100,
      });
      return comments.find(comment => comment?.user?.type === 'Bot'
        && comment.user.login === 'github-actions[bot]'
        && typeof comment.body === 'string'
        && comment.body.startsWith(`${COMMENT_MARKER}\n`));
    };

    const clearComment = async (): Promise<void> => {
      try {
        const existing = await findComment();
        if (existing) await github.rest.issues.deleteComment({ owner, repo, comment_id: existing.id });
      } catch {
        core.warning('旧的 content-json-validation 报告未能清理，不影响本次检查结果。');
      }
    };

    if (!guideDirs.length) {
      if (!await stillCurrent()) {
        return {
          skipped: true, state: 'success', headSha,
          description: 'PR 已更新或关闭，本次检查已过期，未写入校验结果。',
        };
      }
      await clearComment();
      core.info('content PR 未涉及包含 strategy.json 的攻略目录。');
      return {
        skipped: false, state: 'success', headSha, issueCount: 0,
        description: '未发现需要校验的攻略 JSON。',
      };
    }

    const guides: GuideReport[] = [];
    const allIssues: ValidationIssue[] = [];
    for (const dir of guideDirs) {
      const strategyPath = `${dir}/strategy.json`;
      const fileIssues = new Map<string, ValidationIssue[]>();
      const addIssue = (issue: ValidationIssue) => {
        allIssues.push(issue);
        const list = fileIssues.get(issue.file) ?? [];
        list.push(issue);
        fileIssues.set(issue.file, list);
      };

      for (const file of cssByDir.get(dir)!) {
        addIssue({
          file, code: 'E_CONTENT_CSS', path: '',
          message: '正文样式由攻略站维护，请从内容提交中移除此 CSS 文件。',
        });
      }
      const strategyBlob = blobs.get(strategyPath);
      if (!strategyBlob) {
        guides.push({ dir, fileIssues });
        continue;
      }
      const strategyText = await readBlobText(github, owner, repo, strategyPath, strategyBlob);
      const validation = validateStrategyJsonText(strategyText);
      for (const warning of validation.warnings ?? []) {
        core.warning(`${strategyPath} ${warning.path}：${warning.message}`);
      }
      for (const issue of validation.issues) addIssue({ ...issue, file: strategyPath });

      if (validation.strategy) {
        for (const [id, asset] of Object.entries(validation.strategy.assets)) {
          const assetPath = `${dir}/${asset.path}`;
          if (!blobs.has(assetPath)) {
            addIssue({
              file: assetPath,
              code: 'E_ASSET_FILE_MISSING',
              path: `/assets/${pointerSegment(id)}/path`,
              message: '资源表登记的这个资源文件在本次提交中不存在。',
            });
          }
        }
      }
      if (fileIssues.size) guides.push({ dir, fileIssues });
    }

    if (!allIssues.length) {
      if (!await stillCurrent()) {
        return {
          skipped: true, state: 'success', headSha,
          description: 'PR 已更新或关闭，本次检查已过期，未写入校验结果。',
        };
      }
      await clearComment();
      await core.summary.addHeading('content-json-validation 检查通过', 2)
        .addRaw(`已校验 ${guideDirs.length} 个攻略目录的 JSON、样式类与资源文件，未发现不符合规范的地方。`)
        .write();
      return {
        skipped: false, state: 'success', headSha, issueCount: 0,
        description: '攻略 JSON 规范校验通过。',
      };
    }

    const report = buildReport(guides, allIssues.length, MAX_SUMMARY_ISSUES, MAX_SUMMARY_CHARS);
    await core.summary.addHeading('content-json-validation 检查未通过', 2)
      .addRaw(report)
      .write();

    if (!await stillCurrent()) {
      return {
        skipped: true, state: 'success', headSha,
        description: 'PR 已更新或关闭，本次检查已过期，未写入校验结果。',
      };
    }
    const commentBody = `${COMMENT_MARKER}\n${buildReport(guides, allIssues.length, MAX_COMMENT_ISSUES, MAX_COMMENT_CHARS)}`;
    const existing = await findComment();
    if (existing) {
      await github.rest.issues.updateComment({ owner, repo, comment_id: existing.id, body: commentBody });
    } else {
      await github.rest.issues.createComment({ owner, repo, issue_number: number, body: commentBody });
    }
    const total = allIssues.length;
    return {
      skipped: false,
      state: 'failure',
      headSha,
      issueCount: total,
      description: clip(`发现 ${total} 处不符合攻略 JSON 规范的问题，详见 PR 评论。`),
    };
  } catch (error) {
    const message = error instanceof ValidationInfraError
      ? error.message
      : `读取 GitHub 数据失败（${error instanceof Error ? error.name : '未知错误'}）。`;
    core.warning(`content-json-validation 运行异常：${message}`);
    return {
      skipped: false,
      state: 'error',
      headSha,
      description: clip(`content-json-validation 运行异常：${message}`),
    };
  }
}

export { CHECK_CONTEXT };
