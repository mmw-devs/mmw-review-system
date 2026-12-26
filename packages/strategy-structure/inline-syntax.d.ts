export type InlineAssetKind = 'role' | 'job' | 'entity' | 'buff' | 'action';
export type InlineLookup = (kind: InlineAssetKind, key: string) => {
    status: string;
    name?: string;
    iconStatus?: string;
} | undefined;
export type InlineNode = {
    type: 'text';
    value: string;
} | {
    type: 'literal';
    value: string;
} | {
    type: 'role' | 'job';
    key: string;
    label?: string;
} | {
    type: 'entity';
    key: string;
    name: string;
    count?: string;
    wave?: string;
    no?: string;
} | {
    type: 'status';
    key: string;
    time?: string;
    stacks?: string;
} | {
    type: 'skill';
    key: string;
} | {
    type: 'skillName';
    name: string;
} | {
    type: 'damage';
    damageType: 'magical' | 'physical' | 'special';
    amount: string;
    hits?: string;
    mark?: 'stack' | 'skyward-leap';
} | {
    type: 'dot';
    amount: string;
} | {
    type: 'waymark';
    key: string;
};
export declare class InlineSyntaxError extends Error {
    readonly marker: string;
    constructor(marker: string, reason: string);
}
type Warn = (message: string) => void;
/**
 * 输入是已解码的单个 HTML 文字节点。literal 保留转义示例，跳过自动词条匹配。
 * 默认遇错即抛出。审核时可传 onError 收集问题，按原文保留坏标记并从下个边界继续。
 */
export declare function parseInlineText(text: string, lookup: InlineLookup, warn?: Warn, onError?: (error: InlineSyntaxError) => void): InlineNode[];
export {};
