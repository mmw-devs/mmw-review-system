interface HtmlNode {
    nodeName: string;
    attrs?: readonly {
        name: string;
        value: string;
    }[];
    childNodes?: readonly HtmlNode[];
}
export declare const TABLE_STYLE_CLASSES: readonly string[];
/** 校验单个正文片段中的表格和排版类，表、行、列按阅读顺序从 1 开始。 */
export declare function validateTableLayout(root: HtmlNode): string[];
export {};
