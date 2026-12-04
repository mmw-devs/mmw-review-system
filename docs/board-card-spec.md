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
- 不要为同一个变更同时维护一个 Issue 和一个 PR 却不互相关联。两者都开时，PR 描述必须写 `Closes #<Issue 编号>`，合并后 Issue 自动关闭。
- 一个 PR 只做一件可验收的事；需要多个 PR 时拆成多个工作项，不要用一个 PR 承载多个不相关变更。

## 3. 字段

所有加入看板的 Issue/PR 至少填写以下字段：

| 字段 | 类型 | 必填 | 取值 |
| --- | --- | --- | --- |
| Status | 内置单选 | 是 | 待处理、进行中、审核中、待晋级、已完成、阻塞 |
| Area | 单选 | 是 | 开发、内容、基础设施 |
| Kind（类型） | 单选 | 是 | 功能、缺陷、文档、维护 |
| Priority | 单选 | 是 | P0、P1、P2、P3 |
| Lane | 单选 | 是 | `lane/dev`、`lane/content` |
| Size | 单选 | 建议 | XS、S、M、L |
| Assignees | 内置人员 | 进行中起必填 | 当前负责人 |

字段含义：

- **Area**：改动落在哪条线上。`开发` 是代码、测试、脚本；`内容` 是 `content/` 下的数据；`基础设施` 是 CI、分支规则、仓库配置。
- **Kind（类型）**：工作性质。`功能` 是新增能力；`缺陷` 是修复错误；`文档` 是长期有效的说明；`维护` 是重构、依赖、清理、流程调整。
- **Priority**：`P0` 是阻塞发布或安全问题；`P1` 是当前必须完成；`P2` 是计划内；`P3` 是可延后。
- **Lane**：这个工作项最终要走哪条集成分支。内容项只能选 `lane/content`，其余选 `lane/dev`。
- **Size**：按评审和验证成本估算，不按工时承诺。`XS` 是单文件小改；`S` 是一个小 PR；`M` 是跨几个文件、需要测试；`L` 是必须拆成多个工作项的改动。

字段缺失的工作项不进入 `进行中`。看板维护者可以在周检时把缺字段的项退回 `待处理`。

## 4. 标题

Issue 和 PR 的标题统一写成：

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
- 标题里不写日期、版本号或“临时”“紧急”之类的时效词；这些信息放在正文或 Priority。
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

Issue 进入 `进行中` 前，必须已经指定 Assignee、Area、Lane 和至少一条可验证的验收标准。Issue 关闭时：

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
- 在描述里写关联 Issue（如果有）、改动、验证、风险和回滚方式。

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

开发 Issue/PR 至少包含：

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

以下 markdown 是规范文本。通过 GitHub 创建 Issue 时，应使用对应的 Issue Form；表单字段与这里的章节一一对应。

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
Closes #<编号>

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

- `branch-policy`：校验 PR 作者的有效团队身份、分支名、目标分支、改动路径、fork PR、标题格式和描述必需章节；结构性问题关闭 PR，标题或描述格式问题让检查失败但保留 PR，详细边界见 [投稿、审核与合并权限](branch-permissions.md)；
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
- **PR**：`.github/pull_request_template.md` 预填标题章节；`branch-policy` 校验标题符合 `[区域] 动词 + 对象`，并要求描述包含 `## 改了什么`、`## 为什么`、`## 验证`、`## 风险与回滚`；内容 PR 还必须包含 `## 来源与授权`。格式问题只让检查失败，不关闭 PR。
- **看板字段**：`project-sync` 自动设置 Status、Area、Lane；Kind、Priority、Size 仍由负责人手工设置。GitHub Projects v2 没有“字段必填”的强制机制，不能把本文的字段要求当成平台门禁。
- **分支清理**：仓库已开启合并后自动删除来源分支；`branch-cleanup` 进入默认分支 `main` 后按计划清理过期短分支，只处理 `feat/`、`fix/`、`chore/`、`agent/`、`content/` 前缀。删除前复核保护状态和 open PR，并使用候选 SHA 作为删除条件；发现分支更新、受保护、有 open PR 或无法核实时跳过。PR 检查与删除的剩余竞态边界见 [分支清理的并发保护](branch-permissions.md#分支清理的并发保护)。
- **不能自动强制的部分**：PR 模板只是预填，用户可以删掉；Issue 表单只约束通过表单创建的 Issue，维护者仍可绕过。最终合并权限由 GitHub 分支保护和审核规则执行，不由本文或模板执行。

## 13. 看板卫生

- 一个人同时处于 `进行中` 的工作项不超过 2 张；超出时先完成或退回 `待处理`。
- 一个工作项只对应一个进行中的 PR；需要多个 PR 时拆项。
- 内容项和开发项不混在同一个 PR 里；需要同时改动时，拆成两个工作项并互相链接。
- 阻塞项必须有原因和负责人；周检时优先处理。
- 超过 14 天没有更新的项，退回 `待处理` 或关闭并写明原因。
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
