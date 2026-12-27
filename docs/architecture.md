# 系统架构

## 目标

系统需要同时支持 Windows 桌面运行和云端 GPU 运行。桌面版强调本地处理和低部署门槛，云端版强调任务队列、对象存储和多用户隔离。两种模式共享歌曲转换流程和数据契约。

## 架构图

~~~mermaid
flowchart TB
    UI[React 前端] --> DR[桌面运行时]
    UI --> CR[云端运行时]

    DR --> LAPI[本地 FastAPI]
    LAPI --> LWORKER[本地 GPU Worker]
    LWORKER --> LFS[本地文件系统]
    LAPI --> LSQLITE[SQLite]

    CR --> CAPI[云端 API]
    CAPI --> REDIS[Redis 任务队列]
    REDIS --> CWORKER[云端 GPU Worker]
    CWORKER --> S3[S3 或 MinIO]
    CAPI --> POSTGRES[PostgreSQL]
~~~

## 分层设计

### 表现层

Web 和桌面应用复用 frontend，桌面壳只负责启动本地服务、管理窗口和打包 Python sidecar。

### API 层

API 处理项目、上传、任务、模型、音色、系统状态和实时事件。API 不加载 GPU 模型。

### 业务层

业务层保存项目状态、任务状态和模型元数据，并调用工作流服务。

### 工作流层

歌曲转换工作流由下面几个阶段组成。

~~~text
validate_input
→ separate_vocals
→ convert_voice
→ align_vocal
→ mix_audio
→ export_result
~~~

每个阶段都有输入、输出、状态、日志和缓存键。阶段成功后可以复用结果，后续重试不需要重新执行之前的阶段。

### 引擎层

引擎层实现下面四类能力。

- Uvr5Engine 分离人声和伴奏。
- RvcEngine 使用 RVC 音色模型转换人声。
- SeedVcEngine 使用参考音频转换人声。
- MixerEngine 负责采样率统一、时间对齐、增益匹配、混音和导出。

### 基础设施层

文件存储、数据库和任务队列都通过接口抽象。桌面版使用本地实现，云端版使用远程实现。

## GPU 任务策略

默认每张 GPU 只运行一个推理任务。UVR5、RVC 和 Seed-VC 不同时抢占同一张显卡。Worker 需要在任务开始前检查显存，在任务结束后释放模型或保留当前模型缓存。

## 关键抽象

~~~text
ArtifactStorage
MetadataRepository
JobQueue
ModelRegistry
AudioEngine
~~~

这些接口由桌面和云端分别实现，歌曲转换工作流只依赖抽象接口。
