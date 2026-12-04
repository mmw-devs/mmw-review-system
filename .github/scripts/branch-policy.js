'use strict';

const CONTENT_BASE = 'lane/content';
const DEV_BASE = 'lane/dev';
const MAX_CHANGED_FILES = 3000;
const TEAM_SLUGS = ['dev-team', 'review-team'];
const TITLE_PATTERN = /^\[[^\]\n]{1,20}\]\s+\S/;
const REQUIRED_PR_SECTIONS = ['改了什么', '为什么', '验证', '风险与回滚'];
const CONTENT_PR_SECTION = '来源与授权';
const FORMAT_COMMENT_MARKER = '<!-- branch-policy-format -->';

const validId = (value) => Number.isSafeInteger(value) && value > 0;
const isContentPath = (value) => value === 'content' || value.startsWith('content/');
const sameRepository = (left, right) => typeof left === 'string'
  && typeof right === 'string' && left.toLowerCase() === right.toLowerCase();

function branchKind(head) {
  if (typeof head !== 'string') return null;
  if (head.startsWith('content/')) return 'content';
  return /^(feat|fix|chore|agent)\//.test(head) ? 'dev' : null;
}

function formatErrorsOf(pr, kind) {
  const errors = [];
  const title = typeof pr?.title === 'string' ? pr.title.trim() : '';
  if (!TITLE_PATTERN.test(title)) {
    errors.push('标题必须符合 `[区域] 动词 + 对象`，例如 `[文档] 修正投稿说明`。');
  }
  if (title.length > 120) errors.push('标题不能超过 120 个字符。');
  const body = typeof pr?.body === 'string' ? pr.body : '';
  const headings = new Set(body.split(/\r?\n/).map((line) => line.trim()));
  const required = kind === 'content'
    ? [...REQUIRED_PR_SECTIONS, CONTENT_PR_SECTION]
    : REQUIRED_PR_SECTIONS;
  const missing = required.filter((section) => !headings.has(`## ${section}`));
  if (missing.length) {
    errors.push(`描述缺少必需章节：${missing.map((section) => `\`## ${section}\``).join('、')}。`);
  }
  if (body.trim().length < 30) errors.push('描述过短，请写清改动、原因、验证和风险。');
  return errors;
}

// GitHub reports a rename as one file: both paths must remain in the same lane.
function evaluateBranchPolicy(pr, files) {
  const kind = branchKind(pr.head.ref);
  const errors = [];
  if (!kind) errors.push('分支名不符合约定：内容分支用 content/*，开发分支用 feat/*、fix/*、chore/* 或 agent/*。');
  if (kind === 'content' && pr.base.ref !== CONTENT_BASE) errors.push('内容 PR 的目标分支必须是 lane/content。');
  if (kind === 'dev' && pr.base.ref !== DEV_BASE) errors.push('开发 PR 的目标分支必须是 lane/dev。');
  const paths = files.flatMap((file) => [file.filename, ...(file.previous_filename ? [file.previous_filename] : [])]);
  if (kind === 'content' && paths.some((file) => !isContentPath(file))) errors.push('内容 PR 只能修改 content/ 下的文件；重命名前后的路径都必须符合约定。');
  if (kind === 'dev' && paths.some(isContentPath)) errors.push('开发 PR 不能修改 content/ 下的文件；删除和重命名前的路径也会检查。');
  return { kind, errors, formatErrors: formatErrorsOf(pr, kind) };
}

/**
 * The members endpoint lists active members, rather than pending invitations.
 * Every page is validated before a matching numeric account ID is accepted.
 * A missing/failed/incomplete lookup is unknown, never proof of non-membership.
 */
async function teamMembership({ org, slug, userId, teamToken, fetchImpl = fetch, timeoutMs = 15000, maxPages = 100 }) {
  if (!teamToken || !validId(userId)) return 'unknown';
  const seen = new Set();
  for (let page = 1; page <= maxPages; page++) {
    let members;
    try {
      const response = await fetchImpl(
        `https://api.github.com/orgs/${encodeURIComponent(org)}/teams/${encodeURIComponent(slug)}/members?per_page=100&page=${page}`,
        {
          method: 'GET',
          redirect: 'error',
          headers: {
            Accept: 'application/vnd.github+json',
            Authorization: `Bearer ${teamToken}`,
            'X-GitHub-Api-Version': '2022-11-28',
          },
          signal: AbortSignal.timeout(timeoutMs),
        },
      );
      if (response.status !== 200) return 'unknown';
      members = await response.json();
    } catch {
      return 'unknown';
    }
    if (!Array.isArray(members) || members.length > 100
      || members.some((member) => !member || !validId(member.id))) return 'unknown';
    // Repeated pages/IDs can indicate broken pagination or a changing listing.
    const pageIds = new Set(members.map((member) => member.id));
    if (pageIds.size !== members.length || members.some((member) => seen.has(member.id))) return 'unknown';
    if (members.some((member) => member.id === userId)) return 'member';
    for (const member of members) seen.add(member.id);
    if (members.length < 100) return 'nonmember';
  }
  return 'unknown';
}

async function submissionMembership(options) {
  let unknown = false;
  for (const slug of TEAM_SLUGS) {
    const result = await teamMembership({ ...options, slug });
    if (result === 'member') return 'member';
    if (result === 'unknown') unknown = true;
  }
  return unknown ? 'unknown' : 'nonmember';
}

function versionOf(pr) {
  return {
    number: pr?.number,
    state: pr?.state,
    authorId: pr?.user?.id,
    headSha: pr?.head?.sha,
    headRef: pr?.head?.ref,
    headRepository: pr?.head?.repo?.full_name,
    baseRef: pr?.base?.ref,
    baseSha: pr?.base?.sha,
    baseRepository: pr?.base?.repo?.full_name,
    changedFiles: pr?.changed_files,
    title: pr?.title,
    body: pr?.body,
  };
}

function sameVersion(expected, pr) {
  const actual = versionOf(pr);
  return Object.keys(expected).every((key) => expected[key] === actual[key]);
}

async function enforceBranchPolicy({ github, context, core, teamToken, fetchImpl = fetch }) {
  const { owner, repo } = context.repo;
  const eventPr = context.payload?.pull_request;
  const number = eventPr?.number;
  const fail = (message, outcome = 'blocked') => {
    core.setFailed(message);
    return { allowed: false, closed: outcome === 'closed', outcome };
  };
  const readPr = async () => (await github.rest.pulls.get({ owner, repo, pull_number: number })).data;
  if (!validId(number) || !validId(eventPr?.user?.id) || !eventPr?.head?.sha || !eventPr?.base?.ref) {
    return fail('事件缺少可靠的 PR 版本或作者标识，未修改 PR，请重新运行检查。');
  }
  let pr;
  try { pr = await readPr(); } catch {
    return fail('无法读取当前 PR，未修改 PR，请稍后重新运行检查。');
  }
  if (pr.number !== number || pr.state !== 'open' || pr.head?.sha !== eventPr.head.sha
    || pr.base?.ref !== eventPr.base.ref || pr.user?.id !== eventPr.user.id) {
    return fail('PR 已更新或关闭，本次检查已过期，未修改 PR，请以当前版本的检查为准。', 'stale');
  }
  if (!pr.head?.ref || !pr.head?.repo?.full_name || !pr.base?.repo?.full_name
    || !sameRepository(pr.base.repo.full_name, `${owner}/${repo}`)) {
    return fail('当前 PR 的仓库或分支信息不完整，未修改 PR，请重新运行检查。');
  }
  const version = versionOf(pr);
  async function stillCurrent() {
    try { return sameVersion(version, await readPr()); } catch { return false; }
  }
  async function reject(errors) {
    if (!await stillCurrent()) return fail('PR 已更新或暂时无法核对当前版本，未关闭 PR，请重新运行检查。', 'stale');
    try {
      await github.rest.issues.createComment({
        owner, repo, issue_number: number,
        body: ['此 PR 不符合仓库的投稿与分支约定。', '', ...errors.map((error) => `- ${error}`), '', '请按 README 的分支模型和投稿资格重新提交。'].join('\n'),
      });
    } catch {
      return fail('检查未通过，但无法发布原因说明，未关闭 PR，请稍后重新运行检查。');
    }
    // Re-read immediately before closing: a comment is not a version lock.
    if (!await stillCurrent()) return fail('PR 已更新或暂时无法核对当前版本，未关闭 PR，请重新运行检查。', 'stale');
    try { await github.rest.pulls.update({ owner, repo, pull_number: number, state: 'closed' }); } catch {
      return fail('检查未通过，但自动关闭未完成，请维护者查看 PR 并重新运行检查。');
    }
    return fail(`已自动关闭 PR：${errors.join('；')}`, 'closed');
  }
  async function findFormatComment() {
    const comments = await github.paginate(github.rest.issues.listComments, {
      owner, repo, issue_number: number, per_page: 100,
    });
    // 只管理机器人自己发布且首行标记完整的提示，保护引用标记的其他评论。
    return comments.find((comment) => comment?.user?.type === 'Bot'
      && comment.user.login === 'github-actions[bot]'
      && typeof comment.body === 'string'
      && comment.body.startsWith(`${FORMAT_COMMENT_MARKER}\n`));
  }
  async function writeFormatComment(errors) {
    const existing = await findFormatComment();
    const body = [
      FORMAT_COMMENT_MARKER,
      '## branch-policy 检查未通过',
      '',
      'PR 标题或描述不符合仓库规范：',
      '',
      ...errors.map((error) => `- ${error}`),
      '',
      '请修改 PR 标题或描述后重新运行检查。格式问题不会自动关闭 PR。',
    ].join('\n');
    if (existing) {
      await github.rest.issues.updateComment({ owner, repo, comment_id: existing.id, body });
    } else {
      await github.rest.issues.createComment({ owner, repo, issue_number: number, body });
    }
  }
  async function clearFormatComment() {
    const existing = await findFormatComment();
    if (existing) await github.rest.issues.deleteComment({ owner, repo, comment_id: existing.id });
  }

  if (!sameRepository(pr.head.repo.full_name, `${owner}/${repo}`)) {
    return reject(['此 PR 来自 fork。请由有投稿资格的成员从本仓库内的合法分支提交。']);
  }
  if (!Number.isSafeInteger(pr.changed_files) || pr.changed_files < 0) {
    return fail('无法确认 PR 的完整文件数量，未修改 PR，请重新运行检查。');
  }
  if (pr.changed_files >= MAX_CHANGED_FILES) {
    return reject(['此 PR 修改的文件达到或超过 3000 个，无法可靠校验边界，请拆分为更小的 PR。']);
  }
  let files;
  try {
    files = await github.paginate(github.rest.pulls.listFiles, { owner, repo, pull_number: number, per_page: 100 });
  } catch {
    return fail('无法取得完整文件清单，未修改 PR，请稍后重新运行检查。');
  }
  if (Array.isArray(files) && files.length >= MAX_CHANGED_FILES) {
    return reject(['此 PR 修改的文件达到或超过 3000 个，无法可靠校验边界，请拆分为更小的 PR。']);
  }
  if (!Array.isArray(files) || files.length !== pr.changed_files
    || files.some((file) => !file || typeof file.filename !== 'string' || !file.filename
      || (file.status === 'renamed' && (typeof file.previous_filename !== 'string' || !file.previous_filename))
      || (file.previous_filename !== undefined && (typeof file.previous_filename !== 'string' || !file.previous_filename)))
    || new Set(files.map((file) => file.filename)).size !== files.length) {
    return fail('文件清单不完整或格式异常，未修改 PR，请重新运行检查。');
  }
  const policy = evaluateBranchPolicy(pr, files);
  if (policy.errors.length) return reject(policy.errors);
  if (policy.formatErrors.length) {
    if (!await stillCurrent()) {
      return fail('PR 已更新或暂时无法核对当前版本，本次检查不能通过，请重新运行检查。', 'stale');
    }
    try { await writeFormatComment(policy.formatErrors); } catch {
      return fail('PR 标题或描述不符合规范，但无法发布格式说明，PR 保持打开，请稍后重新运行检查。');
    }
    return fail(`PR 标题或描述不符合规范：${policy.formatErrors.join('；')}`, 'format');
  }

  const membership = await submissionMembership({ org: owner, userId: pr.user.id, teamToken, fetchImpl });
  if (membership === 'unknown') {
    return fail('暂时无法确认投稿资格：请检查团队查询凭据、权限或 GitHub 服务后重新运行。PR 保持打开。');
  }
  if (membership === 'nonmember') {
    return reject(['PR 作者当前不属于 dev-team 或 review-team，暂不具备投稿资格。']);
  }
  if (!await stillCurrent()) {
    return fail('PR 已更新或暂时无法核对当前版本，本次检查不能通过，请重新运行检查。', 'stale');
  }
  try { await clearFormatComment(); } catch {
    core.info('旧的格式提示未能清理，不影响本次检查结果。');
  }
  core.info('投稿资格、分支、文件边界、标题和描述检查通过。');
  return { allowed: true, closed: false, outcome: 'allowed', kind: policy.kind };
}

module.exports = { enforceBranchPolicy, evaluateBranchPolicy, teamMembership, submissionMembership };
