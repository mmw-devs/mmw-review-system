# Issue 与 PR 规范（看板卡片规范）

本文约定 `mmw-review-system` 的 Issue、Pull Request 以及它们在看板中的字段、标题、状态流转和验收标准。

先明确一个事实：**看板里的卡片不是一个独立于 Issue 和 PR 的对象**。GitHub Project 的 item 只是对仓库里某个 Issue 或 Pull Request 的引用。卡片的标题、正文、验收标准、负责人来自 Issue/PR 本身；Project 只额外保存 Status、Area、Kind、Priority、Lane、Size 等字段。因此，“卡片规范”本质上是 **Issue 规范 + PR 规范 + 看板字段规范**，不是另写一套卡片文档。

## 1. 看板、Issue、PR 的关系

- GitHub Projects v2 的 owner 只有 User 或 Organization，没有 Repository。当前项目 owner 是组织 `mmw-devs`，通过 `repositoryId` 链接到本仓库；仓库的 Projects 页能看到它，但它的所有权和权限属于组织。本文不再称它为“仓库级 Project”。
- 看板 item 的内容必须是本仓库的 Issue 或 Pull Request。Issue 和 PR 被加入 Project 后，才成为看板上的卡片。
- Project 的 draft issue 只是 Project 内部的草稿，不是仓库 Issue，也不会出现在仓库的 Issues 列表里。本项目不用 draft issue 承载真实工作；如果临时用了，必须在开始工作前转成正式 Issue。
- Project 字段不能替代 Issue/PR 正文。验收标准、复现步骤、验证命令写在 Issue/PR 里，不写在字段里。
- 看板不改变分支规则：开发 PR 进 `lane/dev`，内容 PR 进 `lane/content`；`main` 只由 promotion bot 更新。
- 看板不替代 `branch-policy`、review、CI。状态只是工作可见性，不是合并门禁。

## 2. 工作项与卡片数量

- 一个工作项通常由 **一个 Issue + 一个 PR** 组成：Issue 负责范围和验收，PR 负责实际变更。
- 小改动可以 **PR-only**：不先开 Issue，直接开 PR，在 PR 描述里写清背景、改动、验证和风险。
- 同一变更同时有 Issue 和 PR 时应互相关联。完整解决该 Issue 时使用 `Closes #<Issue 编号>`；仅完成部分范围时使用 `Refs #<Issue 编号>`，避免提前关闭尚未完成的工作。
- 一个 PR 应有明确可验收的范围；不相关变更应拆开。同一工作项可以由多个范围清楚、互相关联的 PR 完成。

## 3. 字段

以下字段用于组织和筛选看板，可随工作推进补齐；负责人和可验证的目标应在开始工作前明确，不因分类或估算字段缺失阻塞实现。

| 字段 | 类型 | 填写方式 | 取值 |
| --- | --- | --- | --- |
| Status | 内置单选 | 自动更新，必要时复核 | 待处理、进行中、审核中、待晋级、已完成、阻塞 |
| Area | 单选 | 由 PR 目标推断或手工补充 | 开发、内容、基础设施 |
| Kind（类型） | 单选 | 建议补充 | 功能、缺陷、文档、维护 |
| Priority | 单选 | 建议补充 | P0、P1、P2、P3 |
| Lane | 单选 | 由 PR 目标推断或手工补充 | `lane/dev`、`lane/content` |
| Size | 单选 | 可选 | XS、S、M、L |
| Assignees | 内置人员 | 开始工作前明确 | 当前负责人 |

字段含义：

- **Area**：改动落在哪条线上。`开发` 是代码、测试、脚本；`内容` 是 `content/` 下的数据；`基础设施` 是 CI、分支规则、仓库配置。
- **Kind（类型）**：工作性质。`功能` 是新增能力；`缺陷` 是修复错误；`文档` 是长期有效的说明；`维护` 是重构、依赖、清理、流程调整。
- **Priority**：`P0` 是阻塞发布或安全问题；`P1` 是当前必须完成；`P2` 是计划内；`P3` 是可延后。
- **Lane**：这个工作项最终要走哪条集成分支。内容项只能选 `lane/content`，其余选 `lane/dev`。
- **Size**：按评审和验证成本估算，不按工时承诺。`XS` 是单文件小改；`S` 是一个小 PR；`M` 是跨几个文件、需要测试；`L` 表示应评估是否拆分的较大改动。

字段不完整时提醒负责人补齐，不仅因缺少分类、优先级或规模估算而退回工作项。这些字段不构成 CI 或合并门槛。

## 4. 标题

Issue 和 PR 的标题建议写成：

```
[区域] 动词 + 对象
```

示例：

- `[开发] 修复 branch-policy 对 fork PR 的误判`
- `[内容] 新增干员档案：能天使`
- `[基础设施] 为 lane/content 增加内容 schema 校验`
- `[开发] 补充 promotion bot 的冲突处理说明`

要求：

- 使用中文；代码标识符、分支名、文件名可以保留英文。
- 一个标题只写一个可验收的结果，不写“优化一下”“看一下”“处理问题”这类没有对象的标题。
- 标题以变更对象和行为为主；版本迁移、兼容性问题所必需的版本号可以保留。日期和紧急程度通常放在正文或 Priority。
- PR 标题与它要解决的 Issue 保持同一主题；不要用“fix bug”“update”这类无法检索的标题。
- 标题是 Issue/PR 的标题，不是 Project 字段；改标题要改 Issue/PR 本身。

## 5. Issue 规范

Issue 用于“需要先对齐范围”或“需要跨多个 PR 完成”的工作。创建时必须写清：

- 背景或问题；
- 目标结果；
- 范围与非目标；
- 验收标准；
- 验证方式；
- 依赖和风险。

Issue 进入 `进行中` 前，应明确负责人和至少一条可验证的验收标准。Area、Lane 等字段可以随后补齐，不因元数据缺失阻止开始工作。Issue 关闭时：

- 正常完成 → `已完成`；
- 不再计划做 → 关闭并写明原因，状态由负责人手工改为 `阻塞` 或从看板移除；
- 重新打开 → `待处理`。

Issue 不是聊天记录、运行日志或进度报告；这些放 PR、Actions 日志或本地 `privacy/`。

## 6. PR 规范

PR 是实际变更的载体。PR 必须：

- 从正确的短分支提出：开发用 `feat/*`、`fix/*`、`chore/*`、`agent/*`，内容用 `content/*`；
- 目标分支正确：开发 PR → `lane/dev`，内容 PR → `lane/content`；
- 通过 `branch-policy` 检查；
- 有对应团队的批准和 code owner review；
- 在描述里说明关联 Issue（如果有）、改动、必要验证及风险；简单改动可用一两段，不强制固定章节或字数。内容 PR 仍须说明来源与授权。

PR 合并进 lane 后，进入 `待晋级`，不是 `已完成`；promotion 成功、`main` 包含该变更后，才进入 `已完成`。PR 关闭但未合并时，回到 `待处理`。

## 7. 状态流转

```
待处理 → 进行中 → 审核中 → 待晋级 → 已完成
   ↑         ↑         │         │
   └─────────┴─────────┴─────────┘
             阻塞（可回到之前的任一状态）
```

| 状态 | 进入条件 | 离开条件 |
| --- | --- | --- |
| 待处理 | 工作项已创建，字段基本齐全，但还没开始 | 指定负责人并开分支，进入“进行中” |
| 进行中 | 已有 Assignee 和分支，正在实现；draft PR 也在此状态 | PR 已开且通过 `branch-policy`，进入“审核中” |
| 审核中 | PR 已开，目标分支正确，等待 review | PR 合并进 lane，进入“待晋级”；PR 关闭未合并则退回“待处理” |
| 待晋级 | lane PR 已合并，等待 promotion bot 把它推进 `main` | promotion 成功且 `main` 包含该变更，进入“已完成”；promotion 失败则进入“阻塞” |
| 已完成 | `main` 已包含变更，验收标准已验证 | 工作项关闭；需要时归档 |
| 阻塞 | 有明确阻塞原因，当前无法推进 | 阻塞解除后回到阻塞前的状态 |

关键规则：

- **lane 合并 ≠ 已完成**。只有 promotion 成功、变更进入 `main`，才能标 `已完成`。
- 阻塞项必须写清“阻塞原因、谁在解、下一步是什么”；没有这三项的阻塞项视为未更新。
- 状态变更由当前负责人完成，不能等周会统一补。
- Issue 正常关闭和 PR 合并进 lane 会触发自动状态；Issue 以“不计划”关闭不会自动变成正确状态，负责人要手工处理。

## 8. 开发工作项

适用范围：`src/`、`tests/`、`scripts/`、`.github/`、`docs/`、根目录配置等。开发项不得修改 `content/`。

开发 Issue 应写清问题、范围和验收目标；PR 说明实际变更、已执行的验证及重要风险，小改动可以简写。以下清单供较复杂的变更参考：

- 问题或需求；
- 改动范围与非目标；
- 验收标准；
- 测试或验证命令；
- 风险、兼容性和回滚方式；
- 如果改变了行为，说明文档是否需要更新。

分支与 PR：

- 分支从 `lane/dev` 切出，前缀用 `feat/`、`fix/`、`chore/` 或 `agent/`；
- PR 目标必须是 `lane/dev`；
- 必须通过 `branch-policy`、团队批准和 code owner review；
- 不得直接 push 到 `lane/dev` 或 `main`。

## 9. 内容工作项

适用范围：只修改 `content/` 下的内容数据。内容项不得修改代码、workflow、schema 或仓库配置；如果确实需要改 schema，另开开发工作项。

内容 Issue/PR 至少包含：

- 内容主题和目标读者；
- 来源与授权：内容来自哪里，是否允许在本仓库分发；
- 目标文件路径；
- 变更类型：新增、修订、下架；
- 审核要点：事实准确性、格式、链接、隐私与敏感信息。

分支与 PR：

- 分支从 `lane/content` 切出，命名 `content/<简短主题>`；
- PR 目标必须是 `lane/content`；
- `dev-team`、`review-team` 任一有效成员都可投稿，但只能由 `review-team` 审核合并；开发组的投稿资格不授予内容审核、合并权限；
- 内容 PR 只改 `content/`，改到其他路径会被 `branch-policy` 关闭；
- 内容数据必须遵守 `content/` 下已经声明的格式；schema 落地后，内容工作项必须按 schema 校验，不能只靠人工目测。

## 10. 模板

以下 Markdown 提供参考结构。创建 Issue 时使用对应的 Issue Form；PR 模板可以按改动规模裁剪，不强制照搬全部章节。内容 PR 的来源与授权仍需保留。

### 10.1 开发 Issue

```markdown
## 背景 / 问题

## 目标结果

## 范围

## 非目标

## 验收标准
- [ ] ...

## 验证方式
- 命令或步骤：

## 依赖与风险
```

### 10.2 内容 Issue

```markdown
## 内容主题

## 来源与授权

## 目标文件

## 变更类型
- [ ] 新增
- [ ] 修订
- [ ] 下架

## 审核要点
- [ ] 事实准确
- [ ] 格式符合要求
- [ ] 无隐私或敏感信息
- [ ] 链接可访问
```

### 10.3 PR 描述

```markdown
## 关联 Issue
<!-- 完整解决用 Closes #<编号>，部分完成用 Refs #<编号>；没有关联 Issue 时可删除本节。 -->

## 改了什么

## 为什么

## 验证
- [ ] ...

## 风险与回滚

## 附件（可选）
```

## 11. 审核与合并

- 开发 PR：`dev-team` 至少一名非作者成员批准，并通过 code owner review。
- 内容 PR：`review-team` 至少一名非作者成员批准，并通过 code owner review。
- 作者不能批准自己的 PR；不能通过临时降低 required review 的方式绕过，除非是仓库管理员记录的 bootstrap 例外。
- `branch-policy` 失败时先修分支名、目标分支或改动路径，不要直接改 workflow 绕过。
- 审核意见必须在 PR 里解决；口头同意不算。

## 12. 自动化

仓库中的协作自动化：

- `branch-policy`：校验 PR 作者的有效团队身份、分支名、目标分支、改动路径、fork PR 和内容来源章节；标题样式及正文推荐结构只给非阻塞提示，不能绕过身份或路径检查，详细边界见 [投稿、审核与合并权限](branch-permissions.md)；
- `branch-policy-tests`：以只读权限执行少量离线策略回归，不接收组织成员读取 token，不代替真实账号的合并权限验收；
- `branch-cleanup`：在默认分支 `main` 上每天清理超过 30 天没有提交、没有 open PR、未受保护且不在 `lane/` 下的短分支，只处理 `feat/`、`fix/`、`chore/`、`agent/`、`content/` 前缀；手动触发默认只预览，也可调短过期天数；
- `promote-main`：lane PR 合并后，把 lane 推进 `main`；
- `project-sync`：把 Issue/PR 加入 Project，并按事件设置 Status、Area、Lane。

`project-sync` 使用 Actions secret `PROJECT_TOKEN`。这个 token 只需要 `project` 和 `read:org` 权限，不需要仓库写权限。事件对应关系：

- Issue `opened` / `reopened` → `待处理`；`closed` → `已完成`（“不计划”关闭需手工调整）；
- PR `opened` / `reopened` / `ready_for_review` → `审核中`；`converted_to_draft` → `进行中`；
- PR 关闭但未合并 → `待处理`；
- PR 合并进 `lane/dev` 或 `lane/content` → `待晋级`；
- promotion 的合并步骤成功 → `已完成`；
- promotion 的合并步骤失败 → `阻塞`；更早的 checkout/配钥匙失败不会改状态。

按 PR 的目标分支自动填 Area 和 Lane：`lane/dev` → Area 开发、Lane lane/dev；`lane/content` → Area 内容、Lane lane/content。

不自动填的字段：Kind、Priority、Size；这些由负责人手工设置。自动状态更新失败不会阻塞合并（`continue-on-error`），以 Actions 日志为准；需要看板状态绝对准确时，负责人仍应复核。

### 12.1 规范如何落地

- **Issue**：`.github/ISSUE_TEMPLATE/` 下有三份 Issue Forms，分别对应开发、内容、基础设施变更；`config.yml` 关闭空白 Issue。表单里的必填项由 GitHub 在创建时强制，不填不能提交。
- **PR**：`.github/pull_request_template.md` 提供推荐结构；标题样式、四个推荐章节和正文长度偏差仅给提示，不作为合并门槛。内容 PR 仍必须包含 `## 来源与授权`，缺少时检查失败并保留 PR。模板可以按改动规模简化。
- **看板字段**：`project-sync` 自动设置 Status、Area、Lane；Kind、Priority、Size 仍由负责人手工设置。GitHub Projects v2 没有“字段必填”的强制机制，不能把本文的字段要求当成平台门禁。
- **分支清理**：仓库已开启合并后自动删除来源分支；`branch-cleanup` 进入默认分支 `main` 后按计划清理过期短分支，只处理 `feat/`、`fix/`、`chore/`、`agent/`、`content/` 前缀。删除前复核保护状态和 open PR，并使用候选 SHA 作为删除条件；发现分支更新、受保护、有 open PR 或无法核实时跳过。PR 检查与删除的剩余竞态边界见 [分支清理的并发保护](branch-permissions.md#分支清理的并发保护)。
- **不能自动强制的部分**：PR 模板只是预填，用户可以删掉；Issue 表单只约束通过表单创建的 Issue，维护者仍可绕过。最终合并权限由 GitHub 分支保护和审核规则执行，不由本文或模板执行。

## 13. 看板卫生

- 建议控制同时进行的工作数量，优先完成已有事项；不以固定数量强制退回工作项。
- 一个工作项优先使用一个 PR；跨多个 PR 时分别说明验收范围并关联同一工作项。
- 内容项和开发项不混在同一个 PR 里；需要同时改动时，拆成两个工作项并互相链接。
- 阻塞项必须有原因和负责人；周检时优先处理。
- 长时间无更新时提醒负责人确认状态，不仅因达到固定天数就退回或关闭。
- 已完成项定期归档；归档不是删除，历史仍可查。
- 不在 Issue/PR 评论里堆运行日志、调试输出或截图；这些放 Actions 日志或本地 `privacy/`，Issue/PR 只放结论和链接。

## 14. 反例

- 把看板卡片当成独立于 Issue/PR 的第三种对象，标题和验收标准只写在 Project 里。
- 用 draft issue 承载长期工作。
- 为同一个变更重复开 Issue 和 PR，且互不关联。
- 开发 PR 改了 `content/`，或者内容 PR 改了 workflow。
- PR 合并进 lane 就把工作项标成 `已完成`。
- 作者自己批准自己的 PR。
- 把临时日志、调试记录、按日期命名的进度报告提交进仓库。
