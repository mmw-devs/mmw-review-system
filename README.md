# MMW 攻略审核系统

这是 MMW 攻略组攻略审核系统的 GitHub Actions 重构版。旧实现基于飞书 H5 应用，已归档到 [mmw-review-system-archive](https://github.com/mmw-devs/mmw-review-system-archive)。本仓库从零开始，不继承旧实现的代码、文档和部署配置。

## 项目目标

把攻略内容经过人工审核后，转换成可校验的 JSON 和图片资源，并由 GitHub Actions 完成校验、构建和发布。审核入口从飞书 H5 页面改为 GitHub Pull Request。

## 当前状态

仓库处于重构起点。当前具备项目说明、协作边界、`content/` 目录占位、分支与看板治理，以及投稿资格检查和少量权限策略回归。业务代码、内容 schema、构建和发布流水线还没有落地。

分支治理已经生效；目标流程中的“内容校验、构建、发布”仍是目标模型，不是已实现的能力。

## 目标流程

1. **内容 PR**：`dev-team` 或 `review-team` 有效成员从 `content/*` 分支提交，目标分支是 `lane/content`；只能修改 `content/**`；由 `review-team` 的非作者成员审核，仅该团队可合并。
2. **开发 PR**：上述任一团队的有效成员从 `feat/*`、`fix/*`、`chore/*`、`agent/*` 分支提交，目标分支是 `lane/dev`；不能修改 `content/**`；由 `dev-team` 的非作者成员审核，仅该团队可合并。
3. **晋级**：lane PR 合并后，`promote-main` 把 `lane/dev` 或 `lane/content` 合并到 `main`；触发事件是 `pull_request_target: closed`，只有 `merged == true` 才执行；`main` 只接受 promotion deploy key 的更新。
4. **发布**：GitHub Actions 在 `main` 上校验内容、构建产物并发布。

无有效投稿团队身份，或来源分支、目标分支、改动路径不符合约定的 PR，由 `branch-policy` 检查关闭。团队身份暂时无法核实时，检查失败并保留 PR。`branch-policy` 和 promotion bot 已实现；发布流水线尚未实现。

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

## 内容与开发分离

- **内容类改动**放在 `content/`：攻略数据、图片资源等。内容 PR 不修改 `content/` 以外的文件。
- **开发类改动**放在代码、测试、schema、文档和 `.github/`：开发 PR 不修改 `content/` 下的文件。
- 一个 PR 只能属于一类。两类 PR 使用不同的目标分支和不同的审核团队。

## 仓库结构

| 路径 | 说明 |
| --- | --- |
| `content/` | 攻略内容及其引用的图片资源；当前为占位说明 |
| `src/` | 校验、构建、发布等业务代码；待创建 |
| `schemas/` | 内容格式契约；待创建 |
| `tests/` | 权限策略的离线回归；业务测试待补充 |
| `.github/workflows/` | `branch-policy`、`branch-policy-tests`、`promote-main`、`project-sync`；业务 CI 和发布流水线待创建 |
| `.github/scripts/` | 看板同步等自动化脚本 |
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
- 不提交带时效性的临时文档、运行日志、调试记录、进度报告或会议速记。
- `docs/` 只放真实的、客观的、长期有效的项目文档；临时信息放在 PR 描述、issue、Actions 日志或本地 `privacy/`。

## 本地开发

当前没有可运行的业务应用或依赖安装命令。目标运行时是 Node.js 24；权限 CI 的少量离线回归可直接运行，无需安装依赖：

```text
node --test tests/branch-policy.test.cjs
```

该测试检查投稿策略及故障处理，不能代替真实账号的合并权限验收。业务测试、构建与发布命令仍待业务代码落地后补充。

不要执行旧仓库的 `npm start`、`npm test`、转换 CLI 或部署脚本——它们不属于这个仓库。

## 隐私

`privacy/` 是本地目录，用于存放开发者的隐私信息，例如个人访问令牌、本地环境值、个人备注、临时截图或日志。它已被 `.gitignore` 忽略，不会提交，也不会随 clone 出现。

处理规则见 [AGENTS.md](AGENTS.md) 第 5 节。

## 文档

- [AGENTS.md](AGENTS.md)：项目边界、分支约定、隐私处理和代理规则
- [投稿、审核与合并权限](docs/branch-permissions.md)：团队权限矩阵、CI 与 GitHub 分支保护的职责
- [旧仓库归档](https://github.com/mmw-devs/mmw-review-system-archive)：飞书 H5 旧实现和旧文档，仅作历史参考
