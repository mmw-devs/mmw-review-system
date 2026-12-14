# MMW 攻略审核系统

这是 MMW 攻略组攻略审核系统的 GitHub Actions 重构版，只服务组内的攻略作者与审核人员。系统把作者在飞书文档中写好的攻略（以 `.docx` 导入）转换成符合内容 schema 的 JSON，自动处理结构问题并输出问题清单，再由审核人员在 GitHub Pull Request 中判断内容问题；审核通过的 JSON 保存在 `content/`，由独立的攻略站编译成 Astro 页面发布。旧实现基于飞书 H5 应用，已归档到 [mmw-review-system-archive](https://github.com/mmw-devs/mmw-review-system-archive)；本仓库从零开始，不继承旧实现的代码、文档和部署配置。

## 项目定位

- **服务对象**：MMW 攻略组内部的攻略作者与审核人员，暂时不对外提供投稿入口。
- **系统做什么**：把 `.docx` 攻略转换成符合 schema 的 JSON，转换时自动处理结构问题并保留问题清单；在 GitHub Pull Request 中由人判断内容问题；合并后把 JSON 和图片资源保存在 `content/`。
- **系统不做什么**：目前不提供攻略撰写功能，不渲染站点页面，不承担最终发布。
- **职责分界**：结构问题由机器处理，内容问题由人判断。系统负责到「产出审核通过、结构合规的 JSON」为止；攻略站是独立仓库，负责把 JSON 编译成 Astro 页面。
- **与下游的关系**：本仓库当前只产出 JSON，由人工交给攻略站；未来改为跨仓库事件触发。攻略站的发布流程不在本仓库实现。

## 项目目标

把攻略内容经过「自动结构处理 + 人工内容审核」后，产出可校验的 JSON 和图片资源，并由本仓库的 GitHub Actions 完成内容校验；站点的构建与发布由攻略站完成。审核入口保持为 GitHub Pull Request，不再恢复飞书 H5 页面。

## 当前状态

仓库处于重构起点。当前具备项目说明、协作边界、`content/` 目录占位、分支与看板治理、Issue/PR 表单与格式校验、投稿资格检查、分支清理，以及 TypeScript 编写的 GitHub Actions 自动化源码和离线回归。`.docx` 转换器、内容 schema、结构自动分析与问题清单、内容校验流水线还没有落地。

分支治理已经生效；目标流程中的"`.docx` 转换、结构处理、内容校验"仍是目标模型，不是已实现的能力。站点渲染与最终发布由攻略站负责，不属于本仓库的能力范围。

## 目标流程

1. **撰写与导出**：作者在飞书文档中完成攻略，导出 `.docx`。
2. **转换**：把 `.docx` 转换成符合内容 schema 的 JSON，自动修正结构问题并保留问题清单，不做二次确认。
3. **内容 PR**：内容改动走内容 PR，合并进 `lane/content`。审核人员在 PR 中判断内容问题，结构问题已在转换阶段处理。
4. **开发 PR**：开发改动走开发 PR，合并进 `lane/dev`。
5. **晋级**：PR 合并进集成分支后，`promote-main` 把 `lane/dev` 或 `lane/content` 合并到 `main`；`main` 只接受 promotion deploy key 的更新。
6. **发布**：攻略站从 `content/` 取得审核通过的 JSON，编译为 Astro 页面并发布。当前由人工传递 JSON，未来改为跨仓库事件触发。

分支名、目标分支、路径边界、投稿资格、审核与合并的规则只在 [Issue、PR 与审核规范](docs/board-card-spec.md) 里定义；机器怎么检查见 [投稿资格检查与分支清理的实现说明](docs/branch-permissions.md)。`branch-policy` 和 promotion bot 已实现；`.docx` 转换、结构处理与内容校验仍待业务代码落地。

## 仓库结构

| 路径 | 说明 |
| --- | --- |
| `content/` | 审核通过的攻略 JSON 及其引用的图片资源；当前为占位说明 |
| `src/github/` | GitHub Actions 自动化的 TypeScript 源码：分支策略、分支清理、看板同步；业务代码待创建 |
| `schemas/` | 内容格式契约；待创建 |
| `tests/` | GitHub Actions 自动化的离线回归；业务测试待补充 |
| `.github/workflows/` | `branch-policy`、`branch-policy-tests`、`branch-cleanup`、`promote-main`、`project-sync`；内容校验流水线待创建；站点发布由攻略站负责 |
| `.github/scripts/` | `src/github/` 编译出的 Actions 入口；由 `npm run build` 生成，不要手改 |
| `.github/ISSUE_TEMPLATE/` | 开发、内容、基础设施三类 Issue 表单；关闭空白 Issue |
| `.github/pull_request_template.md` | PR 描述的预填文本 |
| `.github/CODEOWNERS` | 内容目录归 `review-team`，其余归 `dev-team` |
| `docs/board-card-spec.md` | Issue、PR 与审核规范；协作规则的唯一来源 |
| `docs/branch-permissions.md` | 投稿资格检查与分支清理的实现说明 |
| `docs/` | 其余长期有效的客观项目文档；禁止放临时日志或进度报告 |
| `privacy/` | 开发者本地隐私信息，Git 忽略；不随仓库分发 |
| `AGENTS.md` | 人类与自动化代理的操作边界 |

## 看板

- 项目：[mmw-review-system 看板](https://github.com/orgs/mmw-devs/projects/5)。它是组织所有的 Project，通过 `repositoryId` 链接到本仓库；GitHub 没有仓库所有的 Projects v2。
- 看板 item 是本仓库 Issue 或 PR 的引用，不是独立于它们的对象。字段和状态流转见 [Issue、PR 与审核规范](docs/board-card-spec.md) 第 8 节。
- `project-sync` 自动把 Issue 和 PR 加入看板，并按事件设置 Status、Area、Lane；Kind、Priority、Size 需要人工填写。

## 本地开发

当前没有可运行的业务应用。GitHub Actions 自动化使用 TypeScript，目标运行时是 Node.js 24。安装开发依赖后，一次运行类型检查、离线回归、构建和产物一致性检查：

```text
npm ci
npm run check
```

`npm run build` 会把 `src/github/*.ts` 编译到 `.github/scripts/*.js`；后者是交给 `actions/github-script` 的入口，必须随源码一起提交。`npm run check` 在构建后执行 `git diff --exit-code -- .github/scripts`，源码改了但产物没更新时失败。

这些测试检查投稿策略、标题与描述校验、故障处理和分支清理选择，不能代替真实账号的合并权限验收。内容转换与校验的测试和命令仍待业务代码落地后补充；站点构建与发布命令不在本仓库。

不要执行旧仓库的 `npm start`、`npm test`、转换 CLI 或部署脚本——它们不属于这个仓库。

## 隐私

`privacy/` 是本地目录，用于存放开发者的隐私信息，例如个人访问令牌、本地环境值、个人备注、临时截图或日志。它已被 `.gitignore` 忽略，不会提交，也不会随 clone 出现。

处理规则见 [AGENTS.md](AGENTS.md) 第 4 节。

## 文档

- [系统设计](docs/system-design.md)说明转换、人工审核与攻略站发布的职责。
- [文档解析规则](docs/document-to-json-parsing-rules.md)说明 Word 标题、正文和图片如何归入攻略。
- [攻略 JSON 规范](docs/strategy-json-format.md)定义字段和引用规则，可对照[完整示例](docs/examples/strategy.v1.json)阅读。
- [Issue、PR 与审核规范](docs/board-card-spec.md)：分支、路径、团队、标题、描述、Issue 必填项、审核与合并、看板字段与状态
- [投稿资格检查与分支清理的实现说明](docs/branch-permissions.md)：检查怎么运行、凭证、竞态边界、CI 与 GitHub 的职责
- [AGENTS.md](AGENTS.md)：项目边界、隐私处理和代理规则
- [旧仓库归档](https://github.com/mmw-devs/mmw-review-system-archive)：飞书 H5 旧实现和旧文档，仅作历史参考
