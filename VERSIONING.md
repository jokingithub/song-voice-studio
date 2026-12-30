# 版本与发布规则

本文件定义 Song Voice Studio 的项目版本、Git tag、变更日志和 GitHub Release 流程。

## 当前版本

项目当前版本基线为 `0.1.0`，版本号记录在仓库根目录的 `VERSION` 文件中。第一次正式公开发布使用 tag `v0.1.0`。

## 版本号规则

项目使用语义化版本号 `MAJOR.MINOR.PATCH`。

- **MAJOR** 发生不兼容的 API、项目格式、配置格式或主要工作流变化时递增。
- **MINOR** 增加向后兼容的功能、引擎能力或用户可见能力时递增。
- **PATCH** 修复缺陷、兼容性问题、性能问题或用户可见文档问题时递增。

预发布版本使用 `-alpha.N`、`-beta.N` 或 `-rc.N` 后缀，例如 `0.2.0-rc.1`。正式版本不使用后缀。

版本号一旦发布就不能复用或移动。发现问题时发布新的修订版本。

## 版本来源

`VERSION` 是项目发布版本的唯一来源。发布 PR 必须同步检查下面的位置：

- `VERSION`
- `frontend/package.json` 的 `version`
- `backend/app/main.py` 的 API 应用版本
- README、变更日志和发布说明中引用的版本

`contracts/openapi.yaml` 的 `info.version` 表示 API 契约版本，可以独立于项目发布版本演进。接口发生不兼容变化时，必须在发布 PR 中同时说明两者的关系。

## 发布流程

### 1. 准备发布 PR

从最新的 `master` 创建发布分支：

```bash
git switch master
git pull --ff-only origin master
git switch -c release/v0.1.0
```

在发布分支中完成下面工作：

- 更新 `VERSION`
- 同步前端和后端版本字段
- 把 `CHANGELOG.md` 和 `CHANGELOG.en.md` 中的 Unreleased 内容整理到目标版本
- 更新 README、API 契约和迁移说明
- 写明新增能力、修复内容、破坏性变更和已知限制

### 2. 完成发布检查

```powershell
cd frontend
pnpm install
pnpm build

cd ..
python -m compileall -q backend/desktop_server.py backend/app backend/workers
git diff --check
git status --short
```

发布 PR 必须确认模型权重、用户音频、缓存、数据库和运行时导出文件没有进入提交。

### 3. 合并发布 PR

发布 PR 使用 `release:` 标题前缀，例如 `release: prepare v0.1.0`。它遵循普通 PR 规则，进入受保护的 `master`，经过至少 1 位维护者批准并解决全部 review 对话后合并。仓库默认使用 squash merge。

### 4. 创建不可变 tag

PR 合并后，在最新的 `master` 上创建带注释的 tag：

```bash
git switch master
git pull --ff-only origin master
git tag -a v0.1.0 -m "Release v0.1.0"
git push origin v0.1.0
```

tag 必须指向发布 PR 合并后的提交。不要删除、移动或复用已经发布的 tag。

### 5. 创建 GitHub Release

在 GitHub 的 **Releases** 页面基于 `v0.1.0` 创建 Release：

- 标题使用 `Song Voice Studio v0.1.0`
- 复制对应版本的中英文变更日志
- 说明兼容性、运行环境和已知限制
- 预发布版本勾选 **Set as a pre-release**
- 不上传模型权重、用户音频或未单独授权的第三方内容

### 6. 发布后维护

Release 完成后，在两个变更日志顶部保留新的 `Unreleased` 区域。后续改动继续通过功能分支和 PR 进入 `master`。

## 修订版和紧急修复

紧急修复从最新正式 tag 创建 `hotfix/` 分支。修复完成后仍需通过 PR 合并到 `master`，再递增 PATCH 版本并创建新的 tag。已经发布的版本不直接修改。

## 发布内容边界

发布包只包含源码、文档、契约和经过许可证确认的静态资源。模型权重、用户音频、运行时数据、缓存、数据库和本地路径不属于默认发布内容。
