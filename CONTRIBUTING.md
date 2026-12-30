# 贡献规则

感谢你参与声音研究中心的维护。项目欢迎功能、修复、文档、测试和界面改进。所有贡献都通过 Pull Request 进入 `master`。

## 开始之前

- 新增功能或重构时，按模块职责放置代码，并核对对应的验收条件。参见[项目结构与代码规范](docs/project-structure.md)和[实施计划](docs/implementation-plan.md)。
- 先搜索现有 Issue 和 Pull Request，避免重复工作。
- 较大的功能或架构变更先创建 Issue，说明目标、范围和预期行为。
- 不要提交模型权重、用户音频、缓存、数据库、导出文件或本地环境路径。
- 不要在 Issue、日志或 PR 中公开密钥、令牌、密码或私人音频。

## 开发流程

没有写权限时，请先 Fork 仓库：

```bash
git clone https://github.com/<你的账号>/song-voice-studio.git
cd song-voice-studio
git remote add upstream https://github.com/jokingithub/song-voice-studio.git
git switch -c feat/your-change
```

有写权限时，从最新的 `master` 创建分支：

```bash
git clone https://github.com/jokingithub/song-voice-studio.git
cd song-voice-studio
git switch -c fix/your-change
```

不要直接在 `master` 上开发或推送。

## 分支命名

使用下面的前缀：

- `feat/` 新功能
- `fix/` 缺陷修复
- `docs/` 文档变更
- `refactor/` 重构
- `test/` 测试变更
- `chore/` 工具、依赖或维护工作

分支名称使用小写英文和连字符，例如 `feat/model-catalog-filter`。

## 提交信息

提交信息使用 Conventional Commits 风格：

```text
<type>(<scope>): <short description>
```

示例：

- `feat(frontend): add model catalog filters`
- `fix(backend): preserve mix compression headroom`
- `docs: update local setup guide`

每个提交保持单一目的，避免把无关格式化和功能改动放在一起。

## 提交前检查

前端改动至少运行：

```powershell
cd frontend
pnpm install
pnpm build
```

后端改动至少运行：

```powershell
python -m compileall -q backend/desktop_server.py backend/app backend/workers
python -m unittest discover -s backend/tests -v
```

所有改动都运行：

```powershell
git diff --check
git status --short
```

如果改动影响音频引擎、GPU 环境、模型下载或实时链路，请在 PR 中写明实际验证环境和未验证部分。

## Pull Request 要求

PR 标题沿用提交类型，例如 `feat(frontend): add model catalog filters`。PR 描述需要包含：

- 变更目的和主要内容
- 关联 Issue，使用 `Fixes #123` 或 `Refs #123`
- 验证命令和结果
- UI 改动的截图或录屏
- API、契约、数据库或配置变更说明
- 兼容性、迁移和已知限制

PR 检查清单：

- [ ] 没有提交 `models/downloads/`、`runtime/` 或用户音频
- [ ] 已运行适用的构建、编译和 `git diff --check`
- [ ] 文档和 OpenAPI/JSON Schema 已同步
- [ ] UI 改动包含截图或录屏
- [ ] PR 只包含一个清晰的主题

## Review 与合并

`master` 是受保护分支。所有改动需要通过 PR 合并，至少获得 1 位维护者批准，解决全部 review 对话，并通过仓库要求的检查。默认使用 squash merge，合并后删除功能分支。禁止对 `master` 强制推送。

维护者可以要求补充测试、文档、截图、许可证信息或上游归属说明。没有完成验证的 PR 不应标记为 ready。

## 版本与发布

项目使用语义化版本号，发布版本和 Git tag 遵循[版本与发布规则](VERSIONING.md)。发布前需要更新 `VERSION`、中英文变更日志以及前后端版本字段。正式版本使用不可移动的 `vMAJOR.MINOR.PATCH` tag，并从 GitHub Release 发布。

## 贡献许可

提交 PR 代表你确认自己有权提交这些内容，并同意你的贡献按照本仓库的[学习与研究使用许可](LICENSE)发布。第三方代码、模型、数据集、音频、字体和图片必须保留原始许可证，并在 PR 中说明来源。

商业使用需要按照项目许可证联系 `jokinmail@163.com` 取得书面授权。

## 行为规范

保持技术讨论具体、尊重和可复现。围绕代码、文档和用户体验讨论问题，不攻击个人，不发布私人信息，不提交恶意或未经授权的内容。
