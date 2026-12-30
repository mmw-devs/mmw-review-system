# AGENTS.md

本文件面向在本仓库工作的人类与自动化代理，说明项目是什么、当前处于什么阶段，以及哪些边界不能越过。项目事实以 [README](README.md) 为准；协作规则以 [Issue、PR 与审核规范](docs/board-card-spec.md) 为准；安全与隐私约束以本文件为准。

## 1. 项目是什么

`mmw-review-system` 是 MMW 攻略组攻略审核系统的 GitHub Actions 重构版，只服务组内作者与审核人员。目标是把 `.docx` 攻略转换成符合 schema 的 JSON（自动处理结构问题并保留问题清单），经 GitHub Pull Request 完成内容审核后保存在 `content/`，再由独立的攻略站编译成 Astro 页面发布。`.docx` 转换、结构处理与内容校验由本仓库承担；站点渲染与最终发布不在本仓库。

这是一个从零开始的重构项目：

- 旧实现是基于飞书 H5 应用的审核服务，已归档到 [mmw-review-system-archive](https://github.com/mmw-devs/mmw-review-system-archive)。
- 本仓库不继承旧实现的代码、文档和部署配置。
- 当前具备项目说明、`content/` 占位、分支与看板治理、Issue/PR 表单与格式校验、投稿资格检查、内容 PR 审核门禁（含 mmw-tools 机器人提交路径）、分支清理，以及 TypeScript 编写的 GitHub Actions 自动化、Word 转换器、攻略数据校验和离线回归。转换器只产出待审核候选包；内容 PR 提交后由 `content-json-validation` 校验 JSON、样式与资源并发布带位置的评论，供提交代理修正格式；免安装本地工具尚未实现。
- 不要把旧仓库的文件直接复制进来。需要复用某段设计或文档时，先说明来源、复用范围和改造方案，作为一个独立变更提交。

## 2. 协作规则在哪里

Issue、PR、审核与合并、看板字段的规则只在 [Issue、PR 与审核规范](docs/board-card-spec.md) 里定义，本文件不重复；改动分类、文档时效和 PR 语言也都在那里。代理在本仓库工作时要遵守的边界见第 5 节。

开工前按这张表定位要读哪一节：

| 要做的事 | 先读 |
| --- | --- |
| 判断改动属于内容还是开发、从哪条分支切 | 规范 §2 分支与路径 |
| 确认自己有没有投稿资格、谁负责合并 | 规范 §3 团队、投稿资格与合并资格 |
| 起标题、写提交信息 | 规范 §4 标题与提交信息 |
| 提 Issue（开发 / 内容 / 基础设施） | 规范 §5 Issue |
| 写 PR 描述并自查 | 规范 §6 PR |
| 审核别人的 PR、写评审意见 | 规范 §7 审核与合并 |
| 改看板字段与状态 | 规范 §8 看板字段与状态 |
| 查某个检查是谁在跑、怎么跑 | 规范 §1 规则由谁执行、§9 自动化 |

投稿资格、分支和路径检查以 `src/github/branch-policy.ts` 为准。

## 3. 本地开发

转换器与 GitHub Actions 自动化使用 TypeScript。用 `npm ci` 安装依赖后运行 `npm run check`。`src/github/` 是源码，`.github/scripts/` 是 `npm run build` 生成的 Actions 入口，源码和产物必须一起提交。

- 目标运行时是 Node.js 24。
- 内容模型、结构与业务规则校验及其测试统一使用 TypeScript，纳入 `npm run typecheck` 和回归测试。投稿者不要求编写 TypeScript；对输入的 Word、元信息和配置必须执行运行时校验，不能用编译期类型检查代替。
- 不要执行旧仓库的 `npm start`、`npm test`、转换 CLI 或部署脚本。
- 不要编造 `npm test`、`npm run build`、`npm run lint` 等命令，也不要把未配置的检查报告为通过。
- 离线权限回归不等于真实团队、分支保护或多人合并流程验证；不可混淆。
- 单篇运行 `npm run convert:word -- --input guide.docx --metadata submission.json --out result`，分卷改用 `--volumes 目录`。参数和退出码见 [README](README.md#本地转换-word-攻略)。
- 本地转换只生成待审核候选包，不得把候选包当作已审核内容。

## 4. `privacy/` 目录

仓库根目录使用 `privacy/` 目录，用来**在本机保存开发者的隐私信息**，例如个人访问令牌、本地环境值、个人备注、临时截图或日志。它不是项目代码，也不是共享资料。未来所有隐私类文件都默认保存到这里。

### 4.1 Git 状态

- `privacy/` 已被 `.gitignore` 忽略（规则：`/privacy/`）。
- 它不会出现在 git 历史里，也不会随 clone 出现在别人的机器上。
- 根目录没有 `privacy/` 时，在写入任何隐私类文件前自动创建：`mkdir -p privacy`。不要求用户手动创建。
- 永远不要用 `git add -f` 把它加进版本库。
- 可用 `git check-ignore -v privacy/` 确认忽略规则生效。

### 4.2 处理规则

1. **自动归档**：任何需要本地保存的隐私类文件，先确保 `privacy/` 存在（不存在就执行 `mkdir -p privacy`），再写入该目录；不要写到仓库根目录或其他被跟踪目录。
2. **不提交**：不要把 `privacy/` 下的任何文件、内容或绝对路径写进被 git 跟踪的文件。
3. **不主动读取**：代理不要用 `ls`、`find`、`grep`、`cat` 等方式扫描或读取 `privacy/`。只有用户明确要求查看某个具体文件、且该文件对当前任务确有必要时，才读取那一个文件；读到的敏感值不要复述到对话、PR、issue 或日志里。
4. **不作为依赖**：构建、测试、CI 和 workflow 不得依赖 `privacy/`。CI 需要密钥时使用 GitHub Actions Secrets；本地开发使用 `.env.local` 等已被忽略的本地配置。
5. **不推断**：`privacy/` 缺失或为空时，不要猜测里面有什么，也不要从公开来源推断个人凭据。
6. **不共享**：`privacy/` 的备份、同步和共享由开发者自己负责，不走本仓库。

## 5. 代理不要做的事

- 不要提交任何密钥、令牌、生产地址、个人隐私数据。
- 不要直接 push `main`，不要绕过 PR 合并。
- 不要为了放宽权限而修改分支保护、ruleset 或 `CODEOWNERS`；这类改动先提 Issue 或找仓库管理员。
- 不要把内容改动和开发改动混在同一个 PR。
- 不要把旧仓库的实现文件、文档或部署配置搬回本仓库。
- 不要手改 `.github/scripts/*.js`；它们是 `src/github/*.ts` 的构建产物，修改源码后运行 `npm run build`。
- 不要伪造命令输出、测试结果或"已部署/已生效"的结论。未执行的只能写"待执行"。
- 不要为了让检查通过而删除测试、放宽校验或修改忽略规则。
- 不要把带时效性的临时文档、运行日志、调试记录或进度报告提交到 GitHub；规则见规范第 6 节。
- 不要用英文写 PR 的描述、讨论或标题正文（Conventional Commits 的英文类型前缀、可选英文作用域与代码标识符除外）；规则见规范第 4、6 节。
- 不要读取、复制、上传或总结 `privacy/` 的内容。
- 不要创建或修改 `main` 的写入权限、分支保护或 promotion bot，除非任务明确要求。

## 6. 相关文档

- [README](README.md)：项目目标、目标流程和当前状态
- [Issue、PR 与审核规范](docs/board-card-spec.md)：分支、路径、团队、标题与提交信息、描述、Issue 必填项、审核与合并、看板字段与状态
- [投稿资格检查与分支清理的实现说明](docs/branch-permissions.md)：检查怎么运行、凭证和竞态边界
- [文档转 JSON 的解析规则](docs/document-to-json-parsing-rules.md)与[攻略 JSON 规范](docs/strategy-json-format.md)分别定义输入和输出。
- [内容 PR 的 JSON 规范校验](docs/content-json-validation.md)：校验范围、评论和提交状态、提交代理如何按报告修正格式。
- [旧仓库归档](https://github.com/mmw-devs/mmw-review-system-archive)：飞书 H5 旧实现和旧文档，仅作历史参考
