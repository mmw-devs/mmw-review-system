# 攻略结构规范包

审核系统和攻略站都需要知道一个内容块能有哪些字段、归属哪个上级，以及同级内容块的阅读顺序。[结构定义](../src/content/strategy-structure.ts)提供这些规则。审核系统按定义生成运行时校验器和[规范中的归属树与字段表](strategy-json-format.md#各类内容块与归属)，攻略站使用同一份定义编译出的 [ES 模块和类型声明](../packages/strategy-structure/)。

## 使用固定版本

交付渠道是本仓库的 Git 提交。选定已经晋级到 `main` 的完整提交 SHA，取出该提交中 `packages/strategy-structure/` 下的 `package.json` 和 `strategy-structure`、`inline-syntax`、`table-layout` 三个模块各自的 `.js` 与 `.d.ts` 文件。这七个文件构成零运行时依赖的 npm 包。可用 Node.js 24 直接导入模块，也可从审核系统仓库根目录执行 `npm pack ./packages/strategy-structure`，将生成的压缩包安装到消费项目。无需在公共 npm 仓库发布。

下例假设七个文件放在消费项目的 `vendor/strategy-structure/` 中，`guide` 是解析后的攻略 JSON。

```js
import {
  STRATEGY_SCHEMA_VERSIONS, blockDefinition, indexStructure,
} from './vendor/strategy-structure/strategy-structure.js'

if (!STRATEGY_SCHEMA_VERSIONS.includes(guide.schema_version)) throw new Error('不支持该攻略版本')
const { parsedNodes, childrenIndex, issues } = indexStructure(guide.nodes)
if (issues.length) throw new Error(issues[0].message)
for (const [id, { kind, parentId }] of parsedNodes) {
  const { fields } = blockDefinition(kind)
  console.log(id, parentId, fields.filter(f => f.required), childrenIndex.get(id) ?? [])
}
```

`indexStructure` 接收内容块表，检查 ID、唯一副本、直接上级和必需的下级。副本须有阶段，每个阶段须有机制，每个机制须有至少一个原理块或解法块。每个上级的子块已按阅读顺序排列。单独处理 ID 可调用 `parseStructuralId` 和 `compareStructuralIds`。编号保留为字符串，阶段小编号与主编号分别比较。

字段声明中，`text` 要求可见文字，`string` 只要求字符串，`title` 和 `content` 分别表示 HTML 标题和正文。`enum` 列出允许值，`asset` 引用资源 ID，`httpUrl` 表示无账号密码的 HTTP(S) 链接。调用方仍需按声明检查字段值，解析 HTML 并核对实际文件。页面呈现角色、导航与路由由攻略站维护。

`inline-syntax.js` 提供[攻略特化语法](strategy-json-format.md#47-攻略特化语法)的共享校验和拆分函数。调用方按格式版本与 HTML 上下文选择文字节点，向 `parseInlineText(text, lookup, warn, onError)` 传入单个已解码节点的文字和按类别、键查找素材的函数，得到普通文字、转义字面量和各类标记。`warn` 和 `onError` 是可选的提醒与错误回调。默认遇到错误即抛出异常，审核系统传入 `onError` 以继续收集同一节点的其他错误。结构包不包含素材数据、HTML 解析器或站点样式。

`table-layout.js` 提供[表格排版](strategy-json-format.md#48-表格排版)校验。调用方先核对 HTML 标签、属性和单个合并跨度的取值。对 `1.3.0` 及以上正文，将解析后的片段树传给 `validateTableLayout(root)`，返回错误消息数组。节点使用 `nodeName`、`attrs` 和 `childNodes`，可直接传入 `parse5.parseFragment` 的结果。`TABLE_STYLE_CLASSES` 列出仅在新版正文允许的四个类，供调用方在旧版和标题中排除。

## 版本与升级

| 版本 | 含义 | 何时变更 |
| --- | --- | --- |
| 包的 `package.json` 中的 `version` | 下游使用的接口和规则版本 | 每次发布不同的包都递增。通常修复实现用补丁版本，兼容新增导出用次版本，不兼容接口或数据变化用主版本 |
| 攻略的 `schema_version` | 数据格式版本，`STRATEGY_SCHEMA_VERSION` 为当前版本，`STRATEGY_SCHEMA_VERSIONS` 列出兼容版本 | 仅数据契约变化时递增。读取时按声明的确切版本处理 |

`1.1.0`、`1.2.0`、`1.3.0` 和 `1.3.1` 共用五类内容块。升级前按[版本规则](strategy-json-format.md#1-整体结构)核对字面花括号、表格及对齐类。沿用旧版本号时保留对应版本的解析与校验行为。

从更早的结构升级时，先确定每段原理和每套解法所属的机制，再按[结构化 ID](strategy-json-format.md#2-结构化-id)重新编号。将注意事项放回对应正文中的 `<aside class="guide-note">`，同步更新文内链接、跨页锚点和时间轴绑定。逐项对照迁移前后的文字、图表、顺序和提示位置。

字段、枚举或内容块新增也可能让旧站点拒绝新稿件。删改字段、修改 ID 语法或改变阅读顺序同样需要评估已有攻略。凡会让旧读取方拒绝或误读新内容、或让旧稿件失效的变化，都按破坏性变更处理。变更格式前先安排旧稿迁移或过渡期的多版本读取，确认站点可读取后再交付新格式内容。

1. 在审核系统修改结构定义和回归样例，更新包版本。运行 `npm run build` 并检查生成文件的差异。只更新结构包和规范表时可运行 `npm run build:structure`。
2. 将源码、包、文档和 Actions 产物一起纳入开发 PR。运行 `npm run check` 核对生成结果，独立消费测试会在隔离目录中读取包和[五类内容块示例](examples/strategy.v1.3.1.json)。
3. 晋级后，站点按完整提交 SHA 同步包并核对文件摘要。检查新增内容块的呈现角色和页面字段绑定，运行站点回归与构建。回退时同时恢复旧包、对应的锁文件和页面映射，并确认现有攻略版本仍受支持。
