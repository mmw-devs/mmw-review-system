# 内容 PR 的 JSON 规范校验

作者把 Word 攻略转换成内容目录，目录里有 `strategy.json` 和 `assets/`。内容目录通过 `content/*` 分支提交到 `lane/content` 的内容 PR；提交者既可以是人，也可以是按飞书成员身份代提交的机器人。CI 中的 `content-json-validation` 工作流负责在 PR 上指出内容目录不符合[攻略 JSON 规范](strategy-json-format.md)的位置和原因，提交 PR 的代理再依据这些信息修改格式。正文 CSS 由攻略站样式库维护，内容目录不包含 CSS 文件。

## 什么时候运行，读什么

工作流监听 `lane/content` 的 `pull_request_target` 事件（打开、编辑、重新打开、推送新提交、从草稿转为可审核）。`pull_request_target` 使用默认分支 `main` 上的工作流定义，工作流文件只保存在 `main`，`lane/content` 只保存 `content/` 下的内容文件。它签出触发工作流的可信修订（`github.workflow_sha`），只运行该修订里的 `.github/scripts/content-json-validation.js`，不执行 PR 分支里的脚本。校验插件通过 GitHub API 读取 PR 文件清单、当前提交的文件树和文件内容，因此不需要把待审分支检出到工作目录。

检查范围是这次 PR 改动到的攻略目录：从改动文件一路向上找到包含 `strategy.json` 的目录。对每个目录检查：

- `strategy.json` 的 JSON 语法、版本、字段及[各类内容块与归属](strategy-json-format.md#各类内容块与归属)。检查结构 ID、直接上级和必需的下级是否完整。
- `1.2.0` 和 `1.3.0` 正文中的[攻略标记](strategy-json-format.md#47-攻略特化语法)是否完整，参数是否有效，对应的公共素材能否使用。`1.1.0` 中的花括号按原文保留。
- `1.3.0` 正文的[表格排版](strategy-json-format.md#48-表格排版)是否符合网格、合并、紧凑列和样式使用规则。网格错误会在正文字段内指出表序号及相关行列。
- 正文中的[高亮提示](strategy-json-format.md#44-常见正文怎样表达)是否使用 `<aside class="guide-note">`，是否出现提示嵌套或在其他标签上使用 `guide-note`。
- 正文、标题、引言、准备中使用到的样式类是否符合攻略站样式库契约，图片尺寸类是否按固定格式书写。
- 样式类引用的颜色、字号令牌是否存在。
- HTML 标签、属性、嵌套结构、链接地址、同页锚点是否合法。
- 图片引用的资源 ID 是否已在 `assets` 中登记，登记的资源是否至少被引用一次，以及资源表登记的文件是否真的在本次提交中。

工作流还会检查上述目录及其子目录中是否留有 CSS 文件。即使在攻略目录外，向 `content/` 新增或移入 CSS 文件也会报错。检查以最新提交的文件树为准，可以正常删除旧版 `guide.css`。普通说明文件（例如 `content/README.md`）不会触发 JSON 校验。

## 核对公共素材

内容校验与攻略站使用同版 `@mmw-devs/xivstrat-reference`。校验脚本在构建时打包素材索引，投稿人无需提交公共图标。引用缺失、类别不符、记录已退役或缺少必要名称会导致校验失败。有效记录只有占位图时，Actions 输出警告，保留引用并由站点显示名称，这项警告不阻塞提交。

例如 `{job:tank}` 的键表示职能，须按原意核对是否应写成 `{role:tank}`。`{role:tank:H1}` 的角标与分工是否相符则由内容审核判断。攻略站的独立可选时间轴不在本工作流的校验范围内。

## 更新攻略站样式清单

转换器和内容 PR 都使用[锁定的站点清单](../src/content/guide-styles.lock.json)。校验脚本构建时会内嵌这份清单。投稿和审核无需下载站点文件，提交者也不能通过附带 CSS 或类名表自行增加允许的样式。

开发者使用已登录的 GitHub CLI 同步[攻略站导出的清单](https://github.com/mmw-devs/xivstrat-site/blob/main/contracts/guide-styles.json)。只改颜色、间距等外观且清单没有变化时，审核系统无需更新。

1. 运行 `npm run sync:styles` 读取站点 `main` 的当前提交。两仓联合开发时可用 `npm run sync:styles -- <站点完整提交 SHA>` 指定已推送的站点版本。脚本校验清单格式后写入站点提交号和数据。
2. 运行 `npm run check:styles` 核对锁定版本。运行 `npm run build`，将清单及重新生成的 Actions 入口一起暂存，再运行 `npm run check`。通过开发 PR 提交这些变更。
3. 新增类时先合入攻略站。删除或改名时，要等转换器和已有攻略迁移完成后再移除旧类。

`guide-styles` 在相关开发 PR 上核对锁定的站点提交。每日及手动运行时还会执行 `npm run check:styles -- --latest`，按清单内容比较站点主分支。发现差异会报告失败，由开发者核对和同步。

## 校验结果写到哪里

不合规时，工作流会在 PR 上创建或更新一条由 `github-actions[bot]` 发布的评论。评论第一行是固定标记 `<!-- content-json-validation -->`，正文按攻略目录、文件分组。JSON 问题会标出字段路径或语法错误的行列，误提交的 CSS 会标出文件路径。评论末尾提醒提交者只修正格式、样式类名和资源引用，移除误提交的 CSS。修复必须改动攻略文字时，先向作者确认。

同一次结果也会写入 Actions 运行摘要，作为评论过长或评论被删除时的补充。旧报告通过同一标记识别；人工评论和其他机器人的评论不会被覆盖或删除。

校验结果同时通过提交状态（commit status）的 `content-json-validation` 上下文写回 PR 当前提交：

- `success`：没有发现规范问题，或本次 PR 没有需要校验的攻略目录。
- `failure`：存在规范问题，评论中列有明细。
- `error`：工作流自身无法可靠完成检查（例如无法读取完整文件清单或文件树），不会猜测通过或失败。

PR 已经关闭、不是从本仓库分支提交、触发事件对应的提交已不是当前提交，或校验期间 PR 已被更新/关闭时，这次结果不会写入评论或提交状态，避免把旧结果贴到新提交上。

工作流里的 job 名称是 `content-json-validation-worker`，只记录校验脚本的执行过程；`content-json-validation` 提交状态才是检查结论。结论为 `failure` 或 `error` 时不把 job 标为失败，避免同一提交上留下无法更新的失败检查运行，把已满足必需检查的 PR 降为 `UNSTABLE`。只有提交 SHA 缺失或提交状态本身无法写入时，工作流步骤才失败，表示执行故障。

## 代理提交者如何使用结果

提交内容 PR 的代理在收到 `content-json-validation` 的 `failure` 后，读取该 PR 上带 `<!-- content-json-validation -->` 标记的评论，按文件、JSON 路径和原因修改内容目录，提交到原分支并推送。推送会重新触发校验。代理可以修正格式、结构、样式类和资源引用，移除误提交的 CSS，不得改动攻略正文、标题、图注、提示和链接文字。若问题必须改文字，停止修改并向作者确认。

仓库管理员可以按团队流程把 `content-json-validation` 加入 `lane/content` 的合并保护；仓库代码不负责修改分支保护或规则集。

## 本地开发

校验实现位于 `src/content/strategy-validation.ts`、`src/content/validate-html.ts`、`src/content/inline-syntax.ts`、`src/content/style-contract.ts` 和 `src/github/content-json-validation.ts`。`npm run build` 会先用 TypeScript 编译 `src/github/` 的其他入口，再用 esbuild 把新入口及其内容校验依赖打包成 `.github/scripts/content-json-validation.js`。生成文件必须与源码一起提交；`npm run check` 会检查构建后工作区是否仍然干净。
