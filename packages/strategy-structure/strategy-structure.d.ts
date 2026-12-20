export declare const STRATEGY_SCHEMA_VERSION = "1.0.0";
export declare const LOCAL_ID_RE: RegExp;
export declare const ASSET_PATH_RE: RegExp;
export declare const FONT_SIZE_UNIT = "px";
export declare const COLOR_RE: RegExp;
export declare const TOP_LEVEL_FIELDS: readonly ["schema_version", "tokens", "assets", "nodes"];
export declare const RECOMMEND_SOLUTION_MARKERS: readonly ["（推荐）", "(推荐)"];
export declare function hasVisibleText(value: string): boolean;
export declare function isHttpUrl(value: unknown): value is string;
export type FieldDefinition = {
    name: string;
    required: boolean;
    label: string;
} & ({
    type: 'text' | 'string' | 'title' | 'content' | 'asset' | 'httpUrl';
} | {
    type: 'enum';
    values: readonly [string, ...string[]];
});
export declare const BLOCK_DEFINITIONS: {
    readonly duty: {
        readonly label: "副本块";
        readonly example: "demo";
        readonly childKinds: readonly ["phase"];
        readonly requiresChild: true;
        readonly fields: readonly [{
            readonly name: "name";
            readonly type: "text";
            readonly required: true;
            readonly label: "副本名称";
        }, {
            readonly label: "完整文档标题";
            readonly name: "title";
            readonly type: "title";
            readonly required: true;
        }, {
            readonly name: "short";
            readonly type: "text";
            readonly required: false;
            readonly label: "副本简称";
        }, {
            readonly name: "type";
            readonly type: "enum";
            readonly required: false;
            readonly label: "副本分类";
            readonly values: readonly ["raid", "ultimate", "trial"];
        }, {
            readonly name: "description";
            readonly type: "string";
            readonly required: false;
            readonly label: "页面简介";
        }, {
            readonly name: "banner";
            readonly type: "asset";
            readonly required: false;
            readonly label: "封面";
        }, {
            readonly name: "videoLink";
            readonly type: "httpUrl";
            readonly required: false;
            readonly label: "视频攻略";
        }, {
            readonly name: "docLink";
            readonly type: "httpUrl";
            readonly required: false;
            readonly label: "原文档";
        }, {
            readonly name: "introduction";
            readonly type: "content";
            readonly required: false;
            readonly label: "引言和攻略须知";
        }, {
            readonly name: "preparation";
            readonly type: "content";
            readonly required: false;
            readonly label: "战前准备";
        }];
    };
    readonly phase: {
        readonly label: "阶段块";
        readonly example: "demo-p1";
        readonly childKinds: readonly ["content", "desc", "group", "mechanic"];
        readonly fields: readonly [{
            readonly name: "title";
            readonly type: "title";
            readonly required: true;
            readonly label: "标题";
        }];
        readonly requiresContent: true;
    };
    readonly mechanic: {
        readonly label: "机制块";
        readonly example: "demo-p1-m01";
        readonly childKinds: readonly ["content", "desc", "group"];
        readonly fields: readonly [{
            readonly name: "title";
            readonly type: "title";
            readonly required: true;
            readonly label: "标题";
        }];
    };
    readonly desc: {
        readonly label: "说明块";
        readonly example: "demo-p1-m01-desc01";
        readonly childKinds: readonly [];
        readonly fields: readonly [{
            readonly required: false;
            readonly name: "title";
            readonly type: "title";
            readonly label: "标题";
        }, {
            readonly name: "content";
            readonly type: "content";
            readonly required: true;
            readonly label: "正文";
        }];
    };
    readonly content: {
        readonly label: "正文块";
        readonly example: "demo-p1-content01";
        readonly childKinds: readonly [];
        readonly fields: readonly [{
            readonly required: false;
            readonly name: "title";
            readonly type: "title";
            readonly label: "标题";
        }, {
            readonly name: "content";
            readonly type: "content";
            readonly required: true;
            readonly label: "正文";
        }];
    };
    readonly group: {
        readonly label: "解法块";
        readonly example: "demo-p1-m01-g01";
        readonly childKinds: readonly ["solution"];
        readonly fields: readonly [{
            readonly required: false;
            readonly name: "title";
            readonly type: "title";
            readonly label: "标题";
        }];
        readonly requiresChild: true;
    };
    readonly solution: {
        readonly label: "方案块";
        readonly example: "demo-p1-m01-g01-s01";
        readonly childKinds: readonly [];
        readonly fields: readonly [{
            readonly required: false;
            readonly name: "title";
            readonly type: "title";
            readonly label: "标题";
        }, {
            readonly name: "content";
            readonly type: "content";
            readonly required: true;
            readonly label: "正文";
        }];
    };
};
export type NodeKind = keyof typeof BLOCK_DEFINITIONS;
export declare const STRUCTURAL_KINDS: NodeKind[];
export interface BlockDefinition {
    label: string;
    example: string;
    childKinds: readonly NodeKind[];
    fields: readonly FieldDefinition[];
    requiresChild?: boolean;
    requiresContent?: boolean;
}
export declare function blockDefinition(kind: NodeKind): BlockDefinition;
export declare const STRUCTURAL_ID_RE: RegExp;
export declare function parseStructuralId(id: string): {
    duty: string;
    phase: string | undefined;
    subphase: string | undefined;
    mechanic: string | undefined;
    blockKind: string | undefined;
    block: string | undefined;
    group: string | undefined;
    solution: string | undefined;
    kind: "content" | "phase" | "desc" | "group" | "mechanic" | "solution" | "duty";
    parentId: string | undefined;
    phaseId: string | undefined;
} | undefined;
export declare function formatIndex(n: number): string;
export declare function compareStructuralIds(left: string, right: string): number;
export type ParsedId = NonNullable<ReturnType<typeof parseStructuralId>>;
/** 检查完整的内容块表。字段值和正文内容由调用方单独校验。 */
export declare function indexStructure(nodes: Readonly<Record<string, unknown>>): {
    parsedNodes: Map<string, {
        duty: string;
        phase: string | undefined;
        subphase: string | undefined;
        mechanic: string | undefined;
        blockKind: string | undefined;
        block: string | undefined;
        group: string | undefined;
        solution: string | undefined;
        kind: "content" | "phase" | "desc" | "group" | "mechanic" | "solution" | "duty";
        parentId: string | undefined;
        phaseId: string | undefined;
    }>;
    childrenIndex: Map<string, string[]>;
    issues: {
        id?: string;
        message: string;
    }[];
};
