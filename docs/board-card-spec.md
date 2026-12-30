# Issue、PR 与审核规范

本仓库的协作对象只有三类：Issue（一个工作项的范围与验收标准）、Pull Request（一次实际变更，下文叫 PR）、看板卡片（GitHub Project 里对某个 Issue 或 PR 的引用，本身不保存内容）。团队成员和 GitHub Actions 里的自动化共同推进它们。一次改动通常这样流动：先有 Issue，或者直接开 PR；在短分支上提交；PR 通过 `branch-policy` 检查；目标团队的另一名成员审核并合并进集成分支（`lane/dev` 或 `lane/content`）；promotion bot 再把它推进 `main`。

本文是这些规则的唯一来源：分支、路径、团队、标题与提交信息、描述、Issue 必填项、审核与合并、状态流转和看板字段只在这里定义。其他文件只引用本文，不重复规则：

| 文件 | 它的职责 |
| --- | --- |
| `README.md` | 项目定位、当前能力和操作步骤 |
| `AGENTS.md` | 人类与自动化代理的操作边界 |
| `.github/pull_request_template.md`、`.github/ISSUE_TEMPLATE/` | 按本文第 5、6 节预填的模板与表单 |
| `docs/branch-permissions.md` | `branch-policy`、`review-gate` 与 `branch-cleanup` 的实现说明 |
| `docs/content-json-validation.md` | 内容 PR 的 JSON 规范校验与提交代理修正流程 |
| `src/github/branch-policy.ts` | 投稿资格、分支、路径和 PR 格式检查 |
| `src/github/review-gate.ts` | 内容 PR 的审核门禁（人工 PR 与机器人 PR） |
| `src/github/bot-identity.ts` | 机器人内容 PR 的飞书提交人标识与提交尾注校验 |

## 1. 规则由谁执行

| 标记 | 谁执行 | 违反或触发时 |
| --- | --- | --- |
| 机器强制 | `branch-policy`、`review-gate` 检查 | 检查失败，或 PR 被关闭 |
| 机器提示 | `branch-policy` 检查 | 只在 PR 上留格式建议，不阻塞 |
| 平台强制 | GitHub 分支保护、ruleset、`.github/CODEOWNERS` | GitHub 拒绝推送或合并 |
| 约定 | 没有自动检查 | 靠审核人指出 |
| 自动化 | GitHub Actions workflow | 按本文执行，配置以 workflow 文件为准 |

本文每条规则后面标出它属于哪一层。机器强制与机器提示规则的取值以 `src/github/branch-policy.ts` 的常量为准；平台强制规则的开关状态以 GitHub 为准，本文不记录。

## 2. 分支与路径

长期分支：

| 分支 | 用途 | 谁可以合并 |
| --- | --- | --- |
| `main` | 稳定合集 | 只有 promotion bot |
| `lane/dev` | 开发集成分支，保存全部工程文件 | `dev-team` |
| `lane/content` | 内容集成分支，只保存 `content/` 下的内容文件 | `review-team` |

长期分支统一放在 `lane/` 下，`main` 是唯一的主干；短分支按改动类型加前缀，这样两者不会混淆。

内容分支与工程文件分开保存（约定）：`lane/content` 只包含 `content/` 下的内容文件，不包含 `.github/`、`src/`、`docs/` 等工程文件；工程文件只经 `lane/dev` 合并进 `main`。内容 PR 使用的 `pull_request_target` 工作流定义来自默认分支 `main`，不依赖 `lane/content` 里的文件。`promote-main` 对 `lane/dev` 做整分支合并，对 `lane/content` 只把 `content/` 目录同步进 `main`，不会把内容分支上的其他文件带入 `main`。

短分支与 PR（机器强制）：

- 内容 PR：从 `lane/content` 切出，分支名以 `content/` 开头，目标分支是 `lane/content`，只能修改 `content/` 下的文件。
- 开发 PR：从 `lane/dev` 切出，分支名以 `feat/`、`fix/`、`chore/` 或 `agent/` 开头，目标分支是 `lane/dev`，不能修改 `content/` 下的文件。
- 文件的新增、修改、删除都受路径边界约束；重命名同时检查原路径和新路径，不能靠搬走文件绕过。
- 其他分支名、错误的目标分支、越界改动：`branch-policy` 拒绝并关闭 PR。
- fork PR 直接关闭，包括团队成员从 fork 提出的 PR；不自动修改目标分支。
- `main` 不接受人工 PR，也不接受直接推送（平台强制）。

改动分类（约定）：

- 内容类：攻略 JSON 和图片资源放在 `content/` 下。正文样式类写在 JSON 中，CSS 由攻略站维护。
- 开发类：`src/`、`tests/`、`schemas/`、`docs/`、`.github/` 和根目录配置。
- 一个 PR 只能属于一类。需要同时改两类时，拆成两个 PR 并互相链接；内容项需要改格式契约时，另开开发工作项。

合并后的分支清理（自动化）：

- GitHub 在合并后自动删除来源短分支。
- `branch-cleanup` 定时清理过期短分支，只处理上面列出的短分支前缀；过期天数和手动触发时的预览行为以 `.github/workflows/branch-cleanup.yml` 为准。

## 3. 团队、投稿资格与合并资格

两个团队各管一类 PR：`dev-team` 管开发 PR，`review-team` 管内容 PR。投稿资格和合并资格分开：有仓库 Write 权限可以向短分支上传文件，不代表能写入受保护的集成分支，也不代表能合并 PR。

| 身份 | 提交开发 PR | 提交内容 PR | 审核并合并开发 PR | 审核并合并内容 PR |
| --- | --- | --- | --- | --- |
| 仅 `dev-team` | 可以 | 可以 | 可以，仍需非作者批准 | 不可以 |
| 仅 `review-team` | 可以 | 可以 | 不可以 | 可以，仍需非作者批准 |
| 同时属于两个团队 | 可以 | 可以 | 可以，仍需非作者批准 | 可以，仍需非作者批准 |
| 不属于两个团队，即使有仓库 Write 权限 | 不通过投稿检查 | 不通过投稿检查 | 不可以 | 不可以 |

- 投稿资格（机器强制）：`dev-team` 或 `review-team` 任一有效成员可以提交两类 PR。团队里的 maintainer 和普通成员规则相同；待接受的邀请不算有效成员；管理员、机器人和自动化不会因为身份名称或仓库 Write 权限自动获得投稿资格。唯一允许的应用是 `mmw-tools-app` 机器人，且只允许它提交内容 PR（`content/*` → `lane/content`）；它不查询团队身份，改为校验飞书提交人标识和每个普通提交的身份尾注。
- 身份按 PR 作者的数字用户 ID 判断；重跑检查、追加提交、修改 PR 的人不替代作者（机器强制）。
- 身份查询失败（缺凭证、权限不足、限流、超时等）时，检查失败并保留 PR，不能当成退组（机器强制）。
- 合并资格（平台强制）：只有目标分支对应的团队可以审核并合并。
- 两个团队都不应拥有仓库 Admin 权限（约定）：管理员可以绕过受保护分支的限制。

## 4. 标题与提交信息

本项目采用 [Conventional Commits 1.0.0](https://www.conventionalcommits.org/zh-hans/v1.0.0/) 约定：英文类型前缀配中文描述，便于检索、评审和后续自动生成变更说明。

### Issue 与 PR 标题

PR 标题由 `branch-policy` 执行**机器提示**（不阻塞）；Issue 标题为**约定**。统一写成：

- `<type>(<scope>): <中文描述>`
- `<type>: <中文描述>`
- 破坏性变更：`<type>(<scope>)!: <中文描述>` 或 `<type>!: <中文描述>`

允许的 `<type>`（以 `src/github/branch-policy.ts` 的 `CONVENTIONAL_TYPES` 常量为准）：

| 适用范围 | 类型 | 含义 |
| --- | --- | --- |
| 开发类（`lane/dev`） | `feat` | 新增功能或能力 |
| 开发类（`lane/dev`） | `fix` | 修复缺陷或错误 |
| 开发类（`lane/dev`） | `docs` | 文档变更（长期有效说明） |
| 开发类（`lane/dev`） | `refactor` | 重构（不改变外部行为） |
| 开发类（`lane/dev`） | `test` | 新增或调整测试 |
| 开发类（`lane/dev`） | `ci` | GitHub Actions、工作流或 CI 检查变更 |
| 开发类（`lane/dev`） | `build` | 构建脚本、打包配置或依赖变更 |
| 开发类（`lane/dev`） | `perf` | 性能优化 |
| 开发类（`lane/dev`） | `style` | 格式、空白等不影响语义的调整 |
| 开发类（`lane/dev`） | `chore` | 维护、清理、治理、流程或基础设施杂项 |
| 开发类（`lane/dev`） | `revert` | 回滚既有提交 |
| 内容类（`lane/content`） | `content` | 攻略 JSON 与图片资源的新增、修订或下架 |

`promote` 保留给 `promote-main` 机器人自动晋级提交使用，人工与投稿代理不使用。

格式与语义要求：

- **分隔符**：`<type>`（及可选 `(<scope>)`、`!`）后必须使用**英文半角冒号加一个半角空格**（`: `），禁止使用中文全角冒号（`：`）或省略空格。
- **`<scope>`（可选）**：用英文半角圆括号 `(...)` 包裹，不含空白、括号和冒号，最多 30 个字符；建议填写模块、目录、工作流名或副本短 ID（如 `word-to-json`、`branch-policy`、`infra`、`m5s`），也可使用简洁中文名词。
- **`!`（可选）**：涉及破坏性变更时在冒号前加英文叹号 `!`，并在正文或尾注补充 `BREAKING CHANGE:` 说明迁移影响。
- **`<中文描述>`**：使用中文；代码标识符、分支名、文件名、版本或副本 ID 可以保留英文。一个标题只写一个可验收的结果（动词 + 对象），末尾不加句号。
- 不写"优化一下""看一下""处理问题""fix bug""update"这类没有对象、无法检索的标题。
- 标题以变更对象和行为为主；日期和紧急程度放在正文或 Priority。
- PR 标题与它要解决的 Issue 保持同一主题。
- 标题是 Issue 或 PR 本身的标题，不是看板字段；改标题要改 Issue 或 PR 本身。

正例：

- 开发类：`feat(word-to-json): 支持识别段前留白样式`、`fix(branch-policy): 修正重命名路径边界判断`、`docs(spec): 补充 Conventional Commits 标题规范`、`ci(promote): 仅从 lane/content 同步 content 目录`、`chore(infra): 调整过期分支清理周期`、`feat(schema)!: 调整攻略 JSON 顶层字段结构`
- 内容类：`content(m5s): 新增 M5S 攻略`、`content(m5s): 修订 P2 站位图说明`、`content: 下架过期活动攻略`

`branch-policy` 只检查 PR 标题的外形（小写类型、可选作用域、可选 `!`、英文半角 `: ` 与非空描述，正则见 `src/github/branch-policy.ts` 的 `CONVENTIONAL_TYPES` 与 `TITLE_PATTERN`）、120 字符长度建议，以及开发/内容 lane 与 `content` 前缀是否一致；Issue 标题与语义要求靠审核人判断。

### 提交信息（Commit Message）

普通非合并提交的首行遵循与 PR 标题一致的 Conventional Commits 1.0.0 格式：`<type>[optional (<scope>)][optional !]: <中文描述>`（英文半角 `: `），作为**约定**，不新增阻塞检查。

- 需要补充背景或取舍时，在首行后空一行写中文正文。
- 破坏性变更在尾注写 `BREAKING CHANGE: <说明>`；关联 Issue 可写 `Closes #<编号>` 或 `Refs #<编号>`。
- 合并提交与 `promote-main` 自动生成的 `promote: ...` 提交不受人工提交类型约束。
- 机器人（`mmw-tools-app[bot]`）提交的内容 PR，每个非合并提交仍必须携带 `Feishu-Member-Id: <id>` 与 `Feishu-Member-Name: <name>` 尾注（标准 git trailer 格式，与 Conventional Commits footer 兼容；**机器强制**，详见第 3 节与 [投稿资格检查与分支清理的实现说明](branch-permissions.md)）。

## 5. Issue

Issue 用于需要先对齐范围、或要跨多个 PR 完成的工作。创建时使用 `.github/ISSUE_TEMPLATE/` 下对应的表单（开发、内容、基础设施），不用空白 Issue（约定）；表单的必填项由 GitHub 在创建时强制。

表单必须包含的必填项：

- 开发 Issue：区域、背景 / 问题、目标结果、范围与非目标、验收标准、验证方式、依赖与风险。
- 内容 Issue：内容主题和目标读者、作品与版本、变更类型、目标文件路径、变更说明、来源与授权、审核要点。
- 基础设施 Issue：变更对象、现状、期望结果、风险与回滚、涉及权限。

工作项与 PR 的关系（约定）：

- 一个工作项通常由一个 Issue 加一个 PR 组成；小改动可以只有 PR，在描述里写清背景、改动、验证和风险。
- 完整解决 Issue 时在 PR 描述里写 `Closes #<编号>`；只完成一部分时写 `Refs #<编号>`，避免提前关闭尚未完成的工作。
- 一个 PR 有明确可验收的范围；不相关的变更拆开。同一工作项可以由多个范围清楚的 PR 完成。

Issue 生命周期（约定）：

- 进入"进行中"之前要有负责人和至少一条可验证的验收标准。区域、类型、优先级、规模等字段可以随后补齐，不因元数据缺失阻止开始工作。
- 正常完成：关闭并标"已完成"。不再计划做：关闭并写明原因，状态由负责人手工改为"阻塞"或从看板移除。重新打开：回到"待处理"。
- Issue 不是聊天记录、运行日志或进度报告；这些放 PR、Actions 日志或本地 `privacy/`。

## 6. PR

PR 必须满足（机器强制）：

- 分支名、目标分支、改动路径符合第 2 节。
- 作者有第 3 节的投稿资格。
- 内容 PR 描述须包含独立的 `## 来源与授权` 标题。缺少标题时检查失败并保留 PR。作者在该节说明内容来源和分发授权，自产内容注明自产。审核人核实说明，程序只检查标题。

PR 描述的推荐结构（机器提示）：`## 关联 Issue`、`## 改了什么`、`## 为什么`、`## 验证`、`## 风险与回滚`；内容 PR 另加 `## 来源与授权`。小改动可以用一两段说明，不必保留所有章节。预填文本在 `.github/pull_request_template.md`。

其他约定：

- PR 的标题描述、正文和讨论使用中文；Conventional Commits 的英文类型前缀、可选英文作用域，以及代码、命令、日志、文件路径和标识符保留英文。
- 不提交密钥、令牌、生产地址、个人隐私数据。
- 不提交带时效性的临时文档、运行日志、调试记录、一次性排查笔记、按日期命名的进度报告、会议速记、生成的报告或截图。
- `docs/` 只放长期有效、客观、能脱离某次会话独立成立的文档；临时信息放在 PR 描述或评论、Issue、Actions 日志或本地 `privacy/`。无法判断是否长期有效时先不提交，在 PR 里说明。
- 改变了行为的改动，在描述里说明文档是否需要更新。
- 内容文件须符合对应的格式约定。攻略 JSON 的字段与引用规则见[攻略 JSON 规范](strategy-json-format.md)。内容 PR 的 JSON、样式引用与资源文件由 `content-json-validation` 自动校验并发布问题明细，见[内容 PR 的 JSON 规范校验](content-json-validation.md)。攻略文字内容是否准确仍由审核人核对。

## 7. 审核与合并

谁批准（平台强制 / 机器强制）：

- 开发 PR：`dev-team` 至少一名非作者成员批准，并通过 code owner review（平台强制）。
- 人工提交的内容 PR：`review-team` 至少一名非作者成员批准，并通过 code owner review（平台强制）。
- 机器人（`mmw-tools-app[bot]`）提交的内容 PR：必须通过 `review-gate` 检查（机器强制）。审核由提交人之外的成员通过 mmw-tools 的 `pr_review` 写入，记录包含飞书成员 ID、结论和当前提交 SHA；当前提交至少有一条批准且没有请求修改才算通过。提交新提交后旧审核失效。
- 作者不能批准自己的 PR；不能靠临时降低 required review 绕过，除非是仓库管理员记录的 bootstrap 例外。

审核过程（约定）：

- 评审的第一条必须写明本次按哪类投稿审（内容投稿或开发投稿），依据是 PR 的目标分支；没写明的评审视为未审。
- 审核意见必须在 PR 里解决；口头同意不算。
- `branch-policy` 失败时按检查提示处理。分支或路径不符合要求时按第 2 节修正。缺少「来源与授权」时在原 PR 补全该节。团队身份查询异常时，待查询恢复后重跑检查。不得修改工作流绕过检查。
- `content-json-validation` 失败时，由提交者或提交代理按 PR 评论中的位置和原因修正格式、字段、样式类名或资源引用，再推送到原分支；不得修改、移动、增删任何攻略文字内容。修复必须改文字时先向作者确认。该检查不替代人工内容审核。
- 内容 Issue 的"审核要点"（事实准确、格式符合要求、无隐私或敏感信息、链接可访问）是作者声明的重点，审核人据此核对。

评审意见怎么写（约定，适用于所有 PR）：

1. 按"提交者不懂技术、没看过任何聊天记录"来写，用日常中文；术语第一次出现时用一句话解释，不贴代码、命令、日志、接口名称、提交哈希。
2. 只写本 PR 里有证据的问题，一句话指出证据出处（PR 描述里的哪一句、哪个文件的哪一处、本文的哪一节）；核实不了的写成"无法确认"并说明缺什么信息，不写成问题。
3. 每条问题三句以内：哪里有问题（给文件路径，必要时给行号）、会造成什么影响、需要改成什么结果。
4. 每条问题标明"必须改"或"建议改"；结尾用一句话给结论：批准、请求修改，或暂不批准。
5. 不写工作汇报、测试过程、验收进度、项目背景、后续计划。
6. 只有提交者或审核人明确要求详细评审时，才展开代码定位、实现原理、日志分析和修复方案，并在开头说明这是详细评审。
7. 没有需要修改的问题时，一两句说明即可，不加建议，不重复已解决的问题；复核时只回答上一轮的问题是否已解决。
8. 发布前自查：不懂技术、没看过聊天记录的提交者，能否直接明白"有什么问题、为什么要改、改成什么样"？不能就重写。

合并之后（自动化）：PR 合并进集成分支后进入"待晋级"；promotion 成功、`main` 包含该变更后才进入"已完成"。

分支保护、ruleset 和团队成员不在仓库里，本文不记录它们的状态；查看入口是仓库的 Settings → Branches 和 Settings → Rules → Rulesets。

## 8. 看板字段与状态

看板是组织 `mmw-devs` 所有的 Project，通过 `repositoryId` 链接到本仓库；GitHub 没有仓库所有的 Projects v2。看板 item 必须是本仓库的 Issue 或 PR，加入 Project 后才成为卡片。卡片的标题、正文、验收标准和负责人来自 Issue 或 PR 本身；Project 只保存下面的字段。验收标准、复现步骤、验证命令写在 Issue 或 PR 里，不写在字段里。看板状态只是工作可见性，不是合并门禁，也不替代 `branch-policy`、审核和 CI。

Project 的 draft issue 只是 Project 内部的草稿，不是仓库 Issue，也不会出现在仓库的 Issues 列表里。本项目不用它承载真实工作；临时用了，必须在开始工作前转成正式 Issue。

| 字段 | 类型 | 填写方式 | 取值 |
| --- | --- | --- | --- |
| Status | 内置单选 | 自动化写入，规则见下方迁移表 | 待处理、进行中、审核中、待晋级、已完成、阻塞、已取消 |
| Area | 单选 | 由 PR 目标分支推断或手工补充 | 开发、内容、基础设施 |
| Kind（类型） | 单选 | 手工填写 | 功能、缺陷、文档、维护 |
| Priority | 单选 | 手工填写 | P0、P1、P2、P3 |
| Lane | 单选 | 由 PR 目标分支推断或手工补充 | `lane/dev`、`lane/content` |
| Size | 单选 | 手工填写 | XS、S、M、L |
| Assignees | 内置人员 | 开始工作前明确 | 当前负责人 |

字段含义：

- Area：改动落在哪条线上。开发是代码、测试、脚本；内容是 `content/` 下的数据；基础设施是 CI、分支规则、仓库配置。
- Kind（类型）：工作性质。功能是新增能力；缺陷是修复错误；文档是长期有效的说明；维护是重构、依赖、清理、流程调整。
- Priority：P0 阻塞发布或是安全问题；P1 当前必须完成；P2 计划内；P3 可延后。
- Lane：这个工作项最终走哪条集成分支。内容项只能选 `lane/content`，其余选 `lane/dev`。
- Size：按评审和验证成本估算，不按工时承诺。XS 是单文件小改；S 是一个小 PR；M 是跨几个文件、需要测试；L 表示应评估是否拆分。

字段不完整时提醒负责人补齐，不因为缺少分类、优先级或规模估算退回工作项。这些字段不构成合并门槛。

状态迁移（约定）：

每个状态回答一个问题：这张卡现在卡在谁手上。

| 状态 | 含义 | 谁该动 |
| --- | --- | --- |
| 待处理 | 还没人接手 | 负责人 |
| 进行中 | 有人在做，但还不能评审（草稿 PR；已指派、还没开 PR 的 Issue） | 作者 |
| 审核中 | PR 已可评审，等目标团队批准 | 审核人 |
| 待晋级 | 已合并进集成分支，等机器人推 `main` | 机器人 |
| 已完成 | `main` 里有它；或 Issue 标为完成 | 无 |
| 阻塞 | 自动化推进失败，需要人处理 | 维护者 |
| 已取消 | 不做了：Issue 标为不做、PR 关闭未合并 | 无 |

下面这张表是机器规则的唯一事实来源 `TRANSITIONS`（在 `src/github/project-status.ts`）的人读版本；两边不一致时 `npm test` 失败。改规则只改 `TRANSITIONS`，再同步这张表。

<!-- status-transitions:start -->
| 事件 | 新状态 |
| --- | --- |
| `issue.opened` | 待处理 |
| `issue.reopened.assigned` | 进行中 |
| `issue.reopened.unassigned` | 待处理 |
| `issue.assigned` | 进行中 |
| `issue.unassigned.last` | 待处理 |
| `issue.closed.completed` | 已完成 |
| `issue.closed.notPlanned` | 已取消 |
| `pr.opened.draft` | 进行中 |
| `pr.opened.ready` | 审核中 |
| `pr.converted_to_draft` | 进行中 |
| `pr.ready_for_review` | 审核中 |
| `pr.closed.merged` | 待晋级 |
| `pr.closed.unmerged` | 已取消 |
| `promote.succeeded` | 已完成 |
| `promote.failed` | 阻塞 |
<!-- status-transitions:end -->

事件由三处产生：`project-sync` 按 Issue/PR 的 webhook 动作推导事件名；`promote` 在推进成功或失败时显式传入事件名；`branch-policy` 自动关闭 PR 时显式传入 `pr.closed.unmerged`——它用默认 `GITHUB_TOKEN` 关闭 PR，GitHub 不会再触发 `project-sync`，所以必须自己补写。

明确不做：

- Issue 卡不因"它的 PR 进入审核"而变审核中：GitHub 不提供这个事件，硬做需要扫描 linked PR，成本和误判都高。Issue 从进行中直接到已完成或已取消。
- 不为"审核未通过"单设状态：仍是审核中，因为作者要改、审核人要再看。

关键规则：

- 合并进集成分支不等于已完成。只有 promotion 成功、变更进入 `main`，才能标"已完成"。
- 阻塞项必须写清阻塞原因、谁在解、下一步是什么；缺这三项视为未更新。
- 人工调整状态时说明理由；自动化写入的迁移不需要理由。

## 9. 自动化

| 自动化 | 做什么 | 不做什么 |
| --- | --- | --- |
| `branch-policy` | 校验投稿资格、分支名、目标分支、改动路径、fork PR 和内容来源章节；Conventional Commits 标题样式与推荐章节只给非阻塞提示 | 不授予审核或合并权限 |
| `branch-policy-tests` | 在开发 PR 里以只读权限执行投稿策略、Word 转换与内容校验的离线回归 | 不接收组织成员读取凭证，不代替真实账号的合并权限验收 |
| `review-gate` | 校验内容 PR 的审核：机器人 PR 检查当前提交上的插件审核记录，人工 PR 检查 GitHub 批准 | 不授予审核或合并权限 |
| `content-json-validation` | 校验内容 PR 改动到的攻略目录，包括 JSON 语法与结构、HTML 与锚点、样式类与令牌、资源引用与文件是否存在，拒绝提交 CSS。失败时在 PR 评论和 Actions 摘要列出位置与原因，并写回提交状态 | 不改攻略文字内容、不执行 PR 分支代码、不替代人工内容审核、不授予合并权限 |
| `guide-styles` | 开发 PR 改动样式清单或同步逻辑时核对站点指定版本。每天和手动运行时还与站点主分支比较 | 只读检查，不自动更新清单 |
| `branch-cleanup` | 清理过期短分支 | 只在默认分支 `main` 上定时运行 |
| `promote-main` | PR 合并进 `lane/dev` 后把整条分支合并进 `main`；PR 合并进 `lane/content` 后只把 `content/` 目录同步进 `main`（含删除） | 不接受其他写入路径；不会把 `lane/content` 上的工程文件带入 `main` |
| `project-sync` | 把 Issue 和 PR 加入看板，按事件设置 Status、Area、Lane | 不填 Kind、Priority、Size；状态更新失败不阻塞合并 |

`project-sync` 的事件对应：

- Issue 打开或重新打开 → 待处理；关闭 → 已完成（以"不计划"关闭的需手工调整）。
- PR 打开、重新打开或转为可评审 → 审核中；转为草稿 → 进行中；关闭但未合并 → 已取消。
- PR 合并进 `lane/dev` 或 `lane/content` → 待晋级。
- promotion 的合并步骤成功 → 已完成；失败 → 阻塞。更早的检出或配钥匙失败不会改状态。

按 PR 的目标分支自动填 Area 和 Lane：`lane/dev` 对应 Area 开发、Lane `lane/dev`；`lane/content` 对应 Area 内容、Lane `lane/content`。

不能自动强制的部分：

- PR 模板只是预填，提交者可以删掉。
- Issue 表单只约束通过表单创建的 Issue，维护者仍可绕过。
- 看板字段没有必填机制。
- 最终合并权限由 GitHub 分支保护和审核规则执行，不由本文、模板或检查执行。

## 10. 看板卫生

- 建议控制同时进行的工作数量，优先完成已有事项；不以固定数量强制退回工作项。
- 一个工作项优先使用一个 PR；跨多个 PR 时分别说明验收范围并关联同一工作项。
- 内容项和开发项不混在同一个 PR 里。
- 阻塞项必须有原因和负责人。
- 长时间无更新时提醒负责人确认状态，不因为达到固定天数就退回或关闭。
- 已完成项定期归档；归档不是删除，历史仍可查。
- 不在 Issue 或 PR 评论里堆运行日志、调试输出或截图；这些放 Actions 日志或本地 `privacy/`，Issue 和 PR 只放结论和链接。

## 11. 反例

- 把看板卡片当成独立于 Issue 和 PR 的第三种对象，标题和验收标准只写在 Project 里。
- 用 draft issue 承载长期工作。
- 为同一个变更重复开 Issue 和 PR，且互不关联。
- 开发 PR 改了 `content/`，或者内容 PR 改了 workflow。
- PR 合并进集成分支就把工作项标成"已完成"。
- 作者自己批准自己的 PR。
- 把临时日志、调试记录、按日期命名的进度报告提交进仓库。
- 在标题或提交信息里使用中文全角冒号（如 `feat：...`）、旧的 `[区域]` 前缀，或写"优化一下""fix bug"这类没有对象的标题。
- 在 `README.md`、`AGENTS.md` 或其他文档里重复本文的规则，而不是引用本文。
