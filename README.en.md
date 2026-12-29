<div align="center">
  <img src="frontend/public/assets/brand-logo.jpg" alt="Song Voice Studio" width="120" />
  <h1>Song Voice Studio</h1>
  <p>A local-first workspace for song vocal processing, voice conversion, and voice-over production.</p>
  <p>
    <a href="README.md">中文</a> ·
    <a href="CONTRIBUTING.en.md">Contribution guide</a>
  </p>
  <p>
    <img src="https://img.shields.io/badge/Python-3.11%2B-3776AB?logo=python&logoColor=white" alt="Python" />
    <img src="https://img.shields.io/badge/React-18-61DAFB?logo=react&logoColor=111827" alt="React" />
    <img src="https://img.shields.io/badge/FastAPI-local%20API-009688?logo=fastapi&logoColor=white" alt="FastAPI" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-learning%20%26%20research--commercial%20by%20permission-6B7280" alt="Learning and research use license" /></a>
  </p>
</div>

## English

Song Voice Studio is a local-first audio workspace for song vocal processing, reference-voice conversion, previews, mixing, TTS dubbing, and job tracking. The UI is built with React and TypeScript, the local API uses FastAPI, and model inference runs through isolated engines and workers.

### Capabilities

- **Vocal separation** with audio-separator, BS-RoFormer, and UVR-MDX-NET.
- **Reference-based voice conversion** with Seed-VC, including short previews and full conversion jobs.
- **Local voice-over production** with CosyVoice3 zero-shot cloning, cross-lingual cloning, and instruct-based dubbing.
- **Mixing and export** with sample-rate normalization, vocal alignment, and four built-in mix presets.
- **Realtime audio transport** through a WebSocket float32 mono stream and capability discovery API.
- **Desktop and cloud-ready UI** with a shared project format and API contract.

### Quick start

Install frontend dependencies and start Vite:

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

### Models and runtime files

Place model weights in the local `models/downloads/` directory. User audio, caches, SQLite data, and exports live under `runtime/`. These files are ignored by Git and are not part of project contributions.

### Workflow

```text
Import a song
  → Separate vocals and instrumental
  → Upload a reference voice
  → Preview or run Seed-VC conversion
  → Tune the mix preset
  → Export WAV / MP3
```

### Project structure

```text
apps/desktop/            Tauri 2 Windows desktop shell (WebView2 + backend sidecar)
backend/                 FastAPI, local jobs, audio engines, and desktop_server.py
contracts/               OpenAPI and JSON Schema contracts
docs/                    Product, architecture, deployment, and API docs
frontend/                Unified React + TypeScript + Vite UI (Desktop & Cloud)
packaging/               Windows NSIS installer staging and build scripts
models/downloads/        Local model weights, ignored by Git
runtime/                 User projects and runtime data, ignored by Git
```

### Documentation

- [Project structure and coding standards (Chinese)](docs/project-structure.md)
- [Implementation plan and acceptance criteria (Chinese)](docs/implementation-plan.md)
- [System architecture](docs/architecture.md)
- [Deployment design](docs/deployment.md)
- [Song conversion workflow](docs/song-conversion-workflow.md)
- [Backend API](docs/backend-api.md)
- [Frontend features](docs/frontend-features.md)
- [Model integration](docs/model-integration.md)
- [OpenAPI contract](contracts/openapi.yaml)
- [Contribution guide](CONTRIBUTING.en.md)
- [Versioning and Releases](VERSIONING.en.md)
- [Changelog](CHANGELOG.en.md)

### Contributing

Community contributions are welcome through Issues and Pull Requests. Read the [English contribution guide](CONTRIBUTING.en.md) before opening a PR. It defines branch names, commit format, checks, PR content, and contribution licensing.

### Acknowledgements

This project builds on the following open-source projects. Thank you to their maintainers and contributors.

- [audio-separator](https://github.com/nomadkaraoke/python-audio-separator) provides vocal and instrumental separation.
- [Seed-VC](https://github.com/Plachtaa/Seed-VC) provides reference-driven speech and singing voice conversion.
- [CosyVoice](https://github.com/FunAudioLLM/CosyVoice) provides local TTS and voice cloning.
- [RVC WebUI](https://github.com/RVC-Project/Retrieval-based-Voice-Conversion-WebUI) informs the RVC ecosystem and interface design.
- [Matcha-TTS](https://github.com/shivammehta25/Matcha-TTS) is bundled as a CosyVoice dependency.
- [ModelScope](https://github.com/modelscope/modelscope) supports model downloads and local model management.
- [React](https://github.com/facebook/react), [TypeScript](https://github.com/microsoft/TypeScript), [Vite](https://github.com/vitejs/vite), [Zustand](https://github.com/pmndrs/zustand), and [Lucide](https://github.com/lucide-icons/lucide) support the frontend.
- [FastAPI](https://github.com/fastapi/fastapi) and [FFmpeg](https://ffmpeg.org/) support the local API, audio processing, and exports.

Third-party source code, dependencies, models, weights, datasets, audio, fonts, and images retain their original licenses.

### Star history

[![Star History Chart](https://api.star-history.com/svg?repos=jokingithub/song-voice-studio&type=Date)](https://star-history.com/#jokingithub/song-voice-studio&Date)

### License

The original code, documentation, and resources in this repository are available under the [Learning and Research Use License](LICENSE). Learning, teaching, personal creation, academic research, and other non-commercial use are permitted. Commercial products, paid services, SaaS or APIs, commercial workflows, and other use intended to obtain revenue, commercial advantage, or cost savings require prior written authorization from `jokinmail@163.com`.

Third-party content is not covered by the project license.
