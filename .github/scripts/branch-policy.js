"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.TITLE_PATTERN = exports.CONVENTIONAL_TYPES = void 0;
exports.formatIssuesOf = formatIssuesOf;
exports.evaluateBranchPolicy = evaluateBranchPolicy;
exports.teamMembership = teamMembership;
exports.submissionMembership = submissionMembership;
exports.enforceBranchPolicy = enforceBranchPolicy;
const bot_identity_1 = require("./bot-identity");
const CONTENT_BASE = 'lane/content';
const DEV_BASE = 'lane/dev';
const MAX_CHANGED_FILES = 3000;
const TEAM_SLUGS = ['dev-team', 'review-team'];
exports.CONVENTIONAL_TYPES = [
    'feat',
    'fix',
    'docs',
    'style',
    'refactor',
    'perf',
    'test',
    'build',
    'ci',
    'chore',
    'revert',
    'content',
];
exports.TITLE_PATTERN = new RegExp(`^(${exports.CONVENTIONAL_TYPES.join('|')})(?:\\([^()\\s:\\r\\n]{1,30}\\))?!?: \\S`);
const RECOMMENDED_PR_SECTIONS = ['改了什么', '为什么', '验证', '风险与回滚'];
const CONTENT_PR_SECTION = '来源与授权';
const FORMAT_COMMENT_MARKER = '<!-- branch-policy-format -->';
const validId = (value) => Number.isSafeInteger(value) && value > 0;
const isContentPath = (value) => value === 'content' || value.startsWith('content/');
const sameRepository = (left, right) => typeof left === 'string'
    && left.toLowerCase() === right.toLowerCase();
function branchKind(head) {
    if (typeof head !== 'string')
        return null;
    if (head.startsWith('content/'))
        return 'content';
    return /^(feat|fix|chore|agent)\//.test(head) ? 'dev' : null;
}
/**
 * Title format and description sections are recommendations, except the
 * source/authorization section for content PRs. Pure style issues must never
 * block a merge or hide the membership check.
 */
function formatIssuesOf(pr, kind) {
    const errors = [];
    const warnings = [];
    const title = typeof pr.title === 'string' ? pr.title.trim() : '';
    const titleMatch = exports.TITLE_PATTERN.exec(title);
    if (!titleMatch) {
        warnings.push('建议标题采用 Conventional Commits 格式 `<type>(<scope>): <中文描述>`（英文半角冒号加空格，`<scope>` 可选），例如 `docs(spec): 修正投稿说明` 或 `content(m5s): 新增 M5S 攻略`。');
    }
    else {
        const type = titleMatch[1];
        if (kind === 'content' && type !== 'content') {
            warnings.push('内容 PR 建议使用 `content` 类型前缀，例如 `content(副本ID): 新增或修订攻略`。');
        }
        else if (kind === 'dev' && type === 'content') {
            warnings.push('开发 PR 不应使用 `content` 类型前缀，请改用 `feat`、`fix`、`docs`、`ci`、`chore` 等开发类型。');
        }
    }
    if (title.length > 120)
        warnings.push('建议标题不超过 120 个字符。');
    const body = typeof pr.body === 'string' ? pr.body : '';
    const headings = new Set(body.split(/\r?\n/).map((line) => line.trim()));
    const missing = RECOMMENDED_PR_SECTIONS.filter((section) => !headings.has(`## ${section}`));
    if (missing.length) {
        warnings.push(`建议描述包含这些章节：${missing.map((section) => `\`## ${section}\``).join('、')}。`);
    }
    if (body.trim().length < 30)
        warnings.push('建议写清改动、原因、验证和风险，避免描述过短。');
    if (kind === 'content' && !headings.has(`## ${CONTENT_PR_SECTION}`)) {
        errors.push(`内容 PR 描述缺少必需章节：\`## ${CONTENT_PR_SECTION}\`。`);
    }
    return { formatErrors: errors, formatWarnings: warnings };
}
// GitHub reports a rename as one file: both paths must remain in the same lane.
function evaluateBranchPolicy(pr, files) {
    const kind = branchKind(pr.head.ref);
    const errors = [];
    if (!kind)
        errors.push('分支名不符合约定：内容分支用 content/*，开发分支用 feat/*、fix/*、chore/* 或 agent/*。');
    if (kind === 'content' && pr.base.ref !== CONTENT_BASE)
        errors.push('内容 PR 的目标分支必须是 lane/content。');
    if (kind === 'dev' && pr.base.ref !== DEV_BASE)
        errors.push('开发 PR 的目标分支必须是 lane/dev。');
    const paths = files.flatMap((file) => [file.filename, ...(file.previous_filename ? [file.previous_filename] : [])]);
    if (kind === 'content' && paths.some((file) => !isContentPath(file)))
        errors.push('内容 PR 只能修改 content/ 下的文件；重命名前后的路径都必须符合约定。');
    if (kind === 'dev' && paths.some(isContentPath))
        errors.push('开发 PR 不能修改 content/ 下的文件；删除和重命名前的路径也会检查。');
    return { kind, errors, ...formatIssuesOf(pr, kind) };
}
/**
 * The members endpoint lists active members, rather than pending invitations.
 * Every page is validated before a matching numeric account ID is accepted.
 * A missing/failed/incomplete lookup is unknown, never proof of non-membership.
 */
async function teamMembership({ org, slug, userId, teamToken, fetchImpl = fetch, timeoutMs = 15000, maxPages = 100, }) {
    if (!teamToken || !validId(userId))
        return 'unknown';
    const seen = new Set();
    for (let page = 1; page <= maxPages; page++) {
        let members;
        try {
            const response = await fetchImpl(`https://api.github.com/orgs/${encodeURIComponent(org)}/teams/${encodeURIComponent(slug)}/members?per_page=100&page=${page}`, {
                method: 'GET',
                redirect: 'error',
                headers: {
                    Accept: 'application/vnd.github+json',
                    Authorization: `Bearer ${teamToken}`,
                    'X-GitHub-Api-Version': '2022-11-28',
                },
                signal: AbortSignal.timeout(timeoutMs),
            });
            if (response.status !== 200)
                return 'unknown';
            members = await response.json();
        }
        catch {
            return 'unknown';
        }
        if (!Array.isArray(members) || members.length > 100
            || members.some((member) => !member || !validId(member.id)))
            return 'unknown';
        const pageMembers = members;
        // Repeated pages/IDs can indicate broken pagination or a changing listing.
        const pageIds = new Set(pageMembers.map((member) => member.id));
        if (pageIds.size !== pageMembers.length || pageMembers.some((member) => seen.has(member.id)))
            return 'unknown';
        if (pageMembers.some((member) => member.id === userId))
            return 'member';
        for (const member of pageMembers)
            seen.add(member.id);
        if (pageMembers.length < 100)
            return 'nonmember';
    }
    return 'unknown';
}
async function submissionMembership(options) {
    let unknown = false;
    for (const slug of TEAM_SLUGS) {
        const result = await teamMembership({ ...options, slug });
        if (result === 'member')
            return 'member';
        if (result === 'unknown')
            unknown = true;
    }
    return unknown ? 'unknown' : 'nonmember';
}
function versionOf(pr) {
    return {
        number: pr.number,
        state: pr.state,
        authorId: pr.user.id,
        headSha: pr.head.sha,
        headRef: pr.head.ref,
        headRepository: pr.head.repo?.full_name,
        baseRef: pr.base.ref,
        baseSha: pr.base.sha,
        baseRepository: pr.base.repo?.full_name,
        changedFiles: pr.changed_files,
        title: pr.title,
        body: pr.body,
    };
}
function sameVersion(expected, pr) {
    const actual = versionOf(pr);
    return Object.keys(expected)
        .every((key) => expected[key] === actual[key]);
}
async function enforceBranchPolicy({ github, context, core, teamToken, fetchImpl = fetch, }) {
    const { owner, repo } = context.repo;
    const eventPr = context.payload?.pull_request;
    const number = eventPr?.number;
    const eventHeadSha = typeof eventPr?.head?.sha === 'string' ? eventPr.head.sha : '';
    const fail = (message, outcome = 'blocked') => ({
        allowed: false,
        closed: outcome === 'closed',
        outcome,
        state: 'failure',
        description: message,
        headSha: eventHeadSha,
    });
    const readPr = async () => (await github.rest.pulls.get({ owner, repo, pull_number: number })).data;
    if (!validId(number) || !validId(eventPr?.user?.id) || !eventPr?.head?.sha || !eventPr?.base?.ref) {
        return fail('事件缺少可靠的 PR 版本或作者标识，未修改 PR，请重新运行检查。');
    }
    let pr;
    try {
        pr = await readPr();
    }
    catch {
        return fail('无法读取当前 PR，未修改 PR，请稍后重新运行检查。');
    }
    if (pr.number !== number || pr.state !== 'open' || pr.head.sha !== eventPr.head.sha
        || pr.base.ref !== eventPr.base.ref || pr.user.id !== eventPr.user.id) {
        return fail('PR 已更新或关闭，本次检查已过期，未修改 PR，请以当前版本的检查为准。', 'stale');
    }
    if (!pr.head.ref || !pr.head.repo?.full_name || !pr.base.repo?.full_name
        || !sameRepository(pr.base.repo.full_name, `${owner}/${repo}`)) {
        return fail('当前 PR 的仓库或分支信息不完整，未修改 PR，请重新运行检查。');
    }
    const version = versionOf(pr);
    async function stillCurrent() {
        try {
            return sameVersion(version, await readPr());
        }
        catch {
            return false;
        }
    }
    async function reject(errors) {
        if (!await stillCurrent())
            return fail('PR 已更新或暂时无法核对当前版本，未关闭 PR，请重新运行检查。', 'stale');
        try {
            await github.rest.issues.createComment({
                owner, repo, issue_number: number,
                body: ['此 PR 不符合仓库的投稿与分支约定。', '', ...errors.map((error) => `- ${error}`), '', '请按 README 的分支模型和投稿资格重新提交。'].join('\n'),
            });
        }
        catch {
            return fail('检查未通过，但无法发布原因说明，未关闭 PR，请稍后重新运行检查。');
        }
        // Re-read immediately before closing: a comment is not a version lock.
        if (!await stillCurrent())
            return fail('PR 已更新或暂时无法核对当前版本，未关闭 PR，请重新运行检查。', 'stale');
        try {
            await github.rest.pulls.update({
                owner,
                repo,
                pull_number: number,
                state: 'closed',
            });
        }
        catch {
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
    async function writeFormatComment(messages, blocking = true) {
        const existing = await findFormatComment();
        const body = [
            FORMAT_COMMENT_MARKER,
            blocking ? '## branch-policy 检查未通过' : '## branch-policy 格式建议',
            '',
            blocking ? '内容 PR 缺少必需的来源与授权章节：' : '以下建议有助于说明改动，不影响本次检查结果：',
            '',
            ...messages.map((message) => `- ${message}`),
            '',
            blocking
                ? '请补充 `## 来源与授权` 章节后重新运行检查。此问题不会自动关闭 PR。'
                : '可按需调整标题或描述；无需为这些格式建议重新提交 PR。',
        ].join('\n');
        if (existing) {
            await github.rest.issues.updateComment({ owner, repo, comment_id: existing.id, body });
        }
        else {
            await github.rest.issues.createComment({ owner, repo, issue_number: number, body });
        }
    }
    async function clearFormatComment() {
        const existing = await findFormatComment();
        if (existing)
            await github.rest.issues.deleteComment({ owner, repo, comment_id: existing.id });
    }
    if (!sameRepository(pr.head.repo?.full_name, `${owner}/${repo}`)) {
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
        files = await github.paginate(github.rest.pulls.listFiles, {
            owner, repo, pull_number: number, per_page: 100,
        });
    }
    catch {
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
    if (policy.errors.length)
        return reject(policy.errors);
    // 风格建议和来源章节都不能跳过投稿资格检查。
    const botAuthor = (0, bot_identity_1.isBotUser)(pr.user);
    if (botAuthor && policy.kind !== 'content') {
        return reject(['机器人只能提交内容 PR：分支必须是 content/*，目标必须是 lane/content。']);
    }
    if (botAuthor) {
        const identityResult = (0, bot_identity_1.parseIdentity)(pr, `${owner}/${repo}`);
        const identity = identityResult.identity;
        if (identityResult.errors.length || !identity) {
            return reject(identityResult.errors.length ? identityResult.errors : ['机器人 PR 缺少有效的飞书提交人标识。']);
        }
        let commits;
        try {
            commits = await github.paginate(github.rest.pulls.listCommits, {
                owner, repo, pull_number: number, per_page: 100,
            });
        }
        catch {
            return fail('无法读取机器人 PR 的提交记录，未修改 PR，请稍后重新运行检查。');
        }
        if (!Array.isArray(commits) || commits.length === 0) {
            return fail('无法读取机器人 PR 的提交记录，未修改 PR，请稍后重新运行检查。');
        }
        const commitErrors = (0, bot_identity_1.validateBotCommits)(commits, identity);
        if (commitErrors.length)
            return reject(commitErrors);
    }
    const membership = botAuthor
        ? 'member'
        : await submissionMembership({ org: owner, userId: pr.user.id, teamToken, fetchImpl });
    if (membership === 'unknown') {
        return fail('暂时无法确认投稿资格：请检查团队查询凭据、权限或 GitHub 服务后重新运行。PR 保持打开。');
    }
    if (membership === 'nonmember') {
        return reject(['PR 作者当前不属于 dev-team 或 review-team，暂不具备投稿资格。']);
    }
    if (!await stillCurrent()) {
        return fail('PR 已更新或暂时无法核对当前版本，本次检查不能通过，请重新运行检查。', 'stale');
    }
    if (policy.formatErrors.length) {
        try {
            await writeFormatComment(policy.formatErrors);
        }
        catch {
            core.warning('来源与授权章节缺失，且未能发布提示；PR 保持打开。');
        }
    }
    else if (policy.formatWarnings.length) {
        core.warning(`格式建议：${policy.formatWarnings.join('；')}`);
        try {
            await writeFormatComment(policy.formatWarnings, false);
        }
        catch {
            core.warning('格式建议未能发布，不影响本次检查结果。');
        }
    }
    else {
        try {
            await clearFormatComment();
        }
        catch {
            core.warning('旧的格式提示未能清理，不影响本次检查结果。');
        }
    }
    // 评论查询和写入也会等待网络，报告最终结果前再次核对 PR 版本。
    if (!await stillCurrent()) {
        return fail('PR 已更新或暂时无法核对当前版本，本次检查不能通过，请重新运行检查。', 'stale');
    }
    if (policy.formatErrors.length) {
        return fail(`内容 PR 来源与授权章节检查未通过：${policy.formatErrors.join('；')}`, 'format');
    }
    core.info('投稿资格、分支和文件边界检查通过。');
    return {
        allowed: true,
        closed: false,
        outcome: 'allowed',
        kind: policy.kind,
        state: 'success',
        description: '投稿资格、分支和文件边界检查通过。',
        headSha: pr.head.sha,
    };
}
