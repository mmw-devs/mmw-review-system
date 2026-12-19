# 内容 PR 的 JSON 规范校验

作者把 Word 攻略转换成内容目录，目录里有 `strategy.json`、`assets/` 和 `guide.css`。内容目录通过 `content/*` 分支提交到 `lane/content` 的内容 PR；提交者既可以是人，也可以是按飞书成员身份代提交的机器人。CI 中的 `content-json-validation` 工作流负责在 PR 上指出内容目录不符合[攻略 JSON 规范](strategy-json-format.md)的位置和原因，提交 PR 的代理再依据这些信息修改格式。

## 什么时候运行，读什么

工作流监听 `lane/content` 的 `pull_request_target` 事件（打开、编辑、重新打开、推送新提交、从草稿转为可审核）。它签出触发工作流的可信修订（`github.workflow_sha`），只运行该修订里的 `.github/scripts/content-json-validation.js`，不执行 PR 分支里的脚本。校验插件通过 GitHub API 读取 PR 文件清单、当前提交的文件树和文件内容，因此不需要把待审分支检出到工作目录。

检查范围是这次 PR 改动到的攻略目录：从改动文件一路向上找到包含 `strategy.json` 的目录。对每个目录检查：

- `strategy.json` 的 JSON 语法、结构（`schema_version`、`tokens`、`assets`、`nodes` 等）以及错误字段的位置。
- `guide.css` 是否存在，以及正文、标题、引言、准备中使用到的样式类是否在 `guide.css` 中定义（缺少 `guide.css` 时只报告缺文件，不把未知样式类逐条归咎于作者）。
- 样式类引用的颜色、字号令牌是否存在。按[样式约定](strategy-json-format.md#独立样式库)检查 `guide.css` 中的变量引用，允许站点主题变量。直接写入十六进制、RGB 或 HSL 颜色值会报错。
- HTML 标签、属性、嵌套结构、链接地址、同页锚点是否合法。
- 图片引用的资源 ID 是否已在 `assets` 中登记，登记的资源是否至少被引用一次，以及资源表登记的文件是否真的在本次提交中。

不属于攻略目录的改动（例如 `content/README.md`）不会触发 JSON 校验；没有任何攻略目录受影响时，旧的校验评论会被移除。

## 校验结果写到哪里

不合规时，工作流会在 PR 上创建或更新一条由 `github-actions[bot]` 发布的评论。评论第一行是固定标记 `<!-- content-json-validation -->`，正文按攻略目录、文件分组，每条列出 JSON 路径（或 JSON 语法错误的行列）和原因。评论末尾明确提醒：只修改 JSON 的格式排版、字段格式、样式类名或资源引用，不要修改、移动、增删任何攻略文字内容；如果修复必须改文字，先向作者确认。

同一次结果也会写入 Actions 运行摘要，作为评论过长或评论被删除时的补充。旧报告通过同一标记识别；人工评论和其他机器人的评论不会被覆盖或删除。

校验结果同时通过提交状态（commit status）的 `content-json-validation` 上下文写回 PR 当前提交：

- `success`：没有发现规范问题，或本次 PR 没有需要校验的攻略目录。
- `failure`：存在规范问题，评论中列有明细。
- `error`：工作流自身无法可靠完成检查（例如无法读取完整文件清单或文件树），不会猜测通过或失败。

PR 已经关闭、不是从本仓库分支提交、触发事件对应的提交已不是当前提交，或校验期间 PR 已被更新/关闭时，这次结果不会写入评论或提交状态，避免把旧结果贴到新提交上。

工作流里的 job 名称是 `content-json-validation-worker`，只记录校验脚本的执行过程；`content-json-validation` 提交状态才是检查结论。结论为 `failure` 或 `error` 时不把 job 标为失败，避免同一提交上留下无法更新的失败检查运行，把已满足必需检查的 PR 降为 `UNSTABLE`。只有提交 SHA 缺失或提交状态本身无法写入时，工作流步骤才失败，表示执行故障。

## 代理提交者如何使用结果

提交内容 PR 的代理在收到 `content-json-validation` 的 `failure` 后，读取该 PR 上带 `<!-- content-json-validation -->` 标记的评论，按文件、JSON 路径和原因修改内容目录，提交到原分支并推送。推送会重新触发校验；只有格式、结构、样式类或资源引用问题时，代理才应自行修改，不得改动攻略正文、标题、图注、提示和链接文字。若问题必须改文字，停止修改并向作者确认。

仓库管理员可以按团队流程把 `content-json-validation` 加入 `lane/content` 的合并保护；仓库代码不负责修改分支保护或规则集。

## 本地开发

校验实现位于 `src/content/strategy-validation.ts`、`src/content/validate-html.ts`、`src/content/guide-css.ts` 和 `src/github/content-json-validation.ts`。`npm run build` 会先用 TypeScript 编译 `src/github/` 的其他入口，再用 esbuild 把新入口及其内容校验依赖打包成 `.github/scripts/content-json-validation.js`。生成文件必须与源码一起提交；`npm run check` 会检查构建后工作区是否仍然干净。
