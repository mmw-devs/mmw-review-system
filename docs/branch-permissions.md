# 投稿资格检查与分支清理的实现说明

本文说明 `branch-policy`、`review-gate` 和 `branch-cleanup` 怎么实现 [Issue、PR 与审核规范](board-card-spec.md) 里的规则，以及 CI 与 GitHub 各自的职责边界。规则本身（分支、路径、团队、标题、描述、审核与合并）只在规范里定义，本文不重复。

## `branch-policy` 怎么运行

- 由 `.github/workflows/branch-policy.yml` 在 PR 事件上触发，从本次可信 workflow 对应的提交检出检查脚本。
- 通过 GitHub API 读取 PR 元数据和完整文件列表，把投稿文件当数据，不运行待审分支里的代码。
- 同一 PR 的新事件会取消旧运行。放行或关闭之前重新读取 PR，核对 head SHA、来源分支、目标分支、作者身份、标题和描述；发现版本变化时运行失败并停止后续操作。这缩小竞态窗口，不是 PR 关闭接口提供的原子条件更新。

## 身份判定

- 以 PR 作者的数字用户 ID 为依据；重跑检查、追加提交、修改 PR 的操作者不替代原作者。比较数字 ID 可以避免用户名变更或旧用户名被他人注册造成身份混淆。
- 使用 GitHub 团队成员列表，包含继承成员；列表只含有效成员，不含待接受的邀请。
- 任一团队确认包含作者即满足投稿资格。两个团队的成员列表都已完整读取、且都不包含作者，才认定无投稿资格并关闭 PR。
- 成员查询因缺凭证、权限不足、404、限流、超时或响应异常而无法完成时，检查失败并保留 PR，待恢复后重跑；不能把接口故障当成退组，也不能跳过身份检查放行。

## 机器人内容 PR 与 review-gate

- `branch-policy` 只把 `mmw-tools-app[bot]`（GitHub 类型为 Bot）当作机器人作者，且这类 PR 只能走 `content/*` → `lane/content`。它不查询机器人本身的团队身份，改为校验 PR 描述里唯一的飞书提交人标识，以及每个非合并提交的 `Feishu-Member-Id` / `Feishu-Member-Name` 尾注是否与提交人标识一致；不满足时按现有规则关闭 PR。
- 机器人 PR 的审核由 `mmw-tools` 的 `pr_review` 记录到 PR 的机器人审核和评论里，记录带有 `mmw-tools-review` 标记（审核人飞书 ID、结论、提交 SHA）。`review-gate` 只接受 `mmw-tools-app[bot]` 写的标记，要求审核人不是提交人、标记针对当前提交 SHA，并按审核人取最新一条：至少一位审核人批准且没有当前提交上的“请求修改”时才通过。
- `review-gate` 也运行在人工内容 PR 上，此时仍按 GitHub 当前提交上的 `review-team` 成员批准判断。它只写 `review-gate` 提交状态，不修改 PR 或批准 PR。
- `review-gate` 由 `.github/workflows/review-gate.yml` 在 `lane/content` 的 PR 事件上触发，从默认分支检出可信脚本；工作流本身不读取待审分支里的代码。

## 检查结果写在哪里

- `branch-policy` 和 `review-gate` 的判定结果只写入同名提交状态（GitHub commit status，`context` 分别为 `branch-policy` 和 `review-gate`）。它们是分支保护里的必需检查，同一提交再次运行时会覆盖上一次的状态。
- 工作流里的 job 名称是 `branch-policy-worker`、`review-gate-worker`，只记录检查脚本的执行过程，不是必需检查，也不承担判定结论。判定通过或不通过都不让 job 失败，避免同一提交上留下无法更新的失败检查运行（CheckRun），把已经满足必需检查的 PR 降为 `UNSTABLE`。
- 判定脚本抛错时，工作流尝试向触发事件的提交写入失败状态，避免旧的成功状态残留。只有提交 SHA 缺失或失败状态本身无法写入时，工作流步骤才失败，表示执行故障；这不是投稿或审核判定。
- 这一点依赖 GitHub 对同一提交状态的可覆盖语义，不能把工作流 job 的成功或失败当作检查结论。

## 凭证

- 团队成员读取用 Actions secret `PROJECT_TOKEN`，只调用组织团队成员读取接口。经典 PAT 需要 `read:org`；细粒度 token 或 GitHub App 需要组织 `Members: read`，并能读取两个团队。
- 默认 `GITHUB_TOKEN` 负责仓库读取、PR 留言和关闭，不能代替组织成员读取凭证。
- `project-sync` 用同一个 secret 读写看板，只需要 `project` 和 `read:org`，不需要仓库写权限。
- 仓库文件里不保存任何令牌。

## 格式建议评论

- 格式建议和必需信息提示只更新或清理 `github-actions[bot]` 自己创建、以固定格式标记开头的评论。
- 人工或其他自动化引用同一标记的评论不属于本检查的提示，不覆盖也不删除。
- 非阻塞建议发布失败只记 warning，不影响其他条件已通过的 PR；来源与授权缺失仍阻止检查通过。

## 分支清理的并发保护

`branch-cleanup` 的候选列表只是初步筛选。实际删除前重新读取当前分支 SHA、保护状态和最新 open PR；分支已经更新、受保护、有 open PR 或无法核实状态时跳过。删除使用 GitHub `updateRefs` 的 `beforeOid` 条件：只有引用仍指向候选 SHA 才能删除；条件不符或接口失败时不退回无条件删除。

SHA 条件由 GitHub 在更新引用时原子校验。open PR 检查与引用删除不是同一个原子操作，最后一次 PR 检查之后仍存在新建 PR 的竞态窗口；不能把这个检查描述成对 PR 状态的原子锁。手动 dry-run 不执行任何删除。

## CI 与 GitHub 的职责边界

- CI 只判定投稿是否符合约定，不授予审核或合并权限。
- `CODEOWNERS` 和 GitHub 原生批准对人工 PR 仍然生效；机器人内容 PR 的审核改由 `review-gate` 检查，合并限制仍由 GitHub 分支保护执行。这些配置以 GitHub 为准：修改 CI、`CODEOWNERS` 或分支保护不能互相替代，CI 测试也不能证明分支保护配置正确。
- 本检查不修改保护配置、ruleset 或团队成员。
- 身份核对只发生在检查运行时：作者退组不会自动撤销此前的成功检查；新提交、重新打开或手动重跑会重新查询。合并者的权限由 GitHub 在合并时校验。要让已撤权作者的旧 PR 立即失效，需要额外的事件失效机制或合并前复核，不能把一次 CI 通过解释为持续授权。
- 合并状态（`mergeStateStatus`）还会受所有检查运行影响，包括非必需的历史 job 记录。工作流不应通过 job 失败表达判定；历史失败记录不会因后续成功而消失。

## 开发验证

- 目标运行时是 Node.js 24；安装开发依赖后运行 `npm ci && npm run check`。
- 离线回归覆盖投稿策略、标题与描述校验、错误处理、分支清理和 Word 转换。`branch-policy-tests` 在开发 PR 里以只读权限运行，不接收团队成员读取凭证。
- 实际团队权限、非作者批准和跨团队合并拒绝要用相应账号验收；缺少人员时标为待验证，不以模拟测试替代。
