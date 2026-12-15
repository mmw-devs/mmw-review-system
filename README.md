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

仓库已实现分支与看板治理、投稿资格检查和 Word 转 JSON。转换器支持单篇和分卷，生成待审核的 JSON、样式、图片和问题清单。可在[本地转换](#本地转换-word-攻略)，也可在工作流启用后[通过内容 PR 提交 Word](#通过内容-pr-提交-word)。

Word 投稿流程目前只生成候选包，尚未接入审核通过后的正式入库。直接合并包含 Word 的 PR 会保留源文档，不会自动把它替换成 JSON。站点渲染和发布由独立攻略站负责。

## 目标流程

1. **撰写与导出**：作者在飞书文档中完成攻略，导出 `.docx`。
2. **转换**：把 `.docx` 转换成符合内容 schema 的 JSON，自动修正结构问题并保留问题清单，不做二次确认。
3. **内容 PR**：内容改动走内容 PR，合并进 `lane/content`。审核人员在 PR 中判断内容问题，结构问题已在转换阶段处理。
4. **开发 PR**：开发改动走开发 PR，合并进 `lane/dev`。
5. **晋级**：PR 合并进集成分支后，`promote-main` 把 `lane/dev` 或 `lane/content` 合并到 `main`；`main` 只接受 promotion deploy key 的更新。
6. **发布**：攻略站从 `content/` 取得审核通过的 JSON，编译为 Astro 页面并发布。当前由人工传递 JSON，未来改为跨仓库事件触发。

分支名、目标分支、路径边界、投稿资格、审核与合并的规则只在 [Issue、PR 与审核规范](docs/board-card-spec.md) 里定义；机器怎么检查见 [投稿资格检查与分支清理的实现说明](docs/branch-permissions.md)。`branch-policy` 通过后，Word 投稿会单独执行转换与校验。

## 仓库结构

| 路径 | 说明 |
| --- | --- |
| `content/` | Word 投稿目录及审核通过的攻略 JSON 和图片资源 |
| `src/github/` | 分支策略、分支清理和看板同步 |
| `src/content/` | 攻略数据运行时校验、结构 ID 解析与比较 |
| `src/word-to-json/` | 读取投稿、解析 DOCX、转换内容、检查完整性并写入候选包 |
| `config/word/` | 默认解析配置和按副本指定的标题归属规则 |
| `schemas/` | 内容格式契约；待创建 |
| `tests/` | GitHub Actions 自动化、内容契约与 Word 转换的离线回归 |
| `.github/workflows/` | `branch-policy`、`branch-policy-tests`、`branch-cleanup`、`promote-main`、`project-sync`；其中 `branch-policy` 工作流包含 Word 投稿转换 |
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

转换器和 GitHub Actions 自动化使用 TypeScript，目标运行时是 Node.js 24。以下命令安装开发依赖，执行类型检查、离线回归、构建和产物一致性检查。

```text
npm ci
npm run check
```

`npm run build` 会把 `src/github/*.ts` 编译到 `.github/scripts/*.js`；后者是交给 `actions/github-script` 的入口，必须随源码一起提交。`npm run check` 在构建后执行 `git diff --exit-code -- .github/scripts`，源码改了但产物没更新时失败。

离线测试覆盖投稿策略、标题与描述校验、故障处理、分支清理、Word 解析、原文完整性和候选包交付。真实账号权限和线上投稿仍需在 GitHub 验证。

不要执行旧仓库的 `npm start`、`npm test`、转换 CLI 或部署脚本——它们不属于这个仓库。

### 本地转换 Word 攻略

准备完整的 Word 攻略和 UTF-8 编码的 `submission.json`。最小元信息为 `{"duty":"demo","name":"示例副本"}`。副本短 ID 使用小写字母、数字和分隔用的下划线。文档标题从 Word 读取，阶段使用带 P 编号的标题，例如一级标题「P1」。

```text
npm run convert:word -- --input guide.docx --metadata submission.json --out result
```

分卷时，将概述和全部阶段放入一个只含这些文件的目录，改用 `--volumes`。也可对每个文件重复传入 `--input`。文件名使用 `overview.docx`、`p1.docx`、`p2.docx` 等，或使用统一前缀，如 `妖星切分_概述.docx`、`妖星切分_P1.docx`、`妖星切分_P2.docx`。概述放文档标题和引言。阶段从 P1 连续编号，每卷首个非空段落须为对应阶段的标题。转换器按阶段编号合并，跨卷复用相同图片，在清单中分别记录各卷的摘要和来源位置。

```text
npm run convert:word -- --volumes guide --metadata submission.json --config config/word/yaoxing.json --out result
```

默认读取 Word 的「标题」或 Title 样式。若模板明确规定首个非空普通文本段落就是文档标题，增加 `--config config.json`，文件内容为 `{"title":"first-text"}`。配置由运行者提供，可按需增加以下字段。

| 字段 | 示例及用途 |
| --- | --- |
| `headings` | `{"自定义机制":2}` 将段落样式名或 ID 映射到标题级别 |
| `headingRules` | `[{"phase":"3","title":"P3 补充原文","role":"continue-phase"},{"phase":"4","title":"P4 流程处理图","role":"shared-summary"}]` 按阶段和完整标题指定已核对的归属 |
| `codeStyles` | `["Code","Macro","代码","宏"]` 指定保留换行与空白的代码段落样式 |
| `routes` | `{"demo-p1":"/demo/p1"}` 为跨页书签提供目标页路径 |
| `attachments` | `{"cover":"images/cover.png"}` 供元信息中的 `"banner":"cover"` 引用，相对路径基于配置文件目录 |

`continue-phase` 将同一阶段内再次出现的指定阶段标题作为新的机制标题，保留前一部分内容并继续编号。`shared-summary` 结束当前解法组，把总结标题和图文放入该组上级的独立正文块。配置仅用于已确认的标题，匹配时忽略空白并统一全半角。未匹配的配置、其他重复的独立阶段和归属不明的流程图仍会报错。

遇到字节完全相同的图片，终端逐组列出 `I_REUSE` 提醒和每处位置，包含 Word 包内文件名、所在章节及表格位置。图号按正文出现顺序从 1 开始，包含表格内图片，封面单列。每组只保存一份图片文件，各处图文、替代文字和显示尺寸分别保留。可用提醒中的资源 ID 在 `conversion.json` 中查找图片文件与全部来源路径。重复图片不阻塞转换。

输出目录必须尚不存在，且上级目录已存在。成功时写入 `strategy.json`、`assets/`、`guide.css` 与最后生成的 `conversion.json`。清单记录来源位置、问题和文件摘要。CSS 作用域为带有 `data-guide="demo"` 的容器，其中 `demo` 换成实际副本短 ID。

退出码 `0` 表示通过本地检查，`2` 表示候选包存在待核对的外观差异，`1` 表示失败。普通删除线和归属明确的标题偏差仅提示检查。未处理修订、归属不明、嵌入工作簿、浮动图形、标题自动编号等无法完整映射的内容会阻止交付。失败时请根据终端中的位置和问题码修正原文，勿使用缺少完整清单的目录。转换不会自行提交、合并或发布。

### 通过内容 PR 提交 Word

1. 从 `lane/content` 创建 `content/*` 分支。一个 Word 投稿 PR 只修改 `content/<副本短 ID>/` 下的 Word 文件。单篇命名为 `guide.docx`，分卷沿用上面的命名规则。两种方式不能混用。示例目录为 `content/yaoxing/`。
2. 向 `lane/content` 提交 PR，在模板中填写「来源与授权」和「攻略信息」。首次投稿须填写副本名称。副本简称、分类（`raid`、`ultimate`、`trial`）、攻略简介、原文档链接和视频攻略链接可选，每项一行。若目标分支已有同副本的合法 `strategy.json`，空白字段沿用已有值。已有封面的攻略暂不支持通过此入口更新。
3. 查看 PR 中的「Word 投稿转换」评论。评论列出本次提交、检查结果及重复图号。打开对应 Actions 运行记录可查看全部位置、失败原因或下载保留 7 天的候选包。核对提交版本和 PR 描述后再审核，普通删除线只提醒检查，外观差异需另行确认。

工作流仅在投稿资格、分支和路径检查通过后处理同仓库的 Word 投稿。只改一卷也会从本次提交读取完整攻略。读取每个文件时核对大小和 Git 对象摘要，单文件最多 100 MiB，全套最多 512 MiB，解压后合计最多 768 MiB。转换器和配置来自触发工作流的可信版本，优先使用 `config/word/<副本短 ID>.json`，缺省使用 `config/word/default.json`。默认投稿配置将第一个非空文本段落作为文档标题。

转换失败时不会交付候选包。转换任务与现有必需检查 `branch-policy` 分开，未新增分支保护要求。审核通过后的正式 JSON 和资源入库仍待接入。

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
