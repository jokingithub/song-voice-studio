<div align="center">
  <img src="frontend/public/assets/brand-logo.jpg" width="72" height="72" alt="" />
  <h1>声音研究中心 · Song Voice Studio</h1>
  <p>在本机给歌曲换音色、为人声修音、实时变声，也能为视频中的每个角色配音。</p>
  <p>
    <a href="backend/README.md"><img src="https://img.shields.io/badge/Python-3.11-D99B43?logo=python&amp;logoColor=white&amp;labelColor=22242D" alt="Python 3.11" /></a>
    <a href="contracts/openapi.yaml"><img src="https://img.shields.io/badge/API-FastAPI-2CA88F?logo=fastapi&amp;logoColor=white&amp;labelColor=22242D" alt="FastAPI" /></a>
    <a href="frontend/package.json"><img src="https://img.shields.io/badge/React-18-459AC3?logo=react&amp;logoColor=white&amp;labelColor=22242D" alt="React 18" /></a>
    <a href="apps/desktop/README.md"><img src="https://img.shields.io/badge/Tauri-2-9675CC?logo=tauri&amp;logoColor=white&amp;labelColor=22242D" alt="Tauri 2" /></a>
  </p>
  <p>
    <a href="README.en.md">English</a> ·
    <a href="#快速开始">快速开始</a> ·
    <a href="#功能导航">功能导航</a> ·
    <a href="#实时变声">实时变声</a> ·
    <a href="#模型准备">模型准备</a> ·
    <a href="#开发文档">开发文档</a> ·
    <a href="#授权方式">授权方式</a>
  </p>
</div>

![声音分析工作区对比两段合成元音，展示基频曲线、频谱、声谱图和响度](docs/images/analysis.png)

<p align="center"><sub>两段 12 秒合成元音的分析结果。橙线显示基频随时间的变化，停顿处曲线断开。</sub></p>

## 快速开始

准备 **Python 3.11、Node.js 22 和 pnpm 10**。在仓库根目录打开两个终端，分别启动后端和前端。

**终端一 · 启动本地 API**

~~~powershell
python -m pip install -r backend/requirements.txt
python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
~~~

**终端二 · 启动工作台**

~~~powershell
pnpm --dir frontend install --frozen-lockfile
pnpm --dir frontend dev
~~~

[打开工作台](http://localhost:5173) · [检查服务状态](http://127.0.0.1:8000/api/v1/health) · [浏览 API](http://127.0.0.1:8000/docs)

### 先分析一段录音

基础分析可以直接在本机运行。首次启动遇到模型下载提示时，点「稍后再说」即可开始。

1. 进入 **分析与修复 → 新建分析工程**，填写名称，点「创建并进入」。
2. 点 **上传录音/音轨**，选择一段 WAV 清唱。也可以再上传一段录音，选作对比参考音轨。
3. 点 **开始分析**，查看常用音域、基频曲线和 LUFS 响度。想调整某一句时，点「前往多轨修音」。

<details>
<summary><strong>查看多轨修音界面</strong> · 把分析建议带到同一工程的时间线</summary>

点「导入工程音频建轨」，选中要修的片段，开启「AI 自动修音与局部音高曲线编辑」，再点「分析此片段音准偏差」。蓝线显示检测到的音高，点击画布可以添加目标音高节点。

![多轨工程中的两条音轨、移调建议和音高曲线编辑器](docs/images/timeline.png)

</details>

## 功能导航

| 创作任务 | 侧栏入口 | 主要操作 |
| --- | --- | --- |
| 给歌曲换音色 | **歌曲工作台** | 分离人声与伴奏，等响度对比 2–8 个版本，单句重做，恢复历史版本，导出 WAV 或 MP3 |
| 编排对唱与和声 | **多轨与修音** | 给每个片段分配音色，编辑音高曲线和交叉淡化，导出混音与分轨 |
| 一次处理多首歌 | **批量处理** | 排队分离、变声和混音，查看逐项进度，单独重试失败项 |
| 处理麦克风声音 | **实时变声** | 选用 RVC 或 Seed-VC，调节噪声门和效果器，用快捷键切换，分轨录制原声与变声 |
| 用文字配音 | **文本配音** | 用 CosyVoice3 做零样本复刻、跨语种配音或按指令调整语气 |
| 给视频换对白 | **台本与视频** | 导入台本、SRT、MP4 或 MKV，转写和翻译对白，分角色逐句选版本，保留背景声并导出字幕和视频 |
| 检查和修复录音 | **分析与修复** | 比较音域和音色，降噪、去混响、处理齿音，分离乐器与和声，按静音切片 |
| 训练自己的音色 | **RVC 训练** | 筛选切片，训练或续训，试听不同检查点，把权重和索引导入音色库 |

**音色库** 保存参考干声和 RVC 音色。**模型管理** 显示安装状态与下载进度。**任务历史** 可查找处理记录，**系统设置** 可切换本地服务与个人云端节点。

### 只重做副歌里的一句

先在「歌曲工作台」分离人声和伴奏。手里有参考录音时用 Seed-VC，有训练好的音色模型时用 RVC。选一段副歌，比较不同音色和移调参数，选定后再转换整首。

在「局部重新变声」框选那一句，调整音色或半音偏移，试听前后接缝。应用后会生成新版本，随时可以恢复上一版。最后选 `standard`、`natural`、`clear` 或 `soft` 混音预设，调整人声与伴奏的比例后导出。[歌曲转换流程](docs/song-conversion-workflow.md)

## 实时变声

在 **模型管理** 安装 RVC 独立推理环境并下载 HuBERT、RMVPE，然后到 **音色库 → 导入 RVC 模型** 添加 `.pth` 权重和可选的 `.index` 索引。进入 **实时变声 → RVC 实时**，选好输入、输出设备和音色，点「启动实时变声」。

<p align="center">
  <img src="docs/images/rvc-pitch.png" width="666" alt="RVC 参数面板，紫色音高偏移旋钮设为 +7 半音" />
</p>

> [!TIP]
> **变声后音调偏低？** `0` 半音会跟随麦克风原声的基频。使用支持 F0 的 RVC 模型时，向上拖动紫色的「音高偏移」旋钮，先试听 `+5` 或 `+7` 半音。看到「实时生效」后听下一句话，双击旋钮可回到 `0`。

Windows 支持兼容单声道的 VST3 效果器。实时遥测仪表用 `ms` 显示每块音频的处理耗时，插件报告额外延迟时还会用 `smp` 显示延迟的采样点数。

## 模型准备

| 使用场景 | 需要准备的资源 |
| --- | --- |
| 歌曲分离与参考音色转换 | 用 audio-separator 加载 BS-RoFormer 或 UVR-MDX-NET。用参考干声转换时，再配置 Seed-VC 源码、权重与独立环境。 |
| RVC 转换与训练 | 推理环境和基础模型按上方步骤安装。RVC v2 40 kHz 训练首次使用时会下载预训练权重，每个完整检查点实测约 1.35 GB。 |
| 分轨与修复 | HTDemucs 分离乐器，MDX 分离主唱与和声，VoiceFixer 负责超分辨率。首次使用时按需下载权重。 |
| 配音、转写与视频 | CosyVoice3 合成语音，Whisper Small 转写，Qwen2.5 翻译。多人识别还需 CAMPPlus，视频导入与封装需 FFmpeg 和 FFprobe。 |

<details>
<summary><strong>独立 Python 环境、模型路径与项目数据</strong></summary>

- **RVC** 可在模型管理页安装，也可在独立环境中安装 [RVC 依赖](backend/requirements-rvc.txt)，再将 `SONG_VOICE_RVC_PYTHON` 指向该环境的解释器。
- **Seed-VC** 使用 `SONG_VOICE_SEED_VC_SOURCE` 指定源码目录，`SONG_VOICE_SEED_VC_PYTHON` 指定解释器。
- **CosyVoice3** 在配音环境中执行 `python -m pip install -r backend/requirements-tts.txt`，设置 `SONG_VOICE_COSYVOICE_PYTHON`。
- **转写与翻译** 默认使用配音环境，也可用 `SONG_VOICE_SCRIPT_PYTHON` 单独指定。先安装匹配的 PyTorch 和 torchaudio，再执行 `python -m pip install -r backend/requirements-script.txt`。

源码运行时，模型默认放在 `models/downloads/`，音频、缓存、SQLite 数据库和导出结果保存在 `runtime/`。Windows 打包版默认使用 `%LOCALAPPDATA%\SongVoiceStudio`。可在系统设置中更改存储目录。[离线模型与环境变量](docs/studio-tools-api.md#运行环境与模型)

</details>

## 开发文档

前端使用 React、TypeScript 和 Vite。FastAPI 管理工程、任务与本地文件，独立进程负责模型推理。Windows 桌面端通过 Tauri 2 和 WebView2 加载同一套前端。

| 主题 | 文档 |
| --- | --- |
| 了解代码 | [项目结构与代码规范](docs/project-structure.md) · [系统架构](docs/architecture.md) · [前端功能](docs/frontend-features.md) · [后端入口](backend/README.md) |
| 对接接口 | [OpenAPI](contracts/openapi.yaml) · [后端 API](docs/backend-api.md) · [试听、版本与批处理](docs/song-workflows-api.md) · [创作工具与实时会话](docs/studio-tools-api.md) |
| 集成与部署 | [模型接入](docs/model-integration.md) · [部署设计](docs/deployment.md) · [Windows 桌面端打包](apps/desktop/README.md) |
| 跟进进度 | [实施计划](docs/implementation-plan.md) · [验证记录](docs/implementation-plan.md#验证记录) · [变更日志](CHANGELOG.md) · [版本与发布](VERSIONING.md) |

欢迎通过 [Issue](https://github.com/jokingithub/song-voice-studio/issues) 反馈问题。提交 Pull Request 前请阅读[贡献规则](CONTRIBUTING.md)。

<details>
<summary><strong>致谢与上游项目</strong></summary>

- [audio-separator](https://github.com/nomadkaraoke/python-audio-separator) 提供人声与伴奏分离能力。
- [Seed-VC](https://github.com/Plachtaa/Seed-VC) 提供参考音频驱动的语音和歌声转换能力。
- [CosyVoice](https://github.com/FunAudioLLM/CosyVoice) 提供本地 TTS 和声音复刻能力。
- [RVC WebUI](https://github.com/RVC-Project/Retrieval-based-Voice-Conversion-WebUI) 提供 RVC 生态和接口设计参考。
- [Matcha-TTS](https://github.com/shivammehta25/Matcha-TTS) 作为 CosyVoice 依赖随项目源码提供。
- [ModelScope](https://github.com/modelscope/modelscope) 用于模型下载和本地模型管理。
- [React](https://github.com/facebook/react)、[TypeScript](https://github.com/microsoft/TypeScript)、[Vite](https://github.com/vitejs/vite)、[Zustand](https://github.com/pmndrs/zustand) 和 [Lucide](https://github.com/lucide-icons/lucide) 支撑前端界面。
- [FastAPI](https://github.com/fastapi/fastapi) 和 [FFmpeg](https://ffmpeg.org/) 支撑本地 API、音频处理和导出流程。

</details>

<details>
<summary><strong>Star 历史</strong></summary>

[![Star 历史曲线](https://api.star-history.com/svg?repos=jokingithub/song-voice-studio&type=Date)](https://star-history.com/#jokingithub/song-voice-studio&Date)

</details>

## 授权方式

项目原创代码、文档和资源采用[学习与研究使用许可](LICENSE)。学习、教学、个人创作、学术研究和其他非商业用途可以使用、修改和分享。

商业产品、收费服务、SaaS、API、商业工作流或其他以收入、商业优势或成本节约为目的的使用，须事先联系 [jokinmail@163.com](mailto:jokinmail@163.com) 取得书面授权。第三方源码、依赖、模型、权重、数据集、音频、字体和图片遵循各自的上游许可。
