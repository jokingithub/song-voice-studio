# 项目结构与代码规范

声音研究中心使用单仓库。桌面端和 Web 端共用 React 前端与 FastAPI 接口。前端按创作功能组织，后端按职责分层，模型通过适配器接入。此规范适用于新增代码和现有代码的逐步迁移。

**查找现有代码用「当前位置」，新增模块用「目标位置」。** 目录随第一份实现一起创建。迁移已有功能时，先找出调用方，再移动实现、更新引用并验证原有入口。

开发顺序与验收进度见[实施计划](implementation-plan.md)。分支、提交和评审遵循[贡献规则](../CONTRIBUTING.md)。

[文件对照表](#从哪里开始改) · [前端规范](#前端规范) · [后端规范](#后端规范) · [接口与兼容性](#接口任务与兼容性) · [变更验收](#变更验收)

## 从哪里开始改

| 要改的行为 | 当前位置 | 目标位置 |
| --- | --- | --- |
| 注册页面、侧栏和标题 | [routes.tsx](../frontend/src/app/routes.tsx)、[navigation.ts](../frontend/src/app/navigation.ts)、[AppShell.tsx](../frontend/src/app/AppShell.tsx) | `frontend/src/app/` 下的路由、导航和应用外壳 |
| 歌曲工程、片段试听、混音面板 | [ProjectWorkbenchPage.tsx](../frontend/src/features/song/pages/ProjectWorkbenchPage.tsx) | `frontend/src/features/song/` |
| 设备选择、麦克风监听、实时会话 | [RealtimePage.tsx](../frontend/src/features/realtime/pages/RealtimePage.tsx)、[realtime.ts](../frontend/src/api/realtime.ts) | `frontend/src/features/realtime/` 与共享通信层 |
| 配音、音色、模型、历史、设置 | [各功能目录](../frontend/src/features/)下的 `pages/` | `frontend/src/features/` 下的 `dubbing/`、`voices/`、`models/`、`history/`、`settings/` |
| 请求封装、数据类型 | [client.ts](../frontend/src/api/client.ts)、[api.ts](../frontend/src/types/api.ts) | `frontend/src/api/`、`frontend/src/types/` 保留共享接口与类型，业务专用定义跟随功能 |
| HTTP、WebSocket、请求类型 | [main.py](../backend/app/main.py)、[api/router.py](../backend/app/api/router.py)、[schemas](../backend/app/schemas/__init__.py) | 在 `backend/app/api/` 和 `schemas/` 下按业务添加模块，在 `router.py` 注册 |
| 依赖初始化、启动与退出 | [dependencies.py](../backend/app/dependencies.py)、[lifespan.py](../backend/app/lifespan.py) | 在 `Resources` 中创建共享实例，通过 `ResourcesDep` 注入路由，在 `lifespan` 中回收 |
| 分离、变声、配音、混音任务 | [services/](../backend/app/services/)，例如 [conversion_service.py](../backend/app/services/conversion_service.py) | `backend/app/services/`，新增跨服务流程时引入 `backend/app/workflows/` |
| 混音算法、音频截取 | [mixer.py](../backend/app/audio/mixer.py)、[segment.py](../backend/app/audio/segment.py) | `backend/app/audio/` |
| 推理引擎、独立进程 | [engines/](../backend/app/engines/)、[workers/](../backend/workers/)、[paths.py](../backend/app/core/paths.py) | 在 `backend/app/engines/<engine>/` 实现适配器，在 `backend/workers/` 放独立进程入口 |
| 模型清单、下载与导入 | [catalog.py](../backend/app/model_management/catalog.py)、[download.py](../backend/app/model_management/download.py)、[importer.py](../backend/app/model_management/importer.py) | `backend/app/model_management/` |
| 排队、取消、任务恢复 | [scheduler.py](../backend/app/jobs/scheduler.py)、[inference_process.py](../backend/app/jobs/inference_process.py)、[database.py](../backend/app/core/database.py) | `backend/app/jobs/` 管理执行，`backend/app/core/` 管理持久化 |

## 仓库边界

~~~text
SongVoiceStudio/
├── apps/desktop/       Tauri 2 窗口、原生桥接、本地服务启动与回收
├── frontend/           React、TypeScript、Vite，共用一套界面
├── backend/            FastAPI、任务服务、音频算法、引擎和独立进程
├── contracts/          OpenAPI 与 JSON Schema
├── packaging/          Windows 安装包、运行环境和资源装配
├── docs/               规范、架构、工作流、实施计划
└── .github/            CI 与 PR 模板
~~~

第三方源码放在 `backend/vendor/`，项目适配逻辑放在引擎模块。跨引擎的默认预设可放入 `configs/`，开发脚本可放入 `scripts/`。模型权重、运行数据和本机配置保存在本地，默认开发路径为 `models/downloads/`、`runtime/` 和 `.env`。参见 [Git 忽略规则](../.gitignore)。

## 前端规范

### 目录与依赖

以下路径相对 `frontend/src/`。功能模块可以使用公共代码。公共代码只依赖公共类型和底层工具。两个功能需要共享行为时，提取公共组件、Hook 或服务，避免跨模块引用页面内部状态。

~~~text
app/                       App、AppShell、routes、navigation
features/
├── song/                  歌曲项目与工作台
├── batch/                 多文件任务队列与失败重试
├── analysis/              声音分析、修复、分轨、切片和转写校对
├── timeline/              片段编排、合唱、音高与混音
├── training/              RVC 数据准备、训练和检查点
├── video/                 多角色台本编辑与视频导出
├── realtime/              麦克风、设备、实时会话
├── dubbing/               单条文本配音与参考原文回填
├── voices/                音色库
├── models/                模型管理
├── history/               任务历史
└── settings/              设置页面
components/ui/             按钮、弹窗等通用控件
components/audio/          波形、旋钮、电平表、通用播放器
audio/                     解码、波形采样、编码、计量等音频逻辑
api/                       HTTP、WebSocket、项目、任务、产物接口
hooks/                     跨功能复用的任务轮询、设备枚举、参考音色读取
stores/                    跨页面共享的设置、模型状态
types/                     Project、Job、Artifact 等公共类型
styles/                    设计变量、基础样式、应用布局
utils/                     桌面桥接与通用格式化
~~~

- **页面**负责路由参数、布局和步骤切换。组件通过属性接收数据、通过事件提交操作。组件及文件名使用 PascalCase，例如 `MixingPanel.tsx`。
- **局部状态**留在组件，如输入框内容和面板展开状态。项目、选段和播放状态由功能内的 Hook 管理。跨页面设置和模型清单复用 Zustand。创建麦克风流、音频节点、计时器或连接的 Hook 负责释放资源。
- **业务请求**通过功能内的 `api.ts` 调用公共客户端，复用其地址、认证、错误处理与下载逻辑。切换项目时停止旧轮询，忽略过期响应。用户选择取消任务时才发送取消请求。
- **样式**复用 `styles/tokens.css` 中的颜色、圆角和字体。全局规则放在 `global.css`，功能样式使用 `*.module.css`。视觉与桌面交互遵循[前端设计规范](frontend-design.md)。

### 歌曲工作台拆分示例

~~~text
features/song/
├── pages/
│   ├── SongProjectsPage.tsx
│   └── ProjectWorkbenchPage.tsx
├── components/
│   ├── ProjectHeader.tsx、WorkflowSteps.tsx
│   ├── TrackTimeline.tsx、TrackLane.tsx、PlaybackBar.tsx、MasterMeter.tsx
│   ├── ImportPanel.tsx、SeparationPanel.tsx、ConversionPanel.tsx
│   ├── RvcControls.tsx、SeedVcControls.tsx
│   └── PreviewPanel.tsx、ComparisonPanel.tsx、MixingPanel.tsx
├── hooks/
│   ├── useSongProject.ts、useMultitrackPlayer.ts
│   └── useSeparation.ts、useConversion.ts、usePreview.ts、useMixing.ts
├── audio/
│   └── playbackGraph.ts、liveMixing.ts、gainMatching.ts
├── utils/
│   └── conversionParams.ts、pitch.ts
└── api.ts、types.ts、constants.ts、song.module.css
~~~

| 场景 | 责任归属 | 回归检查 |
| --- | --- | --- |
| 试听与整首转换 | `conversionParams.ts` 组装同一份引擎参数，试听补充选段与伴奏信息 | 切换模型、音高或选段后，旧试听结果失效 |
| 伴奏移调 | `pitch.ts` 计算默认联动值，播放和导出读取已生成版本的参数与用户覆盖值 | 原调、普通移调和整八度分别试听，核对导出调性 |
| 播放与切换项目 | `useMultitrackPlayer` 管理 Web Audio 节点、位置和播放生命周期 | 试听与整首互斥，换项目后旧音频停止，快捷键只响应当前页面 |
| 预听与导出 | `liveMixing.ts` 负责浏览器监听，后端 `audio/mixer.py` 负责成品 | 单独检查监听静音和独奏，导出后核对增益、自动平衡、格式和采样率 |

页面约 300 行、组件约 250 行、Python 模块约 500 行时，建议检查能否独立提取音频算法、资源管理或业务流程。行数仅供参考，拆分依据是职责和复用关系。

## 后端规范

### 分层与调用方向

以下目标路径相对 `backend/`。路由解析请求，业务服务校验项目与输入，再向调度器提交耗时任务。处理函数通过音频算法或引擎生成结果，由业务服务登记产物和任务状态。

| 目标路径 | 职责与约束 |
| --- | --- |
| `app/main.py` | 保留 `app.main:app` 入口。装配 FastAPI、中间件与路由，最后挂载桌面静态资源和前端回退路由 |
| `app/dependencies.py`、`app/lifespan.py` | 统一创建和注入数据库、存储、调度器及引擎实例。启动时恢复中断任务，退出时释放推理资源 |
| `app/api/` | 用 `APIRouter` 按项目、分离、变声、混音、配音、实时、模型、任务、产物、系统与设置拆分。统一挂载 `/api/v1`，路由处理协议和错误映射 |
| `app/schemas/` | 按领域定义 Pydantic 请求、响应和参数范围。通过 `__init__.py` 统一导出公共类型，兼容 `from app.schemas import …` |
| `app/services/` | 项目归属校验、任务提交、调用引擎、结果登记和错误处理。例如 `conversion_service.py` |
| `app/workflows/`（规划） | 首次引入跨服务编排时创建，记录可复用的阶段结果，例如分离、变声、混音、导出 |
| `app/audio/` | 混音、切段、移调、对齐、响度、效果与分析。算法接收音频、采样率和参数，可独立验证 |
| `app/engines/<engine>/` | 模型检查、参数转换、推理调用和输出校验。按能力提供离线、实时、训练接口 |
| `app/jobs/` | 调度、取消、进程管理、资源释放和中断恢复。离线推理与实时会话共享 GPU 调度 |
| `app/model_management/` | 模型目录、下载、导入、校验和运行环境安装 |
| `app/core/` | 配置、路径、数据库、文件存储、硬件检测与日志。通过 `Database` 和 `Storage` 向服务提供读写能力 |
| `workers/` | 运行独立 Python 进程，加载模型、执行推理、报告进度与结果 |

Python 文件与函数使用 `snake_case`，类使用 `PascalCase`。路由从依赖模块取得共享实例。引擎和音频算法通过参数获取输入，避免反向导入 `main.py` 或路由。

### 引擎和进程

每个引擎在 `app/engines/` 下使用一个目录，如 `rvc/`、`seed_vc/`、`cosyvoice/` 和 `separator/`。以 RVC 为例，`engine.py` 识别权重和索引并执行离线变声，`realtime.py` 管理实时进程。RVC 与 Seed-VC 共用 `engines/stream.py` 的音频帧协议和 `api/realtime.py` 的 WebSocket 会话处理。具体输入参数和环境要求见[模型引擎集成](model-integration.md)。

- 同类引擎共享输入输出语义。模型特有参数在适配器内转换，界面依据能力信息显示控件。遇到依赖冲突时使用独立 Python 环境并在相应的 `requirements*.txt` 中维护依赖。
- `app/core/paths.py` 统一计算 `BACKEND_ROOT`、`PROJECT_ROOT` 和 `WORKERS_ROOT`。引擎从 `WORKERS_ROOT` 定位脚本，从 `app/core/settings.py` 读取模型目录、第三方源码和各引擎的 Python 路径。
- 下载管理器以 `backend/` 为工作目录执行 `python -m workers.model_download_worker <engine> <model_id>`。桌面壳通过 `backend/desktop_server.py` 启动服务。移动入口时同步核对模块名、工作目录、打包资源、Python 环境和 FFmpeg 路径。参见[桌面构建](../apps/desktop/README.md)、[打包脚本](../packaging/prepare_payload.ps1)和 [CI 配置](../.github/workflows/ci.yml)。

## 接口、任务与兼容性

1. **接口变更**同步到 Pydantic、TypeScript、OpenAPI 和涉及的 JSON Schema。核对字段、枚举、默认值和单位。WebSocket 的握手、事件、音频格式和关闭行为同步到协议说明。参见 [OpenAPI](../contracts/openapi.yaml)、[任务契约](../contracts/job.schema.json)、[产物契约](../contracts/artifact.schema.json)和[后端接口](backend-api.md)。
2. **旧项目**通过可选字段默认值与可重复执行的数据库迁移继续加载。按 `project_id` 与 `artifact_id` 查询项目输入，服务端用 `Storage` 解析 `storage_key`。时间参数用 `*_ms`，增益用 `*_db`，采样率以 Hz 表示，移调以半音表示。
3. **离线处理任务**复用 `JobScheduler`。每次执行写入独立任务目录，验证输出后通过 `Database.complete_job` 在同一事务内登记产物并完成任务。任务已取消或源音频已替换时，丢弃过期结果。失败和取消只清理本次未发布的文件。重试复用仍然有效的上游产物。
4. **任务记录**包含输入产物、引擎、模型、有效参数和输出 ID。试听和正式转换分别登记。失败返回稳定的 `error_code` 和可操作的错误信息，日志避免记录密钥和私人素材。

## 新功能示例 · 声音分析

用户选中一条人声音轨后，可查看基频曲线、常用音域和响度。前端路径相对 `frontend/src/`，后端路径相对 `backend/`。

| 步骤 | 涉及文件 | 验收要点 |
| --- | --- | --- |
| 1. 确定接口 | [创作工具契约](studio-tools-api.md)、`app/schemas/studio.py`、`types/api.ts` | 约定输入音频 ID、选段、单位、无声区间表示和任务类型 |
| 2. 实现算法 | `app/audio/analysis.py` 与 `app/audio/studio.py` | 用已知频率的测试信号核对基频，静音段显示无有效基频 |
| 3. 接入任务 | `app/services/studio_service.py`、`app/api/studio.py`、路由注册 | 校验项目归属，按 CPU 或 GPU 需求调度，支持查询、取消和重试 |
| 4. 展示结果 | `features/analysis/pages/AudioLabPage.tsx`、`features/analysis/components/AnalysisCharts.tsx` 与 `api/client.ts` | 注册路由与导航，切换音轨后只显示所选输入的结果 |

## 变更验收

重构和新增功能分别提交。目录迁移先验证现有路由、导入和启动方式，再验证受影响的用户操作。按[贡献规则](../CONTRIBUTING.md)执行构建、编译与差异检查，涉及版本兼容时遵循[版本与发布规则](../VERSIONING.md)。

- **前端**在 `frontend/` 安装依赖后执行 `pnpm build`，检查旧项目重开、页面切换、播放与资源释放。
- **后端**在仓库根目录执行 `python -m compileall -q backend/desktop_server.py backend/app backend/workers` 和 `python -m unittest discover -s backend/tests -v`。变更独立进程时验证实际启动。覆盖一次成功、一次失败或取消，以及重试后的产物归属。
- **桌面和模型**记录实际使用的系统、GPU、模型、运行环境及验证结果。路径或进程入口变更同时验证开发启动与安装包启动。
- **所有改动**执行 `git diff --check` 与 `git status --short`。在 PR 中列出已验证的行为、兼容性变化和待验证项。
