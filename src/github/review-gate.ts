import { teamMembership } from './branch-policy';
import {
  BOT_LOGIN,
  REVIEW_MARKER,
  isBotUser,
  markerPayloads,
  parseIdentity,
  validateBotCommits,
} from './bot-identity';
import type { IdentityRecord } from './bot-identity';
import type {
  Comment,
  Context,
  FetchImpl,
  GithubClient,
  PullRequest,
  PullRequestCommit,
  PullRequestReview,
} from './types';

export const REVIEW_GATE_CHECK = 'review-gate';
const CONTENT_BASE = 'lane/content';
const REVIEW_TEAM = 'review-team';
const MEMBER_ID_PATTERN = /^\S{1,128}$/;
const HEAD_SHA_PATTERN = /^[0-9a-f]{40}$/i;
const MAX_DESCRIPTION_LENGTH = 140;

interface ReviewRecord {
  version: 1;
  eventId: string;
  reviewerId: string;
  reviewerName: string;
  verdict: 'approve' | 'request_changes';
  headSha: string;
  createdAt: string;
  repo: string;
  prNumber: number;
}

export interface ReviewGateResult {
  skipped: boolean;
  base: string;
  headSha: string;
  state: 'success' | 'failure';
  description: string;
}

const validId = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

function clipDescription(value: string): string {
  return value.length <= MAX_DESCRIPTION_LENGTH
    ? value
    : `${value.slice(0, MAX_DESCRIPTION_LENGTH - 3)}...`;
}

function parseReviewRecord(raw: unknown, fullRepo: string, prNumber: number): ReviewRecord | null {
  if (!isRecord(raw)) return null;
  if (raw.version !== 1) return null;
  if (!isNonEmptyString(raw.eventId) || raw.eventId.length > 200) return null;
  if (!isNonEmptyString(raw.reviewerId) || !MEMBER_ID_PATTERN.test(raw.reviewerId)) return null;
  if (!isNonEmptyString(raw.reviewerName)) return null;
  if (raw.verdict !== 'approve' && raw.verdict !== 'request_changes') return null;
  if (typeof raw.headSha !== 'string' || !HEAD_SHA_PATTERN.test(raw.headSha)) return null;
  if (typeof raw.createdAt !== 'string' || Number.isNaN(Date.parse(raw.createdAt))) return null;
  if (typeof raw.repo !== 'string' || raw.repo.toLowerCase() !== fullRepo.toLowerCase()) return null;
  if (raw.prNumber !== prNumber) return null;
  return {
    version: 1,
    eventId: raw.eventId,
    reviewerId: raw.reviewerId,
    reviewerName: raw.reviewerName.trim(),
    verdict: raw.verdict,
    headSha: raw.headSha,
    createdAt: raw.createdAt,
    repo: raw.repo,
    prNumber: raw.prNumber,
  };
}

function latestReviewRecords(markers: ReviewRecord[], submitterId: string, headSha: string): {
  approvals: ReviewRecord[];
  changeRequests: ReviewRecord[];
} {
  const byEvent = new Map<string, ReviewRecord>();
  for (const record of markers) {
    const existing = byEvent.get(record.eventId);
    if (!existing || Date.parse(record.createdAt) >= Date.parse(existing.createdAt)) {
      byEvent.set(record.eventId, record);
    }
  }
  const byReviewer = new Map<string, ReviewRecord>();
  for (const record of byEvent.values()) {
    if (record.headSha.toLowerCase() !== headSha.toLowerCase()) continue;
    if (record.reviewerId === submitterId) continue;
    const existing = byReviewer.get(record.reviewerId);
    if (!existing || Date.parse(record.createdAt) > Date.parse(existing.createdAt)
      || (Date.parse(record.createdAt) === Date.parse(existing.createdAt) && record.eventId > existing.eventId)) {
      byReviewer.set(record.reviewerId, record);
    }
  }
  const latest = [...byReviewer.values()];
  return {
    approvals: latest.filter((record) => record.verdict === 'approve'),
    changeRequests: latest.filter((record) => record.verdict === 'request_changes'),
  };
}

function collectBotReviewRecords(
  reviews: unknown,
  comments: unknown,
  fullRepo: string,
  prNumber: number,
  botLogin: string,
): ReviewRecord[] {
  const result: ReviewRecord[] = [];
  const collect = (body: string | null | undefined, user: { login?: string; type?: string } | undefined) => {
    if (!isBotUser(user, botLogin)) return;
    for (const payload of markerPayloads(body, REVIEW_MARKER)) {
      const record = parseReviewRecord(payload, fullRepo, prNumber);
      if (record) result.push(record);
    }
  };
  if (Array.isArray(reviews)) {
    for (const review of reviews as PullRequestReview[]) collect(review?.body, review?.user);
  }
  if (Array.isArray(comments)) {
    for (const comment of comments as Comment[]) collect(comment?.body, comment?.user);
  }
  return result;
}

function evaluateBotReview(
  reviews: unknown,
  comments: unknown,
  fullRepo: string,
  pr: PullRequest,
  identity: IdentityRecord,
  botLogin: string,
): string[] {
  const markers = collectBotReviewRecords(reviews, comments, fullRepo, pr.number, botLogin);
  const headSha = pr.head.sha ?? '';
  const latest = latestReviewRecords(markers, identity.memberId, headSha);
  const errors: string[] = [];
  if (latest.changeRequests.length > 0) {
    errors.push(`当前提交有 ${latest.changeRequests.length} 位审核人请求修改。`);
  }
  if (latest.approvals.length === 0) {
    errors.push(`当前提交 ${headSha.slice(0, 7) || '(未知)'} 还没有另一位飞书成员的批准。`);
  }
  return errors;
}

async function evaluateHumanReview(
  github: GithubClient,
  pr: PullRequest,
  owner: string,
  repo: string,
  teamToken: string,
  fetchImpl: FetchImpl,
  botLogin: string,
): Promise<string[]> {
  const errors: string[] = [];
  const reviews = await github.paginate<PullRequestReview>(
    github.rest.pulls.listReviews,
    { owner, repo, pull_number: pr.number, per_page: 100 },
  );
  if (!Array.isArray(reviews)) return ['无法读取 PR 的审核记录。'];
  const headSha = pr.head.sha ?? '';
  const authorId = pr.user.id;
  const latestByReviewer = new Map<number, PullRequestReview>();
  for (const review of reviews) {
    if (!isNonEmptyString(review.commit_id) || review.commit_id.toLowerCase() !== headSha.toLowerCase()) continue;
    if (review.state !== 'APPROVED' && review.state !== 'CHANGES_REQUESTED') continue;
    const userId = review.user?.id;
    if (!validId(userId) || userId === authorId) continue;
    if (typeof review.user?.login === 'string' && review.user.login.toLowerCase() === botLogin.toLowerCase()) continue;
    const existing = latestByReviewer.get(userId);
    const submitted = Date.parse(review.submitted_at ?? '') || 0;
    const existingSubmitted = existing ? Date.parse(existing.submitted_at ?? '') || 0 : -1;
    if (!existing || submitted >= existingSubmitted) latestByReviewer.set(userId, review);
  }
  let approvals = 0;
  for (const [userId, review] of latestByReviewer) {
    const membership = await teamMembership({
      org: owner,
      slug: REVIEW_TEAM,
      userId,
      teamToken,
      fetchImpl,
    });
    if (membership === 'unknown') {
      errors.push(`无法确认审核人 ${review.user?.login ?? userId} 的 ${REVIEW_TEAM} 成员身份。`);
      continue;
    }
    if (membership !== 'member') continue;
    if (review.state === 'CHANGES_REQUESTED') {
      errors.push(`审核人 ${review.user?.login ?? userId} 请求修改。`);
      continue;
    }
    if (review.state === 'APPROVED') approvals += 1;
  }
  if (approvals === 0) errors.unshift(`当前提交 ${headSha.slice(0, 7) || '(未知)'} 还没有 ${REVIEW_TEAM} 成员在 GitHub 上的批准。`);
  return [...new Set(errors)];
}

export async function evaluateReviewGate({
  github,
  context,
  teamToken,
  fetchImpl = fetch,
  botLogin = BOT_LOGIN,
}: {
  github: GithubClient;
  context: Context;
  teamToken: string;
  fetchImpl?: FetchImpl;
  botLogin?: string;
}): Promise<ReviewGateResult> {
  const { owner, repo } = context.repo;
  const number = context.payload.pull_request?.number ?? context.payload.issue?.number;
  if (!validId(number)) throw new Error('review-gate 无法确定 PR 编号。');
  const { data: pr } = await github.rest.pulls.get({ owner, repo, pull_number: number });
  const base = pr.base?.ref ?? '';
  if (pr.state !== 'open' || base !== CONTENT_BASE) {
    return {
      skipped: true,
      base,
      headSha: pr.head?.sha ?? '',
      state: 'success',
      description: '非打开的 lane/content PR，跳过 review-gate。',
    };
  }
  const headSha = pr.head?.sha;
  if (typeof headSha !== 'string' || !HEAD_SHA_PATTERN.test(headSha)) {
    throw new Error('review-gate 无法读取 PR 的当前提交 SHA。');
  }
  const fullRepo = `${owner}/${repo}`;
  const errors: string[] = [];
  const isBotAuthor = isBotUser(pr.user, botLogin);
  if (isBotAuthor) {
    const identity = parseIdentity(pr, fullRepo);
    errors.push(...identity.errors);
    if (identity.identity) {
      try {
        const [commits, reviews, comments] = await Promise.all([
          github.paginate<PullRequestCommit>(github.rest.pulls.listCommits, { owner, repo, pull_number: number, per_page: 100 }),
          github.paginate<PullRequestReview>(github.rest.pulls.listReviews, { owner, repo, pull_number: number, per_page: 100 }),
          github.paginate<Comment>(github.rest.issues.listComments, { owner, repo, issue_number: number, per_page: 100 }),
        ]);
        errors.push(...validateBotCommits(commits, identity.identity));
        errors.push(...evaluateBotReview(reviews, comments, fullRepo, pr, identity.identity, botLogin));
      } catch {
        errors.push('无法读取 PR 的提交或审核记录。');
      }
    }
  } else {
    try {
      errors.push(...await evaluateHumanReview(github, pr, owner, repo, teamToken, fetchImpl, botLogin));
    } catch {
      errors.push('无法读取 PR 的审核记录或团队成员信息。');
    }
  }
  const description = errors.length
    ? clipDescription(errors[0] ?? 'review-gate 未通过。')
    : clipDescription('当前提交已通过 review-gate 审核检查。');
  return {
    skipped: false,
    base,
    headSha,
    state: errors.length ? 'failure' : 'success',
    description,
  };
}
