# Song Voice Studio

Song Voice Studio 是一套本地桌面和云端都可以部署的歌曲变声工作台。

产品主流程是导入原唱、分离人声与伴奏、使用 RVC 或 Seed-VC 变换人声、对齐音频、重新混音并导出歌曲。

## 运行模式

- 桌面模式由本地 API、本地 GPU Worker、本地文件存储和 SQLite 组成。
- 云端模式由 Web 前端、API 服务、GPU Worker、任务队列、PostgreSQL 和对象存储组成。
- 两种模式共享项目格式、任务状态、音频引擎接口和前端功能。

## 文档

- [项目结构](docs/project-structure.md)
- [系统架构](docs/architecture.md)
- [部署设计](docs/deployment.md)
- [歌曲转换流程](docs/song-conversion-workflow.md)
- [后端 API](docs/backend-api.md)
- [前端功能](docs/frontend-features.md)
- [模型引擎集成](docs/model-integration.md)
- [实施计划](docs/implementation-plan.md)
- [OpenAPI 契约](contracts/openapi.yaml)

## 核心引擎

- audio-separator 用于调用 BS-RoFormer 和 UVR-MDX-NET 分离人声和伴奏。
- [RVC](https://github.com/RVC-Project/Retrieval-based-Voice-Conversion-WebUI) 用于基于目标音色模型的变声。
- [Seed-VC](https://github.com/Plachtaa/seed-vc) 用于基于参考音频的零样本语音和歌声转换。

## 当前可运行功能

本地后端已经提供项目管理、音频上传、audio-separator 分离、Seed-VC 试听和正式转换、CosyVoice3 本地 TTS、最终混音、任务状态查询和产物下载。UVR5 权重放在 models/downloads/uvr5，Seed-VC 权重与依赖缓存放在 models/downloads/seed-vc/checkpoints，CosyVoice3 权重放在 models/downloads/cosyvoice/Fun-CosyVoice3-0.5B。启动方式和接口示例见 [本地歌曲人声处理服务](backend/README.md)。

## 当前设计边界

第一版优先完成歌曲变声主流程。实时变声、歌词到歌声和自定义模型训练放在扩展模块中，接口会提前预留。

## 开发原则

- 前端只调用统一 API，不直接依赖模型代码。
- 工作流只依赖抽象的存储、队列和音频引擎接口。
- 用户音频、模型权重、缓存和导出文件不提交到 Git。
- 桌面模式和云端模式使用同一套项目与任务数据结构。
