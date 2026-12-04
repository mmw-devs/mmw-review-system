# MMW 攻略审核系统

这是 MMW 攻略组攻略审核系统的 GitHub Actions 重构版。旧实现基于飞书 H5 应用，已归档到 [mmw-review-system-archive](https://github.com/mmw-devs/mmw-review-system-archive)。本仓库从零开始，不继承旧实现的代码、文档和部署配置。

## 项目目标

把攻略内容经过人工审核后，转换成可校验的 JSON 和图片资源，并由 GitHub Actions 完成校验、构建和发布。审核入口从飞书 H5 页面改为 GitHub Pull Request。

## 当前状态

仓库处于重构起点。当前具备项目说明、协作边界、`content/` 目录占位、分支与看板治理、Issue/PR 表单与格式校验、投稿资格检查、分支清理，以及 TypeScript 编写的 GitHub Actions 自动化源码和离线回归。攻略内容 schema、业务构建和发布流水线还没有落地。

分支治理已经生效；目标流程中的“内容校验、构建、发布”仍是目标模型，不是已实现的能力。

## 目标流程

1. **内容 PR**：`dev-team` 或 `review-team` 有效成员从 `content/*` 分支提交，目标分支是 `lane/content`；只能修改 `content/**`；由 `review-team` 的非作者成员审核，仅该团队可合并。
2. **开发 PR**：上述任一团队的有效成员从 `feat/*`、`fix/*`、`chore/*`、`agent/*` 分支提交，目标分支是 `lane/dev`；不能修改 `content/**`；由 `dev-team` 的非作者成员审核，仅该团队可合并。
3. **晋级**：lane PR 合并后，`promote-main` 把 `lane/dev` 或 `lane/content` 合并到 `main`；触发事件是 `pull_request_target: closed`，只有 `merged == true` 才执行；`main` 只接受 promotion deploy key 的更新。
4. **发布**：GitHub Actions 在 `main` 上校验内容、构建产物并发布。

无有效投稿团队身份，或来源分支、目标分支、改动路径不符合约定的 PR，由 `branch-policy` 检查关闭。标题样式、正文推荐章节和字数只作非阻塞提示；内容 PR 缺少来源与授权章节时，检查失败并保留 PR。团队身份暂时无法核实时，检查失败并保留 PR。`branch-policy` 和 promotion bot 已实现；发布流水线尚未实现。

## 分支模型

| 分支 | 用途 | 谁可以合并 |
| --- | --- | --- |
| `main` | 稳定合集，只由 promotion bot 更新 | 只有 promotion bot |
| `lane/dev` | 开发集成分支（开发 lane） | `dev-team` |
| `lane/content` | 内容集成分支（内容 lane） | `review-team` |

长期分支统一放在 `lane/` 下，`main` 是唯一的主干；短分支按改动类型加前缀。

短分支：

- `feat/*`、`fix/*`、`chore/*`、`agent/*`：从 `lane/dev` 切出，PR 目标为 `lane/dev`。
- `content/*`：从 `lane/content` 切出，PR 目标为 `lane/content`。
- `main` 不接受人工 PR。

`lane/dev` 和 `lane/content` 已启用分支保护：必需 `branch-policy` 检查、1 个批准、code owner review、只允许对应团队合并。`main` 由 ruleset `main-promotion-only` 限制为只允许 promotion deploy key 更新。`CODEOWNERS` 已生效。

合并后 GitHub 自动删除来源短分支。`branch-cleanup` 进入默认分支 `main` 后每天清理超过 30 天没有提交、没有 open PR、未受保护且不在 `lane/` 下的短分支；只处理 `feat/`、`fix/`、`chore/`、`agent/`、`content/` 前缀，手动触发默认只预览，不删除。

实际清理前复核分支和 open PR，并以候选 SHA 作为删除条件；分支更新或无法核实时跳过，不退回无条件删除。PR 检查与删除之间的剩余竞态边界见 [分支清理的并发保护](docs/branch-permissions.md#分支清理的并发保护)。

## 内容与开发分离

- **内容类改动**放在 `content/`：攻略数据、图片资源等。内容 PR 不修改 `content/` 以外的文件。
- **开发类改动**放在代码、测试、schema、文档和 `.github/`：开发 PR 不修改 `content/` 下的文件。
- 一个 PR 只能属于一类。两类 PR 使用不同的目标分支和不同的审核团队。

## 仓库结构

| 路径 | 说明 |
| --- | --- |
| `content/` | 攻略内容及其引用的图片资源；当前为占位说明 |
| `src/github/` | GitHub Actions 自动化的 TypeScript 源码：分支策略、分支清理、看板同步；业务代码待创建 |
| `schemas/` | 内容格式契约；待创建 |
| `tests/` | GitHub Actions 自动化的离线回归；业务测试待补充 |
| `.github/workflows/` | `branch-policy`、`branch-policy-tests`、`branch-cleanup`、`promote-main`、`project-sync`；业务 CI 和发布流水线待创建 |
| `.github/scripts/` | `src/github/` 编译出的 Actions 入口；由 `npm run build` 生成，不要手改 |
| `.github/ISSUE_TEMPLATE/` | 开发、内容、基础设施三类 Issue Forms；关闭空白 Issue |
| `.github/pull_request_template.md` | PR 描述的推荐结构；内容来源与授权由 `branch-policy` 检查 |
| `.github/CODEOWNERS` | 内容目录归 `review-team`，其余归 `dev-team` |
| `docs/` | 长期有效的客观项目文档，例如架构、契约和设计决策；禁止放临时日志或进度报告 |
| `privacy/` | 开发者本地隐私信息，Git 忽略；不随仓库分发 |
| `AGENTS.md` | 人类与自动化代理的操作边界 |

## 看板

- 项目：[mmw-review-system 看板](https://github.com/orgs/mmw-devs/projects/5)。它是组织所有的 Project，通过 `repositoryId` 链接到本仓库；GitHub 没有仓库所有的 Projects v2。
- 看板 item 是本仓库 Issue/PR 的引用，不是独立于 Issue/PR 的对象；“卡片规范”本质是 Issue 与 PR 规范。字段和规范见 [`docs/board-card-spec.md`](docs/board-card-spec.md)。
- `project-sync` 自动把 Issue/PR 加入看板，并按事件设置 Status、Area、Lane；依赖 Actions secret `PROJECT_TOKEN`（只需 `project` 和 `read:org` 权限）。
- Kind、Priority、Size 需要人工填写；看板视图的 group-by 需要在 GitHub UI 里设置一次。

## 团队与权限

- `dev-team`：负责开发类 PR，合并到 `lane/dev`。
- `review-team`：负责内容类 PR，合并到 `lane/content`。
- 两个团队都不应拥有仓库 Admin 权限；Admin 可以绕过受保护分支限制。
- `main` 的写入权限只给 promotion bot。

投稿资格与合并资格不同：开发组可以提交内容 PR，但不能合并内容 PR；审核组可以提交开发 PR，但不能合并开发 PR。团队身份检查使用 `PROJECT_TOKEN` 的组织成员读取权限，实际合并限制仍由 GitHub 分支保护执行。完整矩阵、凭证要求与检查边界见 [投稿、审核与合并权限](docs/branch-permissions.md)。

## 协作约定

- 所有 PR 的标题、描述和讨论使用中文；代码、命令、日志、文件路径和标识符可以保留英文。
- PR 标题建议使用 `[区域] 动词 + 对象`；正文清楚说明变更和必要的验证、风险，小改动不强制使用固定章节。内容 PR 仍需 `## 来源与授权`。
- 通过 GitHub 创建 Issue 时使用对应表单；不要用空白 Issue 绕过必填项。
- 不提交带时效性的临时文档、运行日志、调试记录、进度报告或会议速记。
- `docs/` 只放真实的、客观的、长期有效的项目文档；临时信息放在 PR 描述、issue、Actions 日志或本地 `privacy/`。

## 本地开发

当前没有可运行的业务应用。GitHub Actions 自动化使用 TypeScript，目标运行时是 Node.js 24。安装开发依赖后，一次运行类型检查、离线回归、构建和产物一致性检查：

```text
npm ci
npm run check
```

`npm run build` 会把 `src/github/*.ts` 编译到 `.github/scripts/*.js`；后者是交给 `actions/github-script` 的入口，必须随源码一起提交。`npm run check` 在构建后执行 `git diff --exit-code -- .github/scripts`，源码改了但产物没更新时失败。

后续内容模型的类型定义、格式与结构校验、业务规则校验及其测试统一使用 TypeScript，并纳入类型检查与回归测试。投稿文件格式另行确定；上传文件仍需运行时校验，TypeScript 的编译期类型检查不能验证外部文件是否符合契约。内容校验流水线尚未实现。

这些测试检查投稿策略、标题与描述校验、故障处理和分支清理选择，不能代替真实账号的合并权限验收。业务测试、构建与发布命令仍待业务代码落地后补充。

不要执行旧仓库的 `npm start`、`npm test`、转换 CLI 或部署脚本——它们不属于这个仓库。

## 隐私

`privacy/` 是本地目录，用于存放开发者的隐私信息，例如个人访问令牌、本地环境值、个人备注、临时截图或日志。它已被 `.gitignore` 忽略，不会提交，也不会随 clone 出现。

处理规则见 [AGENTS.md](AGENTS.md) 第 5 节。

## 文档

- [AGENTS.md](AGENTS.md)：项目边界、分支约定、隐私处理和代理规则
- [看板卡片与 Issue/PR 规范](docs/board-card-spec.md)：字段、标题、描述章节与落地机制
- [投稿、审核与合并权限](docs/branch-permissions.md)：团队权限矩阵、CI 与 GitHub 分支保护的职责
- [旧仓库归档](https://github.com/mmw-devs/mmw-review-system-archive)：飞书 H5 旧实现和旧文档，仅作历史参考
