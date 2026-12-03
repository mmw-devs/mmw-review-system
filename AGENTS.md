# AGENTS.md

本文件面向在本仓库工作的人类与自动化代理，说明项目是什么、当前处于什么阶段，以及哪些边界不能越过。项目事实以 [README](README.md) 为准；安全与隐私约束以本文件为准。

## 1. 项目是什么

`mmw-review-system` 是 MMW 攻略组攻略审核系统的 GitHub Actions 重构版。目标是把攻略内容经过人工审核后，转换成可校验的 JSON 和图片资源，并由 GitHub Actions 完成校验、构建和发布。

这是一个从零开始的重构项目：

- 旧实现是基于飞书 H5 应用的审核服务，已归档到 [mmw-review-system-archive](https://github.com/mmw-devs/mmw-review-system-archive)。
- 本仓库不继承旧实现的代码、文档和部署配置。
- 当前只有 README、AGENTS.md、`.gitignore`、`content/` 占位，以及 `branch-policy`、`promote-main` 两个治理 workflow；没有可运行业务代码，也没有业务 CI 或发布流水线。
- 不要把旧仓库的文件直接复制进来。需要复用某段设计或文档时，先说明来源、复用范围和改造方案，作为一个独立变更提交。

## 2. 内容与开发分离

仓库里的改动分两类，提交时必须分开：

- **内容类**：攻略数据、图片资源等内容文件，统一放在 `content/` 下。具体格式在重构设计中确定后补充。
- **开发类**：`src/`、`tests/`、`schemas/`、`docs/`、`.github/` 等代码、测试、契约、文档和流水线改动。

一个 PR 只能属于一类。内容 PR 不修改 `content/` 以外的文件；开发 PR 不修改 `content/` 下的文件。两类 PR 使用不同的目标分支。

## 3. 分支与合并（目标模型）

`dev` 和 `content-lane` 已启用分支保护：必需 `branch-policy` 检查、1 个批准、code owner review、只允许对应团队合并。`main` 由 ruleset `main-promotion-only` 限制为只允许 promotion deploy key 更新；管理员也不能直接 push。`CODEOWNERS` 已生效。

| 分支 | 用途 | 谁可以合并 |
| --- | --- | --- |
| `main` | 稳定合集，只由 promotion bot 更新 | 只有 promotion bot |
| `dev` | 开发集成分支（开发 lane） | `dev-team` |
| `content-lane` | 内容集成分支（内容 lane） | `review-team` |

短分支：

- `feat/*`、`fix/*`、`chore/*`、`agent/*` 从 `dev` 切出，PR 目标为 `dev`。
- `content/*` 从 `content-lane` 切出，PR 目标为 `content-lane`。
- 其他分支名、错误的目标分支或越界改动，由 `branch-policy` 检查拒绝并关闭 PR；该检查已生效。

不要直接 push `main`。不要绕过 PR 往 `dev` 或 `content-lane` 推。不要修改分支保护、ruleset 或 CODEOWNERS 来放宽权限；这类改动先提 issue 或找仓库管理员。

`review-team` 已创建（当前只有 `weunimix` 一名成员，内容 PR 还需要另一名审核人才能满足批准要求）；`branch-policy` 和 `promote-main` 已实现。不要把它们写成“已经完成端到端验证”或“已经发布”。

## 4. 本地开发

当前没有可运行的应用，也没有安装依赖、运行测试或构建的命令。

- 目标运行时是 Node.js 24。
- 不要执行旧仓库的 `npm start`、`npm test`、转换 CLI 或部署脚本。
- 不要编造 `npm test`、`npm run build`、`npm run lint` 等命令，也不要把未配置的检查报告为通过。
- 业务代码落地后，在本节补充真实命令。

## 5. `privacy/` 目录

仓库根目录使用 `privacy/` 目录，用来**在本机保存开发者的隐私信息**，例如个人访问令牌、本地环境值、个人备注、临时截图或日志。它不是项目代码，也不是共享资料。未来所有隐私类文件都默认保存到这里。

### 5.1 Git 状态

- `privacy/` 已被 `.gitignore` 忽略（规则：`/privacy/`）。
- 它不会出现在 git 历史里，也不会随 clone 出现在别人的机器上。
- 根目录没有 `privacy/` 时，在写入任何隐私类文件前自动创建：`mkdir -p privacy`。不要求用户手动创建。
- 永远不要用 `git add -f` 把它加进版本库。
- 可用 `git check-ignore -v privacy/` 确认忽略规则生效。

### 5.2 处理规则

1. **自动归档**：任何需要本地保存的隐私类文件，先确保 `privacy/` 存在（不存在就执行 `mkdir -p privacy`），再写入该目录；不要写到仓库根目录或其他被跟踪目录。
2. **不提交**：不要把 `privacy/` 下的任何文件、内容或绝对路径写进被 git 跟踪的文件。
3. **不主动读取**：代理不要用 `ls`、`find`、`grep`、`cat` 等方式扫描或读取 `privacy/`。只有用户明确要求查看某个具体文件、且该文件对当前任务确有必要时，才读取那一个文件；读到的敏感值不要复述到对话、PR、issue 或日志里。
4. **不作为依赖**：构建、测试、CI 和 workflow 不得依赖 `privacy/`。CI 需要密钥时使用 GitHub Actions Secrets；本地开发使用 `.env.local` 等已被忽略的本地配置。
5. **不推断**：`privacy/` 缺失或为空时，不要猜测里面有什么，也不要从公开来源推断个人凭据。
6. **不共享**：`privacy/` 的备份、同步和共享由开发者自己负责，不走本仓库。

## 6. 代理不要做的事

- 不要提交任何密钥、令牌、生产地址、个人隐私数据。
- 不要直接 push `main`，不要绕过 PR 合并。
- 不要把内容改动和开发改动混在同一个 PR。
- 不要把旧仓库的实现文件、文档或部署配置搬回本仓库。
- 不要伪造命令输出、测试结果或“已部署/已生效”的结论。未执行的只能写“待执行”。
- 不要为了让检查通过而删除测试、放宽校验或修改忽略规则。
- 不要读取、复制、上传或总结 `privacy/` 的内容。
- 不要创建或修改 `main` 的写入权限、分支保护或 promotion bot，除非任务明确要求。

## 7. 相关文档

- [README](README.md)：项目目标、目标流程、分支模型和当前状态
- [旧仓库归档](https://github.com/mmw-devs/mmw-review-system-archive)：飞书 H5 旧实现和旧文档，仅作历史参考
- [content/README.md](content/README.md)：内容目录的当前占位说明
