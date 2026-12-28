# MMW 攻略审核系统

MMW 攻略组使用这个仓库把飞书导出的 Word 攻略转换为 JSON，并在 GitHub Pull Request 中审核。独立攻略站负责将审核通过的内容编译成 Astro 页面并发布。旧版飞书 H5 应用已归档到 [mmw-review-system-archive](https://github.com/mmw-devs/mmw-review-system-archive)。本仓库从零开始重构，不继承旧实现的代码、文档和部署配置。

## 项目定位

本系统仅服务组内作者与审核人员。作者在飞书撰写攻略，转换器自动处理能确定归属的结构问题，记录需要核对的位置。审核人员判断攻略内容是否正确、原文含义是否保留。

## 项目目标

把审核通过的 JSON 和图片保存在 `content/`，先由人工交给攻略站，后续再通过跨仓库事件触发交付。内容校验由本仓库的 GitHub Actions 执行，审核入口保留在 GitHub PR。

## 当前状态

仓库已实现分支与看板治理、投稿资格检查、内容 PR 审核门禁、内容 PR 的 JSON 规范校验和 Word 转 JSON。内容 PR 可以经 mmw-tools 插件由机器人以飞书成员身份提交，审核结果写入 PR 并由 `review-gate` 检查；`content-json-validation` 会在 PR 评论中列出 JSON、样式类和资源文件的不合规位置与原因，供提交代理修正格式。转换器支持单篇和分卷，当前优先使用分卷，生成待审核的 JSON、图片和问题清单，可通过[本地转换](#本地转换-word-攻略)运行。正文 CSS 由独立攻略站的样式库维护，审核系统不生成 CSS 文件。

内容校验接受 `1.1.0`、`1.2.0`、`1.3.0` 和 `1.3.1`。新版支持[独立首页和逐行宏](docs/strategy-json-format.md#71-独立副本首页)。`1.3.0` 增加[正文表格排版](docs/strategy-json-format.md#48-表格排版)规则。Word 转换器输出 `1.3.1`，在正文中将能识别的[职能缩写](docs/document-to-json-parsing-rules.md#职能缩写)转换为[攻略标记](docs/strategy-json-format.md#47-攻略特化语法)。作者可以继续在 Word 中写 `MT`、`H1`、`D3`，无需手写标记。

目标流程中，作者在本地完成转换，只提交由 `strategy.json` 和 `assets/` 组成的内容目录；`conversion.json` 是转换清单，不随内容提交。攻略 JSON 使用样式类和令牌引用正文样式，具体 CSS 由攻略站样式库在页面构建时生成。免安装本地工具尚未实现，Word 原稿不提交到内容分支。站点渲染和发布由独立攻略站负责。

## 目标流程

[系统设计](docs/system-design.md)说明从导出 Word 到攻略站发布的完整目标流程。内容和开发改动分别进入对应的集成分支：`lane/dev` 保存全部工程文件，`lane/content` 只保存 `content/` 下的内容文件；`promote-main` 对 `lane/dev` 做整分支合并，对 `lane/content` 只把 `content/` 目录同步到 `main`。分支、投稿资格、审核与合并要求见[Issue、PR 与审核规范](docs/board-card-spec.md)。[投稿资格检查与分支清理的实现说明](docs/branch-permissions.md)介绍自动检查和 GitHub 分支保护各自的职责。

## 仓库结构

| 路径 | 说明 |
| --- | --- |
| `content/` | 审核通过的攻略 JSON 及图片资源；当前为占位说明 |
| `src/github/` | 分支策略、审核门禁、分支清理和看板同步 |
| `src/content/` | 攻略数据运行时校验、内容块定义、正文标记和结构 ID 解析与排序 |
| `packages/strategy-structure/` | [攻略结构规范包](docs/strategy-structure.md)，供攻略站按固定版本读取 |
| `src/word-to-json/` | 解析 DOCX、转换攻略内容、检查完整性并写入候选包 |
| `config/word/` | 默认解析配置和按副本指定的标题归属规则 |
| `tests/` | GitHub Actions 自动化、内容契约与 Word 转换的离线回归 |
| `.github/workflows/` | 分支、审核、看板、内容校验和[攻略站样式清单核对](docs/content-json-validation.md#更新攻略站样式清单) |
| `.github/scripts/` | `src/github/` 编译出的 Actions 入口；由 `npm run build` 生成，不要手改 |
| `.github/ISSUE_TEMPLATE/` | 开发、内容、基础设施三类 Issue 表单；关闭空白 Issue |
| `.github/pull_request_template.md` | PR 描述的预填文本 |
| `.github/CODEOWNERS` | 内容目录归 `review-team`，其余归 `dev-team` |
| `docs/board-card-spec.md` | Issue、PR 与审核规范；协作规则的唯一来源 |
| `docs/branch-permissions.md` | 投稿资格检查与分支清理的实现说明 |
| `docs/content-json-validation.md` | 内容 PR 的 JSON 规范校验与代理修正流程 |
| `docs/` | 其余长期有效的客观项目文档；禁止放临时日志或进度报告 |
| `privacy/` | 开发者本地隐私信息，Git 忽略；不随仓库分发 |
| `AGENTS.md` | 人类与自动化代理的操作边界 |

## 看板

- 项目：[mmw-review-system 看板](https://github.com/orgs/mmw-devs/projects/5)。它是组织所有的 Project，通过 `repositoryId` 链接到本仓库；GitHub 没有仓库所有的 Projects v2。
- 看板 item 是本仓库 Issue 或 PR 的引用，不是独立于它们的对象。字段和状态流转见 [Issue、PR 与审核规范](docs/board-card-spec.md) 第 8 节。
- `project-sync` 自动把 Issue 和 PR 加入看板，并按事件设置 Status、Area、Lane；Kind、Priority、Size 需要人工填写。

## 本地开发

转换器和 GitHub Actions 自动化使用 TypeScript，目标运行时是 Node.js 24。以下命令安装开发依赖，执行类型检查、离线回归、构建和产物一致性检查。

```text
npm ci
npm run check
```

`npm run build` 生成攻略结构规范包、[攻略 JSON 规范](docs/strategy-json-format.md)中的归属树、字段表和 ID 正则，以及 `.github/scripts/` 中的 Actions 入口。内容 JSON 校验入口会连同依赖打包为 `.github/scripts/content-json-validation.js`。请把生成文件与源码一起提交。`npm run check` 会在重新构建后用 Git 检查这些文件是否一致。

离线测试覆盖投稿策略、标题与描述校验、故障处理、分支清理、Word 解析、原文完整性和候选包交付。真实账号权限和线上投稿仍需在 GitHub 验证。

不要执行旧仓库的 `npm start`、`npm test`、转换 CLI 或部署脚本——它们不属于这个仓库。

### 本地转换 Word 攻略

准备完整的 Word 攻略和 UTF-8 编码的 `submission.json`。最小元信息为 `{"duty":"demo","name":"示例副本"}`。副本短 ID 使用小写字母、数字和分隔用的下划线。文档标题从 Word 读取。建议用一级标题标记阶段（如「P1」），二级标题标记机制，再在机制下写原理和解法。高亮提示放在相关段落或步骤旁。

```text
npm run convert:word -- --input guide.docx --metadata submission.json --out result
```

分卷时，将概述和全部阶段放入一个只含这些文件的目录，改用 `--volumes`。也可对每个文件重复传入 `--input`。文件命名和分卷边界见[解析规则](docs/document-to-json-parsing-rules.md#1-输入)。

```text
npm run convert:word -- --volumes guide --metadata submission.json --config config/word/default.json --out result
```

默认读取 Word 的「标题」或 Title 样式。若模板明确规定首个非空普通文本段落就是文档标题，增加 `--config config.json`，文件内容为 `{"title":"first-text"}`。配置由运行者提供，可按需增加以下字段。

| 字段 | 示例及用途 |
| --- | --- |
| `headings` | `{"自定义机制":2}` 将段落样式名或 ID 映射到标题级别 |
| `headingRules` | `[{"phase":"3","title":"P3 补充原文","role":"continue-phase"},{"phase":"4","title":"P4 流程处理图","role":"shared-summary"}]` 按阶段和完整标题指定已核对的归属 |
| `codeStyles` | `["Code","Macro","代码","宏"]` 指定代码段落或行内代码的样式名、ID。这些内容保留原文 |
| `routes` | `{"demo-p1":"/demo/p1"}` 为跨页书签提供目标页路径 |
| `attachments` | `{"cover":"images/cover.png"}` 供元信息中的 `"banner":"cover"` 引用，相对路径基于配置文件目录 |

`continue-phase` 将同一阶段内再次出现的指定阶段标题作为新的机制标题，保留前一部分内容并继续编号。`shared-summary` 结束当前解法，把共用的总结标题和图文放入同一机制的独立原理块。配置仅用于已确认的标题，匹配时忽略空白并统一全半角。未匹配的配置、其他重复的独立阶段和归属不明的流程图仍会报错。

转换后可在 `conversion.json` 的 `sources[].replacements` 中对照原词、位置和生成的标记。遇到 `I_ROLE_AMBIGUOUS` 或 `I_ROLE_FORMAT` 时，按提示核对标点和职能的含义，或检查同一缩写是否混用了不同格式。这两种情况都保留原文，允许生成候选包。

遇到字节完全相同的图片，终端逐组列出 `I_REUSE` 提醒和每处位置，包含 Word 包内文件名、所在章节及表格位置。图号按正文出现顺序从 1 开始，包含表格内图片，封面单列。每组只保存一份图片文件，各处图文、替代文字和显示尺寸分别保留。可用提醒中的资源 ID 在 `conversion.json` 中查找图片文件与全部来源路径。重复图片不阻塞转换。

输出目录必须尚不存在，且上级目录已存在。成功时写入 `strategy.json`、`assets/` 与最后生成的 `conversion.json`。转换清单记录输入和文件摘要、来源位置、问题、工具版本及所用站点样式清单版本，留在本地。提交内容时只使用 `strategy.json` 和 `assets/`。旧版目录请移除 `guide.css`，正文外观由攻略站生成。

退出码 `0` 表示通过本地检查，`2` 表示候选包存在待核对的外观差异，`1` 表示失败。普通删除线和归属明确的标题偏差仅提示检查。未处理修订、归属不明、嵌入工作簿、浮动图形、标题自动编号等无法完整映射的内容会阻止交付。失败时请根据终端中的位置和问题码修正原文，勿使用缺少完整清单的目录。转换不会自行提交、合并或发布。

## 隐私

`privacy/` 是本地目录，用于存放开发者的隐私信息，例如个人访问令牌、本地环境值、个人备注、临时截图或日志。它已被 `.gitignore` 忽略，不会提交，也不会随 clone 出现。

处理规则见 [AGENTS.md](AGENTS.md) 第 4 节。

## 文档

- [系统设计](docs/system-design.md)说明转换、人工审核与攻略站发布的职责。
- [文档解析规则](docs/document-to-json-parsing-rules.md)说明 Word 标题、正文和图片如何归入攻略。
- [攻略 JSON 规范](docs/strategy-json-format.md)定义字段和引用规则，可参照 [1.3.1 完整示例](docs/examples/strategy.v1.3.1.json)阅读。已有内容升级时请先核对[结构和引用的迁移要求](docs/strategy-structure.md#版本与升级)。
- [Issue、PR 与审核规范](docs/board-card-spec.md)：分支、路径、团队、标题、描述、Issue 必填项、审核与合并、看板字段与状态
- [投稿资格检查与分支清理的实现说明](docs/branch-permissions.md)：检查怎么运行、凭证、竞态边界、CI 与 GitHub 的职责
- [内容 PR 的 JSON 规范校验](docs/content-json-validation.md)：校验范围、评论与提交状态、提交代理如何按报告修正格式
- [AGENTS.md](AGENTS.md)：项目边界、隐私处理和代理规则
- [旧仓库归档](https://github.com/mmw-devs/mmw-review-system-archive)：飞书 H5 旧实现和旧文档，仅作历史参考
