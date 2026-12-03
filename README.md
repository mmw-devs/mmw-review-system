# MMW 攻略审核系统

这是 MMW 攻略组攻略审核系统的 GitHub Actions 重构版。旧实现基于飞书 H5 应用，已归档到 [mmw-review-system-archive](https://github.com/mmw-devs/mmw-review-system-archive)。本仓库从零开始，不继承旧实现的代码、文档和部署配置。

## 项目目标

把攻略内容经过人工审核后，转换成可校验的 JSON 和图片资源，并由 GitHub Actions 完成校验、构建和发布。审核入口从飞书 H5 页面改为 GitHub Pull Request。

## 当前状态

仓库处于重构起点。当前只有项目说明、协作边界、忽略规则和 `content/` 目录占位；业务代码、内容 schema、CI/CD workflow 都还没有落地。

下面描述的是目标模型，不是已经实现的能力。

## 目标流程

1. **内容 PR**：审核团队成员或内容 app 从 `content/*` 分支提交，目标分支是 `content-lane`；只能修改 `content/**`；由 `review-team` 审核合并。
2. **开发 PR**：开发者从 `feat/*`、`fix/*`、`chore/*`、`agent/*` 分支提交，目标分支是 `dev`；不能修改 `content/**`；由 `dev-team` 审核合并。
3. **晋级**：promotion bot 在 lane CI 通过后，把 `dev` 或 `content-lane` 合并到 `main`。
4. **发布**：GitHub Actions 在 `main` 上校验内容、构建产物并发布。

来源分支或目标分支不符合约定的 PR，由 `branch-policy` 检查关闭。`branch-policy`、promotion bot 和发布流水线都还没有实现。

## 分支模型

| 分支 | 用途 | 谁可以合并 |
| --- | --- | --- |
| `main` | 稳定合集，只由 promotion bot 更新 | 只有 promotion bot |
| `dev` | 开发集成分支（开发 lane） | `dev-team` |
| `content-lane` | 内容集成分支（内容 lane） | `review-team` |

短分支：

- `feat/*`、`fix/*`、`chore/*`、`agent/*`：从 `dev` 切出，PR 目标为 `dev`。
- `content/*`：从 `content-lane` 切出，PR 目标为 `content-lane`。
- `main` 不接受人工 PR。

分支保护、ruleset、CODEOWNERS 和 `branch-policy` 尚在配置中。在保护生效前，仍按上面的约定操作。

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
| `tests/` | 自动化测试；待创建 |
| `.github/workflows/` | CI、branch-policy、promotion、发布流水线；待创建 |
| `docs/` | 设计文档；待创建 |
| `privacy/` | 开发者本地隐私信息，Git 忽略；不随仓库分发 |
| `AGENTS.md` | 人类与自动化代理的操作边界 |

## 团队与权限

- `dev-team`：负责开发类 PR，合并到 `dev`。
- `review-team`：负责内容类 PR，合并到 `content-lane`。
- 两个团队都不应拥有仓库 Admin 权限；Admin 可以绕过受保护分支限制。
- `main` 的写入权限只给 promotion bot。

`review-team` 和 promotion bot 尚未创建。

## 本地开发

当前没有可运行的应用，也没有安装依赖或执行测试的命令。目标运行时是 Node.js 24；具体命令在业务代码落地后补充。

不要执行旧仓库的 `npm start`、`npm test`、转换 CLI 或部署脚本——它们不属于这个仓库。

## 隐私

`privacy/` 是本地目录，用于存放开发者的隐私信息，例如个人访问令牌、本地环境值、个人备注、临时截图或日志。它已被 `.gitignore` 忽略，不会提交，也不会随 clone 出现。

处理规则见 [AGENTS.md](AGENTS.md) 第 5 节。

## 文档

- [AGENTS.md](AGENTS.md)：项目边界、分支约定、隐私处理和代理规则
- [旧仓库归档](https://github.com/mmw-devs/mmw-review-system-archive)：飞书 H5 旧实现和旧文档，仅作历史参考
