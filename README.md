<div align="center">
  <img src="frontend/public/assets/brand-logo.jpg" alt="声音研究中心" width="120" />
  <h1>声音研究中心 · Song Voice Studio</h1>
  <p>面向歌曲人声处理、音色转换与本地配音的音频工作台</p>
  <p>
    <a href="README.en.md">English</a> ·
    <a href="CONTRIBUTING.md">贡献规则</a>
  </p>
  <p>
    <img src="https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white" alt="Python" />
    <img src="https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=111827" alt="React" />
    <img src="https://img.shields.io/badge/FastAPI-local%20API-009688?logo=fastapi&logoColor=white" alt="FastAPI" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-learning%20%26%20research--commercial%20by%20permission-6B7280" alt="学习与研究使用许可" /></a>
  </p>
</div>

## 中文

声音研究中心是一套本地优先的歌曲变声工作台。它把人声分离、参考音色转换、试听、混音、TTS 配音和任务管理放进同一套项目流程，前端使用 React，后端使用 FastAPI，模型推理通过独立引擎和 Worker 运行。

### 你可以用它完成

| 能力 | 说明 |
| --- | --- |
| 歌曲分离 | 使用 audio-separator 调用 BS-RoFormer 或 UVR-MDX-NET，提取人声与伴奏 |
| 音色转换 | 使用 Seed-VC 参考音频转换已唱人声，支持试听片段和正式转换 |
| RVC 音色转换 | 使用本地 .pth / .index 音色模型转换已分离人声，支持 RMVPE、CREPE、Harvest 和 PM |
| RVC 实时变声 | 使用本地 RVC 音色模型处理麦克风分块音频，支持噪声门、音高偏移、索引比例和虚拟声卡输出 |
| 本地配音 | 使用 CosyVoice3 完成零样本声音复刻、跨语种复刻和带指令配音 |
| 混音导出 | 统一采样率、对齐人声与伴奏，支持 standard、natural、clear、soft 预设 |
| 实时链路 | 通过 WebSocket 传输 float32 单声道音频，提供实时能力探测接口 |
| 双运行模式 | 前端同时适配本地桌面运行时和远程云端运行时 |

### 视觉与音色封面

<p align="center">
  <img src="frontend/public/assets/dropzone-vinyl-orb.jpg" alt="音频导入区域" width="260" />
  <img src="frontend/public/assets/voice-cover-amber.jpg" alt="参考音色封面" width="160" />
  <img src="frontend/public/assets/voice-cover-cyan.jpg" alt="参考音色封面" width="160" />
  <img src="frontend/public/assets/voice-cover-violet.jpg" alt="参考音色封面" width="160" />
</p>

### 技术栈

- **前端**：React 18、TypeScript、Vite、Zustand、Lucide React
- **后端**：Python、FastAPI、SQLite、本地文件存储
- **音频引擎**：audio-separator、Seed-VC、CosyVoice3、FFmpeg
- **契约与文档**：OpenAPI、JSON Schema、架构和部署文档

### 快速开始

#### 安装前端依赖

```powershell
cd frontend
pnpm install
pnpm dev
```

前端开发服务器默认运行在 `http://localhost:5173`。

#### 安装后端依赖

在项目根目录执行：

```powershell
python -m pip install -r backend/requirements.txt
```

CosyVoice3 使用独立环境时，再安装 TTS 依赖：

```powershell
python -m pip install -r backend/requirements-tts.txt
python -m pip install -r backend/requirements-script.txt
```

#### 启动本地 API

```powershell
python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
```

API 文档位于 `http://127.0.0.1:8000/docs`。

### 模型与运行时文件

模型权重需要在本机单独准备，默认目录为 `models/downloads/`。用户音频、缓存、SQLite 数据库和导出结果保存在 `runtime/`。这些内容不会进入 Git 提交，模型管理页会显示当前模型的安装状态和下载进度。

转写和翻译使用本地 Whisper Small 与 Qwen2.5。多人识别还需要 CosyVoice3 的 CAMPPlus。视频导入与封装需要 FFmpeg 和 FFprobe。分轨、超分辨率和 RVC 训练在首次使用时下载对应权重。各环境变量、离线文件位置和检查点容量见[创作工具运行环境](docs/studio-tools-api.md#运行环境与模型)。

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
apps/desktop/            Tauri 2 Windows 桌面应用壳（原生 WebView2 + Sidecar 托管）
backend/                 FastAPI、本地任务服务、音频引擎与 desktop_server.py
contracts/               OpenAPI 与 JSON Schema 契约
docs/                    产品、架构、部署和接口文档
frontend/                唯一前端（React 18 + TypeScript + Vite，桌面端与云端共用）
packaging/               Windows 独立安装包构建与图标生成脚本
models/downloads/        本机模型权重，已加入 .gitignore
runtime/                 用户项目与运行时数据，已加入 .gitignore
```

### 文档入口

- [项目结构与代码规范](docs/project-structure.md)
- [实施计划与功能验收](docs/implementation-plan.md)
- [系统架构](docs/architecture.md)
- [部署设计](docs/deployment.md)
- [歌曲转换流程](docs/song-conversion-workflow.md)
- [后端 API](docs/backend-api.md)
- [歌曲试听、版本与批处理契约](docs/song-workflows-api.md)
- [分析、修复、多轨、训练、配音和实时扩展契约](docs/studio-tools-api.md)
- [前端功能](docs/frontend-features.md)
- [模型引擎集成](docs/model-integration.md)
- [OpenAPI 契约](contracts/openapi.yaml)
- [贡献规则](CONTRIBUTING.md)
- [版本与发布规则](VERSIONING.md)
- [变更日志](CHANGELOG.md)

### 贡献与维护

欢迎通过 Issue 和 Pull Request 参与项目维护。提交代码前请先阅读[贡献规则](CONTRIBUTING.md)，其中包含分支命名、提交格式、检查命令、PR 内容和许可证要求。

### 致谢

本项目的音频处理能力、模型接入和前端基础设施建立在以下开源项目之上。感谢所有维护者和贡献者。

- [audio-separator](https://github.com/nomadkaraoke/python-audio-separator) 提供人声与伴奏分离能力。
- [Seed-VC](https://github.com/Plachtaa/Seed-VC) 提供参考音频驱动的语音和歌声转换能力。
- [CosyVoice](https://github.com/FunAudioLLM/CosyVoice) 提供本地 TTS 和声音复刻能力。
- [RVC WebUI](https://github.com/RVC-Project/Retrieval-based-Voice-Conversion-WebUI) 提供 RVC 生态和接口设计参考。
- [Matcha-TTS](https://github.com/shivammehta25/Matcha-TTS) 作为 CosyVoice 依赖随项目源码提供。
- [ModelScope](https://github.com/modelscope/modelscope) 用于模型下载和本地模型管理。
- [React](https://github.com/facebook/react)、[TypeScript](https://github.com/microsoft/TypeScript)、[Vite](https://github.com/vitejs/vite)、[Zustand](https://github.com/pmndrs/zustand) 和 [Lucide](https://github.com/lucide-icons/lucide) 支撑前端界面。
- [FastAPI](https://github.com/fastapi/fastapi) 和 [FFmpeg](https://ffmpeg.org/) 支撑本地 API、音频处理和导出流程。

仓库内的第三方源码、依赖、模型、权重、数据集、音频、字体和图片继续遵循各自的上游许可证。

### Star 历史

[![Star 历史曲线](https://api.star-history.com/svg?repos=jokingithub/song-voice-studio&type=Date)](https://star-history.com/#jokingithub/song-voice-studio&Date)

### 授权方式

项目原创代码、文档和资源采用[学习与研究使用许可](LICENSE)。学习、教学、个人创作、学术研究和其他非商业用途可以使用、修改和分享。商业产品、收费服务、SaaS/API、商业工作流或其他以收入、商业优势或成本节约为目的的使用，需要先通过 `jokinmail@163.com` 取得书面授权。

仓库中的第三方内容不由本项目许可覆盖。
