import type { PullRequest, PullRequestCommit } from './types';

export const BOT_LOGIN = 'mmw-tools-app[bot]';
export const IDENTITY_MARKER = 'mmw-tools-identity';
export const REVIEW_MARKER = 'mmw-tools-review';
export const MEMBER_ID_PATTERN = /^\S{1,128}$/;

export interface IdentityRecord {
  version: 1;
  memberId: string;
  memberName: string;
  repo: string;
  headBranch: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const isNonEmptyString = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

export function markerPayloads(text: string | null | undefined, name: string): unknown[] {
  const result: unknown[] = [];
  const pattern = new RegExp(`<!--\\s*${name}:([\\s\\S]*?)-->`, 'g');
  for (const match of String(text ?? '').matchAll(pattern)) {
    try {
      result.push(JSON.parse(match[1] ?? ''));
    } catch {
      result.push(undefined);
    }
  }
  return result;
}

export function isBotUser(user: { login?: string; type?: string } | undefined, botLogin = BOT_LOGIN): boolean {
  return user?.type === 'Bot' && typeof user.login === 'string'
    && user.login.toLowerCase() === botLogin.toLowerCase();
}

export function parseIdentity(pr: PullRequest, fullRepo: string): { identity?: IdentityRecord; errors: string[] } {
  const errors: string[] = [];
  const payloads = markerPayloads(pr.body, IDENTITY_MARKER);
  if (payloads.length !== 1) {
    return { errors: ['机器人 PR 描述必须带有唯一的飞书提交人标识。'] };
  }
  const raw = payloads[0];
  if (!isRecord(raw)) return { errors: ['机器人 PR 描述里的飞书提交人标识格式无效。'] };
  if (raw.version !== 1) errors.push('飞书提交人标识版本不受支持。');
  if (!isNonEmptyString(raw.memberId) || !MEMBER_ID_PATTERN.test(raw.memberId)) errors.push('飞书提交人标识缺少有效的成员 ID。');
  if (!isNonEmptyString(raw.memberName)) errors.push('飞书提交人标识缺少有效的成员姓名。');
  if (!isNonEmptyString(raw.repo) || raw.repo.toLowerCase() !== fullRepo.toLowerCase()) errors.push('飞书提交人标识与当前仓库不匹配。');
  if (!isNonEmptyString(raw.headBranch) || raw.headBranch !== pr.head.ref) errors.push('飞书提交人标识与当前分支不匹配。');
  if (errors.length) return { errors };
  return {
    identity: {
      version: 1,
      memberId: String(raw.memberId),
      memberName: String(raw.memberName),
      repo: String(raw.repo),
      headBranch: String(raw.headBranch),
    },
    errors,
  };
}

function trailerValue(message: string, name: string): string | null {
  const pattern = new RegExp(`^\\s*${name}\\s*:\\s*(.*?)\\s*$`);
  let value: string | null = null;
  for (const line of message.split(/\r?\n/)) {
    const match = pattern.exec(line);
    if (match) value = match[1] ?? '';
  }
  return value;
}

export function validateBotCommits(commits: unknown, identity: IdentityRecord): string[] {
  if (!Array.isArray(commits) || commits.length === 0) {
    return ['无法读取机器人 PR 的提交记录。'];
  }
  const errors: string[] = [];
  for (const raw of commits as PullRequestCommit[]) {
    const message = raw?.commit?.message;
    const parents = Array.isArray(raw?.parents) ? raw.parents : [];
    if (parents.length > 1) continue;
    const label = typeof raw?.sha === 'string' && raw.sha ? raw.sha.slice(0, 7) : '未知提交';
    if (typeof message !== 'string' || !message.trim()) {
      errors.push(`提交 ${label} 缺少完整的提交说明。`);
      continue;
    }
    if (trailerValue(message, 'Feishu-Member-Id') !== identity.memberId) {
      errors.push(`提交 ${label} 的 Feishu-Member-Id 尾注与提交人标识不一致。`);
    }
    if (trailerValue(message, 'Feishu-Member-Name') !== identity.memberName) {
      errors.push(`提交 ${label} 的 Feishu-Member-Name 尾注与提交人标识不一致。`);
    }
  }
  return errors;
}
