<div align="center">
  <img src="public/studio-preview/assets/brand-logo.jpg" alt="声音研究中心" width="120" />
  <h1>声音研究中心 · Song Voice Studio</h1>
  <p>面向歌曲人声处理、音色转换与本地配音的音频工作台</p>
  <p>
    <a href="#中文">中文</a> ·
    <a href="#english">English</a>
  </p>
  <p>
    <img src="https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white" alt="Python" />
    <img src="https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=111827" alt="React" />
    <img src="https://img.shields.io/badge/FastAPI-local%20API-009688?logo=fastapi&logoColor=white" alt="FastAPI" />
    <img src="https://img.shields.io/badge/license-private-6B7280" alt="License" />
  </p>
</div>

<p align="center">
  <img src="public/studio-preview/assets/hero-studio-wave.jpg" alt="Song Voice Studio preview" width="920" />
</p>

## 中文

声音研究中心是一套本地优先的歌曲变声工作台。它把人声分离、参考音色转换、试听、混音、TTS 配音和任务管理放进同一套项目流程，前端使用 React，后端使用 FastAPI，模型推理通过独立引擎和 Worker 运行。

### 你可以用它完成

| 能力 | 说明 |
| --- | --- |
| 歌曲分离 | 使用 audio-separator 调用 BS-RoFormer 或 UVR-MDX-NET，提取人声与伴奏 |
| 音色转换 | 使用 Seed-VC 参考音频转换已唱人声，支持试听片段和正式转换 |
| 本地配音 | 使用 CosyVoice3 完成零样本声音复刻、跨语种复刻和带指令配音 |
| 混音导出 | 统一采样率、对齐人声与伴奏，支持 standard、natural、clear、soft 预设 |
| 实时链路 | 通过 WebSocket 传输 float32 单声道音频，提供实时能力探测接口 |
| 双运行模式 | 前端同时适配本地桌面运行时和远程云端运行时 |

### 界面预览

<p align="center">
  <img src="public/studio-preview/assets/realtime-mic-console.jpg" alt="实时变声控制台" width="440" />
  <img src="public/studio-preview/assets/dropzone-vinyl-orb.jpg" alt="音频导入区域" width="440" />
</p>

### 技术栈

- **前端**：React 18、TypeScript、Vite、Zustand、Lucide React
- **后端**：Python、FastAPI、SQLite、本地文件存储
- **音频引擎**：audio-separator、Seed-VC、CosyVoice3、FFmpeg
- **契约与文档**：OpenAPI、JSON Schema、架构和部署文档

### 快速开始

#### 1. 安装前端依赖

```powershell
cd frontend
pnpm install
pnpm dev
```

前端开发服务器默认运行在 `http://localhost:5173`。

#### 2. 安装后端依赖

在项目根目录执行：

```powershell
python -m pip install -r backend/requirements.txt
```

CosyVoice3 使用独立环境时，再安装 TTS 依赖：

```powershell
python -m pip install -r backend/requirements-tts.txt
```

#### 3. 启动本地 API

```powershell
python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
```

API 文档位于 `http://127.0.0.1:8000/docs`。前端会通过统一 API 访问项目、任务、模型、音色、实时能力和产物下载接口。

### 模型与运行时文件

模型权重需要在本机单独准备，默认目录为 `models/downloads/`。用户音频、缓存、SQLite 数据库和导出结果保存在 `runtime/`。这些文件不会进入 Git 提交，模型管理页也会显示当前模型的安装状态和下载进度。

### 典型工作流

```text
导入原唱
  → 分离人声与伴奏
  → 上传参考音色
  → Seed-VC 试听或正式转换
  → 调整混音预设
  → 导出 WAV / MP3
```

### 项目结构

```text
apps/                    Web 和桌面入口说明
backend/                 FastAPI、本地任务服务和音频引擎
contracts/               OpenAPI 与 JSON Schema 契约
docs/                    产品、架构、部署和接口文档
frontend/                React 前端和共享状态
models/downloads/        本机模型权重，已加入 .gitignore
public/studio-preview/   可直接查看的静态预览页面
runtime/                 用户项目与运行时数据，已加入 .gitignore
```

### 文档入口

- [项目结构](docs/project-structure.md)
- [系统架构](docs/architecture.md)
- [部署设计](docs/deployment.md)
- [歌曲转换流程](docs/song-conversion-workflow.md)
- [后端 API](docs/backend-api.md)
- [前端功能](docs/frontend-features.md)
- [模型引擎集成](docs/model-integration.md)
- [OpenAPI 契约](contracts/openapi.yaml)

### 当前边界

本地接口已经支持项目管理、音频上传、分离、Seed-VC 试听与转换、CosyVoice3 TTS、最终混音和产物下载。RVC 参数已经预留在统一请求契约中，当前本地推理路径仍以 Seed-VC 为主。

## English

Song Voice Studio is a local-first audio workspace for song vocal processing, voice conversion, and voice-over production. It brings vocal separation, reference-voice conversion, previews, mixing, TTS dubbing, and job tracking into one project workflow. The UI is built with React, the local API uses FastAPI, and model inference runs through isolated engines and workers.

### What it does

- **Vocal separation** with audio-separator, BS-RoFormer, and UVR-MDX-NET.
- **Reference-based voice conversion** with Seed-VC, including short previews and full conversion jobs.
- **Local voice-over production** with CosyVoice3 zero-shot cloning, cross-lingual cloning, and instruct-based dubbing.
- **Mixing and export** with sample-rate normalization, vocal alignment, and four built-in mix presets.
- **Realtime audio transport** through a WebSocket float32 mono stream and capability discovery API.
- **Desktop and cloud-ready UI** with a shared project format and API contract.

### Quick start

Install the frontend dependencies and start Vite:

```powershell
cd frontend
pnpm install
pnpm dev
```

Install backend dependencies from the project root and start the local API:

```powershell
python -m pip install -r backend/requirements.txt
python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
```

Install `backend/requirements-tts.txt` in a separate Python environment when CosyVoice3 TTS is enabled. The API documentation is available at `http://127.0.0.1:8000/docs`.

Model weights belong in the local `models/downloads/` directory. User audio, caches, SQLite data, and exports live under `runtime/`. These runtime files and model weights are ignored by Git.

### Workflow

```text
Import a song
  → Separate vocals and instrumental
  → Upload a reference voice
  → Preview or run Seed-VC conversion
  → Tune the mix preset
  → Export WAV / MP3
```

### Documentation

See the [project structure](docs/project-structure.md), [system architecture](docs/architecture.md), [deployment design](docs/deployment.md), [song conversion workflow](docs/song-conversion-workflow.md), [backend API](docs/backend-api.md), [frontend features](docs/frontend-features.md), [model integration](docs/model-integration.md), and [OpenAPI contract](contracts/openapi.yaml).

### Project status

The local API currently covers project management, audio upload, separation, Seed-VC preview and conversion, CosyVoice3 TTS, final mixing, and artifact downloads. RVC fields remain part of the shared contract, while the current local inference path is centered on Seed-VC.

## License

This repository is currently intended for private project use. Review upstream licenses for bundled third-party source and model dependencies before redistribution.
