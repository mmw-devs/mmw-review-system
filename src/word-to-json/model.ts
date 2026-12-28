import { z } from 'zod';
import { createHash } from 'node:crypto';

export interface Issue {
  code: string;
  severity: 'error' | 'info' | 'appearance';
  message: string;
  source: string[];
  assetId?: string;
  imageNumbers?: number[];
}

export class ConversionError extends Error {
  constructor(readonly code: string, message: string, readonly source = '') {
    super(message);
  }
}

export function diagnostic(error: unknown): Issue {
  const problem = error instanceof ConversionError
    ? error : new ConversionError('E_CONVERSION', '转换异常，请检查输入或联系维护人员。');
  return { code: problem.code, severity: 'error', message: problem.message,
    source: problem.source ? [problem.source] : [] };
}

export interface Block {
  kind: 'paragraph' | 'table';
  source: string;
  level?: number;
  text: string;
  isTitle?: boolean;
  macro?: boolean;
  hasImage?: boolean;
  html: string;
  inline: string;
  list?: { id: string; depth: number; value: number; tag: 'ol' | 'ul' };
}

// 识别业务标题与正文中的提示时共用同一套编号规则，输出仍保留原文。
export function headingLabel(text: string) {
  return text.trim().replace(/^(?:\d+(?:\.\d+)*|[一二三四五六七八九十]+)[.、．]\s*/u, '');
}

export const profileSchema = z.strictObject({
  title: z.enum(['style', 'first-text']).default('style'),
  headingRules: z.array(z.strictObject({
    phase: z.string().regex(/^[1-9]\d*(?:\.[1-9]\d*)?$/),
    title: z.string().trim().min(1),
    role: z.enum(['continue-phase', 'shared-summary']),
  })).default([]),
  headings: z.record(z.string(), z.int().min(1).max(9)).default({}),
  codeStyles: z.array(z.string().min(1)).default(['Code', 'Macro', '代码', '宏']),
  routes: z.record(z.string(), z.string().regex(/^\/(?!\/)[a-zA-Z0-9_./-]*$/)).default({}),
});
export type Profile = z.infer<typeof profileSchema>;

export function digest(data: string | Uint8Array) {
  return createHash('sha256').update(data).digest('hex');
}
