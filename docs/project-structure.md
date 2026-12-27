# 项目结构

## 目录树

~~~text
song-voice-studio/
├─ apps/
│  ├─ web/                         # Web 应用入口
│  └─ desktop/                     # Tauri 或 Electron 桌面壳
├─ frontend/                      # Web 和桌面共用的 React 界面
│  ├─ src/
│  │  ├─ app/
│  │  ├─ pages/
│  │  ├─ features/
│  │  ├─ components/
│  │  ├─ api/
│  │  ├─ stores/
│  │  ├─ types/
│  │  ├─ hooks/
│  │  ├─ i18n/
│  │  └─ styles/
│  └─ package.json
├─ backend/
│  ├─ app/
│  │  ├─ api/                      # HTTP 和 WebSocket 接口
│  │  ├─ core/                     # 项目、任务、模型和导出服务
│  │  ├─ workflows/                # 歌曲转换编排
│  │  ├─ engines/                  # UVR5、RVC、Seed-VC、混音适配器
│  │  ├─ workers/                  # 本地和云端任务执行器
│  │  ├─ storage/                  # 文件、对象存储和数据库适配器
│  │  ├─ queue/                    # 本地队列和 Redis 队列
│  │  ├─ hardware/                 # GPU、音频设备和环境检查
│  │  └─ auth/                     # 本地认证和云端认证
│  └─ tests/
├─ models/
│  ├─ manifests/                   # 模型元数据和校验值
│  └─ downloads/                   # 模型权重，加入 .gitignore
├─ configs/                        # 部署、引擎和预设配置
├─ contracts/                      # OpenAPI 和 JSON Schema
├─ infra/                          # Docker、Compose、Nginx 和 Kubernetes
├─ runtime/                        # 用户项目和运行时数据，加入 .gitignore
├─ scripts/                        # 环境检查、下载和打包脚本
└─ docs/                           # 产品、架构和接口文档
~~~

## 模块边界

### 前端

'frontend' 只负责页面、状态、音频播放器、波形、参数表单和任务进度。模型推理、文件路径处理和 GPU 逻辑都由后端完成。

### API

'backend/app/api' 只负责协议层。请求校验放在 schemas 或 contracts，业务编排放在 core 和 workflows。

### 工作流

'backend/app/workflows/song_conversion.py' 负责串联分离、变声、对齐、混音和导出。它通过抽象接口调用引擎，不直接依赖某个模型的内部实现。

### 引擎

'backend/app/engines' 为每个模型提供统一适配器。每个适配器负责参数转换、输入检查、进程启动、进度上报、输出检查和取消任务。

### 运行时数据

用户音频和模型文件放在 runtime 与 models/downloads。这些路径只在运行时创建，不能提交到 Git。

## 建议的项目文件

~~~text
runtime/projects/<project_id>/
├─ project.json
├─ source/original.wav
├─ separation/vocals.wav
├─ separation/instrumental.wav
├─ conversion/rvc_vocal.wav
├─ conversion/seedvc_vocal.wav
├─ mix/final.wav
├─ mix/final.mp3
├─ previews/
└─ logs/
~~~
