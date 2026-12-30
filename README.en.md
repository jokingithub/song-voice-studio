<div align="center">
  <img src="frontend/public/assets/brand-logo.jpg" width="72" height="72" alt="" />
  <h1>Song Voice Studio</h1>
  <p>Compare voices on a chorus, tune a vocal take, change your voice live or dub a video on your own machine.</p>
  <p>
    <a href="backend/README.md"><img src="https://img.shields.io/badge/Python-3.11-D99B43?logo=python&amp;logoColor=white&amp;labelColor=22242D" alt="Python 3.11" /></a>
    <a href="contracts/openapi.yaml"><img src="https://img.shields.io/badge/API-FastAPI-2CA88F?logo=fastapi&amp;logoColor=white&amp;labelColor=22242D" alt="FastAPI" /></a>
    <a href="frontend/package.json"><img src="https://img.shields.io/badge/React-18-459AC3?logo=react&amp;logoColor=white&amp;labelColor=22242D" alt="React 18" /></a>
    <a href="apps/desktop/README.md"><img src="https://img.shields.io/badge/Tauri-2-9675CC?logo=tauri&amp;logoColor=white&amp;labelColor=22242D" alt="Tauri 2" /></a>
  </p>
  <p>
    <a href="README.md">简体中文</a> ·
    <a href="#quick-start">Quick start</a> ·
    <a href="#workspaces">Workspaces</a> ·
    <a href="#live-voice-conversion">Live voice conversion</a> ·
    <a href="#models">Models</a> ·
    <a href="#developer-guide">Developer guide</a> ·
    <a href="#license">License</a>
  </p>
</div>

![The audio lab compares two synthesized vowels and plots pitch, spectrum and loudness](docs/images/analysis.png)

<p align="center"><sub>Two 12-second synthetic vowels in the audio lab. The amber line tracks pitch and breaks during pauses.</sub></p>

## Quick start

Use **Python 3.11, Node.js 22 and pnpm 10**. Open two terminals in the repository root and leave both services running.

**Terminal 1 · Local API**

~~~powershell
python -m pip install -r backend/requirements.txt
python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
~~~

**Terminal 2 · Studio UI**

~~~powershell
pnpm --dir frontend install --frozen-lockfile
pnpm --dir frontend dev
~~~

[Open the studio](http://localhost:5173) · [Check API health](http://127.0.0.1:8000/api/v1/health) · [Browse the API](http://127.0.0.1:8000/docs)

### Analyze your first recording

Basic analysis runs locally with signal processing alone. If the studio prompts you to download models, choose **稍后再说** (Later).

1. Open **分析与修复 → 新建分析工程** (Analysis → New project). Name the project and select **创建并进入** (Create and open).
2. Choose **上传录音/音轨** (Upload) and select an isolated vocal recording in WAV format. To compare two voices, upload a second recording and select it as the reference.
3. Click **开始分析** (Analyze) to see the pitch contour, typical range and loudness in LUFS. Select **前往多轨修音** to open the same project in the multitrack editor.

<details>
<summary><strong>See the multitrack editor</strong> · Carry the suggested settings into the timeline</summary>

Import the project audio as tracks, select a clip and enable pitch correction. Analyze the clip to plot the detected pitch in blue. Click the graph to add points to the target pitch curve.

![Two tracks, suggested pitch settings and the pitch editor for the selected clip](docs/images/timeline.png)

</details>

## Workspaces

| Task | Sidebar label | Tools |
| --- | --- | --- |
| Change a singing voice | **歌曲工作台** | Split vocals from the backing track, compare 2–8 loudness-matched versions, redo a line, restore earlier versions and export WAV or MP3 |
| Arrange a duet | **多轨与修音** | Assign voices by clip, edit pitch curves and crossfades, then export the mix and stems |
| Process a batch | **批量处理** | Queue separation, conversion and mixing, track each file and retry individual failures |
| Change a live voice | **实时变声** | Run RVC or Seed-VC on microphone input, set a noise gate and effects, use hotkeys and record dry and processed tracks |
| Narrate text | **文本配音** | Use CosyVoice3 for zero-shot voice cloning, cross-lingual speech or delivery guided by instructions |
| Dub a video | **台本与视频** | Import text, SRT, MP4 or MKV, transcribe and translate dialogue, choose takes by character and export subtitles and video with the original background audio |
| Inspect a recording | **分析与修复** | Compare voices, reduce noise, reverb and sibilance, separate instruments and backing vocals, and split clips at silences |
| Train a voice | **RVC 训练** | Review clips, train or resume from a checkpoint, audition checkpoints and export weights and an index to the voice library |

**音色库** stores reference recordings and RVC voices. **模型管理** shows installation and download progress. **任务历史** lists previous jobs. **系统设置** switches between the local service and a personal cloud endpoint.

### Redo a single line in a chorus

Separate the vocal and backing tracks in the song workspace. Select part of the chorus and try a reference recording with Seed-VC or a trained RVC voice. Compare voices and pitch settings on the same passage before converting the full song.

Select the line under **局部重新变声** (Local edit), adjust the voice or pitch and listen across both edits. Applying the change creates a version you can revert. Choose a `standard`, `natural`, `clear` or `soft` mix preset and balance the vocals against the backing track before export. [Song conversion workflow](docs/song-conversion-workflow.md)

## Live voice conversion

In **模型管理** (Models), install the RVC runtime and download HuBERT and RMVPE. Open **音色库 → 导入 RVC 模型** and import the `.pth` weights and optional `.index` file. Select **实时变声 → RVC 实时**, choose your input, output and voice, then click **启动实时变声** (Start).

<p align="center">
  <img src="docs/images/rvc-pitch.png" width="666" alt="RVC controls with the purple pitch knob set to +7 semitones" />
</p>

> [!TIP]
> **Does the converted voice sound too low?** At `0` semitones, RVC follows the pitch of your microphone input. With an F0-enabled model, drag the purple **音高偏移** knob upward and try `+5` or `+7`. Speak again when **实时生效** confirms the change. Double-click the knob to reset it to `0`.

On Windows, the effects chain accepts mono-compatible VST3 plugins. The meter shows processing time per block in `ms` and any additional latency the plugin reports in samples (`smp`).

## Models

| Workflow | What to prepare |
| --- | --- |
| Separate and convert vocals | Use BS-RoFormer or UVR-MDX-NET through audio-separator. For conversion from a reference recording, configure the Seed-VC source, weights and Python environment. |
| Run or train RVC | Install the runtime and base models as described above. Training downloads pretrained weights on first use. Each full RVC v2 checkpoint at 40 kHz takes about 1.35 GB. |
| Split stems and restore audio | HTDemucs separates instruments, MDX splits lead and backing vocals, and VoiceFixer handles super-resolution. Weights download on first use. |
| Dub and translate | CosyVoice3 synthesizes speech, Whisper Small transcribes and Qwen2.5 translates. Speaker identification also uses CAMPPlus. Video import and muxing require FFmpeg and FFprobe. |

<details>
<summary><strong>Python environments, model locations and project data</strong></summary>

- **RVC** can use the built-in installer or a separate environment with the [RVC dependencies](backend/requirements-rvc.txt). Point `SONG_VOICE_RVC_PYTHON` at its interpreter for manual setups.
- **Seed-VC** reads the source directory from `SONG_VOICE_SEED_VC_SOURCE` and the interpreter from `SONG_VOICE_SEED_VC_PYTHON`.
- **CosyVoice3** uses `SONG_VOICE_COSYVOICE_PYTHON`. Run `python -m pip install -r backend/requirements-tts.txt` in that environment.
- **Transcription and translation** use the CosyVoice interpreter by default. Override it with `SONG_VOICE_SCRIPT_PYTHON`. Install matching PyTorch and torchaudio packages, then run `python -m pip install -r backend/requirements-script.txt` in that environment.

Source builds store model weights in `models/downloads/` and project audio, caches, SQLite data and exports in `runtime/`. Packaged Windows builds default to `%LOCALAPPDATA%\SongVoiceStudio`. Change these locations in system settings. [Offline models and environment variables](docs/studio-tools-api.md#运行环境与模型)

</details>

## Developer guide

React, TypeScript and Vite power the UI. FastAPI manages projects, jobs and local files. Separate workers run model inference. The Windows desktop shell loads the same UI through Tauri 2 and WebView2. The technical guides below are in Chinese.

| Topic | Documentation |
| --- | --- |
| Codebase | [Structure and coding standards](docs/project-structure.md) · [Architecture](docs/architecture.md) · [Frontend features](docs/frontend-features.md) · [Backend entry points](backend/README.md) |
| APIs | [OpenAPI](contracts/openapi.yaml) · [Backend API](docs/backend-api.md) · [Previews, versions and batches](docs/song-workflows-api.md) · [Studio tools and live sessions](docs/studio-tools-api.md) |
| Integration | [Model integration](docs/model-integration.md) · [Deployment](docs/deployment.md) · [Windows desktop builds](apps/desktop/README.md) |
| Project status | [Implementation plan](docs/implementation-plan.md) · [Validation notes](docs/implementation-plan.md#验证记录) · [Changelog](CHANGELOG.en.md) · [Versioning and releases](VERSIONING.en.md) |

Report problems in [Issues](https://github.com/jokingithub/song-voice-studio/issues). Before opening a pull request, read the [contribution guide](CONTRIBUTING.en.md).

<details>
<summary><strong>Acknowledgements and upstream projects</strong></summary>

- [audio-separator](https://github.com/nomadkaraoke/python-audio-separator) provides vocal and instrumental separation.
- [Seed-VC](https://github.com/Plachtaa/Seed-VC) provides reference-driven speech and singing voice conversion.
- [CosyVoice](https://github.com/FunAudioLLM/CosyVoice) provides local TTS and voice cloning.
- [RVC WebUI](https://github.com/RVC-Project/Retrieval-based-Voice-Conversion-WebUI) informs the RVC ecosystem and interface design.
- [Matcha-TTS](https://github.com/shivammehta25/Matcha-TTS) is bundled as a CosyVoice dependency.
- [ModelScope](https://github.com/modelscope/modelscope) supports model downloads and local model management.
- [React](https://github.com/facebook/react), [TypeScript](https://github.com/microsoft/TypeScript), [Vite](https://github.com/vitejs/vite), [Zustand](https://github.com/pmndrs/zustand), and [Lucide](https://github.com/lucide-icons/lucide) support the frontend.
- [FastAPI](https://github.com/fastapi/fastapi) and [FFmpeg](https://ffmpeg.org/) support the local API, audio processing, and exports.

</details>

<details>
<summary><strong>Star history</strong></summary>

[![Star History Chart](https://api.star-history.com/svg?repos=jokingithub/song-voice-studio&type=Date)](https://star-history.com/#jokingithub/song-voice-studio&Date)

</details>

## License

The [Learning and Research Use License](LICENSE) allows you to use, modify and share the original code, documentation and resources for learning, teaching, personal creation, academic research and other non-commercial purposes.

Commercial products, paid services, SaaS, APIs, commercial workflows and other uses intended to generate revenue, commercial advantage or cost savings require prior written authorization from [jokinmail@163.com](mailto:jokinmail@163.com). Third-party code, dependencies, models, weights, datasets, audio, fonts and images retain their upstream licenses.
