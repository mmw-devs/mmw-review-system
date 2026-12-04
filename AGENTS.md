# AGENTS.md

本文件面向在本仓库工作的人类与自动化代理，说明项目是什么、当前处于什么阶段，以及哪些边界不能越过。项目事实以 [README](README.md) 为准；安全与隐私约束以本文件为准。

## 1. 项目是什么

`mmw-review-system` 是 MMW 攻略组攻略审核系统的 GitHub Actions 重构版。目标是把攻略内容经过人工审核后，转换成可校验的 JSON 和图片资源，并由 GitHub Actions 完成校验、构建和发布。

这是一个从零开始的重构项目：

- 旧实现是基于飞书 H5 应用的审核服务，已归档到 [mmw-review-system-archive](https://github.com/mmw-devs/mmw-review-system-archive)。
- 本仓库不继承旧实现的代码、文档和部署配置。
- 当前具备项目说明、`content/` 占位、分支与看板治理、Issue/PR 表单与格式校验、投稿资格检查、分支清理，以及 TypeScript 编写的 GitHub Actions 自动化源码和离线回归；没有可运行业务代码，也没有业务 CI 或发布流水线。
- 不要把旧仓库的文件直接复制进来。需要复用某段设计或文档时，先说明来源、复用范围和改造方案，作为一个独立变更提交。

## 2. 内容与开发分离

仓库里的改动分两类，提交时必须分开：

- **内容类**：攻略数据、图片资源等内容文件，统一放在 `content/` 下。具体格式在重构设计中确定后补充。
- **开发类**：`src/`、`tests/`、`schemas/`、`docs/`、`.github/` 等代码、测试、契约、文档和流水线改动。

一个 PR 只能属于一类。内容 PR 不修改 `content/` 以外的文件；开发 PR 不修改 `content/` 下的文件。两类 PR 使用不同的目标分支。

### 2.1 文档与日志的时效性边界

- 禁止把带时效性的、临时性的文档、日志提交到 GitHub。包括但不限于：运行日志、调试记录、一次性排查笔记、按日期命名的进度或状态报告、会议速记、临时方案草稿、生成的报告或截图。
- `docs/` 只存放真实的、客观的、对项目本身的描述性文档，例如架构说明、模块职责、接口或数据契约、长期有效的设计决策。文档必须能脱离某次会话独立成立，不依赖“今天”“本周”“刚才”这类时间上下文。
- 需要保留临时信息时，放在 PR 描述或评论、issue、Actions 日志或本地 `privacy/`，不要写进 `docs/` 或任何被跟踪目录。
- 无法判断是否长期有效时，先不要提交；在 PR 中说明，由维护者决定是否沉淀为正式文档。

### 2.2 PR 语言

- 所有 PR 的标题、描述和讨论必须使用中文。代码、命令、日志、文件路径和标识符可以保留英文。
- 不要使用英文标题或中英混排的模板句；中文表达不清时，可以在括号内保留必要的英文术语。

## 3. 分支与合并（目标模型）

`lane/dev` 和 `lane/content` 已启用分支保护：必需 `branch-policy` 检查、1 个批准、code owner review、只允许对应团队合并。`main` 由 ruleset `main-promotion-only` 限制为只允许 promotion deploy key 更新；管理员也不能直接 push。`CODEOWNERS` 已生效。

长期分支统一放在 `lane/` 下，`main` 是唯一的主干；短分支按改动类型加前缀。这样长期分支和短分支各有稳定前缀，不会互相混淆。

| 分支 | 用途 | 谁可以合并 |
| --- | --- | --- |
| `main` | 稳定合集，只由 promotion bot 更新 | 只有 promotion bot |
| `lane/dev` | 开发集成分支（开发 lane） | `dev-team` |
| `lane/content` | 内容集成分支（内容 lane） | `review-team` |

短分支：

- `feat/*`、`fix/*`、`chore/*`、`agent/*` 从 `lane/dev` 切出，PR 目标为 `lane/dev`。
- `content/*` 从 `lane/content` 切出，PR 目标为 `lane/content`。
- 其他分支名、错误的目标分支或越界改动，由 `branch-policy` 检查拒绝并关闭 PR；该检查已生效。
- 标题建议使用 `[区域] 动词 + 对象`，正文按改动规模说明变更、原因、验证和风险；小改动可用简短段落，不强制固定章节和字数。纯格式偏差仅提示，不阻止合并。内容 PR 仍需 `## 来源与授权`，缺少时检查失败并保留 PR。

投稿资格与合并资格分开：`dev-team` 或 `review-team` 任一有效成员均可提交符合上述分支、路径约定的两类 PR；只有目标 lane 对应团队可以审核合并。没有有效团队身份的作者不能通过投稿检查；身份查询失败时检查失败但保留 PR。检查按 PR 作者数字用户 ID 判断，不按操作或重跑人员判断。详细边界见 [投稿、审核与合并权限](docs/branch-permissions.md)。

不要直接 push `main`。不要绕过 PR 往 `lane/dev` 或 `lane/content` 推。不要修改分支保护、ruleset 或 CODEOWNERS 来放宽权限；这类改动先提 issue 或找仓库管理员。

内容 PR 仍需作者之外的一名审核人；成员不足时按 bootstrap 例外处理。`branch-policy`、`branch-cleanup`、`promote-main` 和 `project-sync` 已实现；`branch-cleanup` 的定时任务只在默认分支 `main` 上运行。不要把它们写成“已经完成端到端验证”或“已经发布”。

## 4. 本地开发

当前没有可运行的业务应用，也没有业务依赖安装、业务测试或构建命令。GitHub Actions 自动化使用 TypeScript；安装开发依赖后运行 `npm ci && npm run check`。`src/github/` 是源码，`.github/scripts/` 是 `npm run build` 生成的 Actions 入口，源码和产物必须一起提交。

- 目标运行时是 Node.js 24。
- 后续内容模型的类型定义、格式与结构校验、业务规则校验及其测试统一使用 TypeScript，纳入 `npm run typecheck` 和相应回归测试。投稿文件的格式另行确定，不要求投稿者编写 TypeScript；对上传文件必须执行运行时校验，不能用编译期类型检查代替。
- 不要执行旧仓库的 `npm start`、`npm test`、转换 CLI 或部署脚本。
- 不要编造 `npm test`、`npm run build`、`npm run lint` 等命令，也不要把未配置的检查报告为通过。
- 离线权限回归不等于真实团队、分支保护或多人合并流程验证；不可混淆。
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
- 不要手改 `.github/scripts/*.js`；它们是 `src/github/*.ts` 的构建产物，修改源码后运行 `npm run build`。
- 不要伪造命令输出、测试结果或“已部署/已生效”的结论。未执行的只能写“待执行”。
- 不要为了让检查通过而删除测试、放宽校验或修改忽略规则。
- 不要把带时效性的临时文档、运行日志、调试记录或进度报告提交到 GitHub；`docs/` 只放长期有效的客观项目文档。
- PR 的标题、描述和讨论必须使用中文；不要用英文标题代替。
- 不要读取、复制、上传或总结 `privacy/` 的内容。
- 不要创建或修改 `main` 的写入权限、分支保护或 promotion bot，除非任务明确要求。

## 7. 相关文档

- [README](README.md)：项目目标、目标流程、分支模型和当前状态
- [旧仓库归档](https://github.com/mmw-devs/mmw-review-system-archive)：飞书 H5 旧实现和旧文档，仅作历史参考
- [content/README.md](content/README.md)：内容目录的当前占位说明
- [看板卡片与 Issue/PR 规范](docs/board-card-spec.md)：字段、标题、描述章节与自动化落地
- [投稿、审核与合并权限](docs/branch-permissions.md)：投稿资格、团队审核合并与检查边界
