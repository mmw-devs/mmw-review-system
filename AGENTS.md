# AGENTS.md

本文件面向在本仓库工作的人类与自动化代理，说明项目是什么、当前处于什么阶段，以及哪些边界不能越过。项目事实以 [README](README.md) 和 `docs/` 为准；安全与隐私约束以本文件为准。

## 1. 项目是什么

`mmw-review-system` 是 MMW 攻略组的攻略审核与转换系统。它把攻略内容经过人工审核后，转换成可校验的 JSON 和图片资源，供网站读取和渲染。

当前仓库处于迁移期：

- 旧实现是飞书 H5 审核服务，直接调用飞书 API，代码仍在 `src/` 中，作为迁移参考保留。
- 新目标是以 GitHub 仓库和 Pull Request 作为审核入口，以 GitHub Actions 作为校验、构建和发布流水线。
- 新流水线尚未完整落地。不要把旧 H5 服务当成新架构已经完成，也不要把计划中的 workflow 说成已经运行。

## 2. 内容与开发分离

仓库里的改动分两类，提交时必须分开：

- **内容类**：攻略数据、图片资源等内容文件，统一放在 `content/` 下。具体格式以 `schemas/` 和 `docs/` 为准。
- **开发类**：`src/`、`tests/`、`schemas/`、`docs/`、`.github/` 等代码、测试、契约和流水线改动。

一个 PR 只能属于一类。内容 PR 不修改 `content/` 以外的文件；开发 PR 不修改 `content/` 下的文件。两类 PR 使用不同的目标分支，详见下一节。

## 3. 分支与合并（目标模型）

分支保护尚在配置中。在保护生效前，仍按下面的约定操作，不要因为“还没拦住”就直接推 `main`。

| 分支 | 用途 | 谁可以合并 |
| --- | --- | --- |
| `main` | 稳定合集，只由 promotion bot 更新 | 只有 promotion bot |
| `dev` | 开发集成分支（开发 lane） | `dev-team` |
| `content-lane` | 内容集成分支（内容 lane） | `review-team` |

短分支：

- `feat/*`、`fix/*`、`chore/*`、`agent/*` 从 `dev` 切出，PR 目标为 `dev`。
- `content/*` 从 `content-lane` 切出，PR 目标为 `content-lane`。
- 其他分支名或错误的目标分支会被 `branch-policy` 检查拒绝并关闭 PR。

不要直接 push `main`。不要绕过 PR 往 `dev` 或 `content-lane` 推。不要修改分支保护、ruleset 或 CODEOWNERS 来放宽权限；这类改动先提 issue 或找仓库管理员。

## 4. 本地命令

当前（迁移前）可用的命令：

```bash
npm test                 # 转换器 + H5 服务测试
node tests/deployment.test.py   # 部署脚本离线测试，需要 python3
npm start                # 启动旧 H5 服务，需要 .env.local
npm run convert          # 旧 CLI 转换入口
```

- 运行环境：Node.js 24 或以上。
- 当前没有第三方运行依赖，不需要 `npm install`。
- 类型检查、Lint、构建命令尚未配置。不要把它们报告为“已通过”。

新流水线落地后，命令可能变化；以 `.github/workflows/` 和 README 为准。

## 5. `privacy/` 目录

仓库根目录有一个 `privacy/` 目录，用来**在本机保存开发者的隐私信息**，例如个人访问令牌、本地环境值、个人备注、临时截图或日志。它不是项目代码，也不是共享资料。

### 5.1 Git 状态

- `privacy/` 已被 `.gitignore` 忽略（规则：`/privacy/`）。
- 它不会出现在 git 历史里，也不会随 clone 出现在别人的机器上。
- 新 clone 后如需使用，在仓库根目录执行 `mkdir -p privacy` 自行创建。
- 永远不要用 `git add -f` 把它加进版本库。
- 可用 `git check-ignore -v privacy/` 确认忽略规则生效。

### 5.2 处理规则

1. **不提交**：不要把 `privacy/` 下的任何文件、内容或绝对路径写进被 git 跟踪的文件。
2. **不主动读取**：代理不要用 `ls`、`find`、`grep`、`cat` 等方式扫描或读取 `privacy/`。只有用户明确要求查看某个具体文件、且该文件对当前任务确有必要时，才读取那一个文件；读到的敏感值不要复述到对话、PR、issue 或日志里。
3. **不作为依赖**：构建、测试、CI 和 workflow 不得依赖 `privacy/`。CI 需要密钥时使用 GitHub Actions Secrets；本地开发使用 `.env.local` 等已被忽略的本地配置。
4. **不推断**：`privacy/` 缺失或为空时，不要猜测里面有什么，也不要从公开来源推断个人凭据。
5. **不共享**：`privacy/` 的备份、同步和共享由开发者自己负责，不走本仓库。
6. **与 `secrets/` 的区别**：`secrets/` 是旧 H5 生产部署遗留的本地敏感信息目录，同样被忽略；`privacy/` 范围更广，用于开发者个人隐私数据。两者都不得提交。

## 6. 代理不要做的事

- 不要提交任何密钥、令牌、生产地址、个人隐私数据。
- 不要直接 push `main`，不要绕过 PR 合并。
- 不要把内容改动和开发改动混在同一个 PR。
- 不要伪造命令输出、测试结果或“已部署/已生效”的结论。未执行的只能写“待执行”。
- 不要为了让检查通过而删除测试、放宽校验或修改忽略规则。
- 不要读取、复制、上传或总结 `privacy/` 的内容。
- 不要修改 `renovate.json` 把 major 升级改成自动合并，也不要把 Renovate 配置扩展到其他仓库。

## 7. 相关文档

- [README](README.md)：项目介绍和文档入口
- [H5 服务运行说明](docs/review-server.md)：旧实现的配置、使用和验证边界
- [JSON 结构](docs/strategy-json-format.md) 与 [JSON Schema](schemas/strategy.schema.json)：内容契约
- [部署手册](docs/deployment.md)：生产部署约束
- [CI](.github/workflows/ci.yml) 与 [部署 workflow](.github/workflows/deploy.yml)：当前流水线
