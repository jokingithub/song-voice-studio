# 本地歌曲人声处理服务

这个后端提供项目上传、audio-separator 分离任务、RVC 与 Seed-VC 人声转换、CosyVoice3 本地 TTS 和结果查询。

## 代码入口

- [main.py](app/main.py) 装配 FastAPI，[api/router.py](app/api/router.py) 注册业务路由。HTTP 和 WebSocket 通过 [dependencies.py](app/dependencies.py) 共享服务资源。
- [services](app/services/) 处理任务，[jobs](app/jobs/) 管理调度和取消，[core](app/core/) 管理配置、SQLite 和本地存储。
- [engines](app/engines/) 适配各模型，[workers](workers/) 提供独立进程入口。[model_management](app/model_management/) 管理模型清单、导入、下载与安装。

新增模块的文件归属、接口约定和验收要求见[项目结构与代码规范](../docs/project-structure.md#后端规范)。

## 安装依赖

在项目根目录执行下面的命令。

~~~powershell
python -m pip install -r backend/requirements.txt
~~~

CosyVoice 使用独立环境时，再在该环境执行 python -m pip install -r backend/requirements-tts.txt。请通过 SONG_VOICE_COSYVOICE_PYTHON 指向 CosyVoice 的独立 Python 环境，后端不会依赖某台机器的固定目录。

## 启动服务

~~~powershell
python -m uvicorn app.main:app --app-dir backend --host 127.0.0.1 --port 8000
~~~

默认会从项目的 models/downloads/uvr5 读取 BS-RoFormer 模型。运行时数据和 SQLite 数据库保存在项目的 runtime 目录。

模型接口会返回当前目录中可以使用的模型。当前模型 ID 包括 bs-roformer 和 uvr-mdx-net-inst-hq-5。创建分离任务时，把目标 ID 放到 model_id 字段即可切换模型。

Seed-VC 权重和本地依赖从 models/downloads/seed-vc 读取。模型管理页通过 GET /api/v1/models/catalog 查看完整安装状态，并使用 POST /api/v1/models/{model_id}/download 下载可用模型。Seed-VC 和 CosyVoice3 首选 ModelScope，ModelScope 下载失败时自动回退到 Hugging Face。BS-RoFormer 和 UVR-MDX-NET-Inst HQ 5 使用 Hugging Face 上的精确权重文件。下载任务通过 GET /api/v1/models/downloads/{job_id} 查询进度。Seed-VC 目录会检查 checkpoint、配置、语音 tokenizer、声码器和其他运行依赖，只有完整模型才会标记为 ready。接口会优先使用项目内的 Seed-VC 虚拟环境，也可以通过 SONG_VOICE_SEED_VC_SOURCE 和 SONG_VOICE_SEED_VC_PYTHON 指定安装位置。

RVC 音色模型放在 models/downloads/rvc/ 下。每个音色至少需要一个 .pth 文件，可选同名 .index 文件。模型管理页中的 rvc-base-assets 会先从 Hugging Face 下载 hubert_base.pt 和 rmvpe.pt。如果主下载源失败，Hubert 会尝试直接下载，RMVPE 会回退到魔搭 jaman21/rmvpe，文件最终放入 rvc/base_model/。RVC 推理使用独立 Python 环境，先执行 python -m pip install -r backend/requirements-rvc.txt，再通过 SONG_VOICE_RVC_PYTHON 指向该环境中的 Python。实时页的 RVC 模式通过 /api/v1/realtime/rvc 使用同一套模型和基础资源进行麦克风分块推理。当前运行器支持 RMVPE、CREPE、Harvest 和 PM。

CosyVoice3 0.5B 权重从 models/downloads/cosyvoice/Fun-CosyVoice3-0.5B 读取。模型管理页可以从 ModelScope 的 FunAudioLLM/Fun-CosyVoice3-0.5B-2512 一键下载完整权重和 tokenizer 文件。开发时将 CosyVoice 源代码放在 `backend/vendor/cosyvoice`。后端优先查找随包的 `runtime/py-tts/python.exe`，再查找源码父目录和项目根目录下的虚拟环境。可通过 `SONG_VOICE_COSYVOICE_SOURCE`、`SONG_VOICE_COSYVOICE_MODEL_ROOT` 和 `SONG_VOICE_COSYVOICE_PYTHON` 覆盖路径。该模型支持零样本复刻、跨语种复刻和带指令的配音。每次 TTS 任务在独立 Python 进程中加载模型，避免和 Seed-VC 的依赖及显存状态互相污染。

实时变声使用 GET /api/v1/realtime/capabilities 查看能力。优先使用 seedvc-realtime（XLSR Tiny）模型，未安装时可以使用 seedvc-small-wavenet 作为实验性流式回退。实时推理要求 Seed-VC 专用 Python 环境具备 CUDA 或 Apple MPS，音频通过 WebSocket /api/v1/realtime/seedvc 以 float32 little-endian 单声道分块传输。回退模型会自动使用 FP32，专用实时模型才会启用请求中的 FP16。回退模型可以验证流式链路，但需要在目标 GPU 上实测推理耗时。

## 后端回归检查

在仓库根目录使用 Python 3.11 执行以下命令。测试使用临时数据库、临时模型目录和合成音频，测试依赖见 [CI 配置](../.github/workflows/ci.yml)。

~~~powershell
python -m compileall -q backend/desktop_server.py backend/app backend/workers
python -m unittest discover -s backend/tests -v
~~~

## 分离流程

1. POST /api/v1/projects 创建项目。
2. POST /api/v1/projects/{project_id}/source 上传 WAV、MP3、FLAC、M4A、OGG 或 Opus 音频。
3. POST /api/v1/projects/{project_id}/separation 创建分离任务。
4. 轮询 GET /api/v1/jobs/{job_id}，直到任务完成。
5. 从 GET /api/v1/projects/{project_id}/artifacts 获取 vocals 和 instrumental 产物。

分离结果写入 runtime/projects/<project_id>/separation/<job_id>。

## Seed-VC 流程

1. 上传参考音频到 POST /api/v1/projects/{project_id}/reference。
2. 使用分离结果中的 vocals artifact id 和 reference artifact id 调用 POST /api/v1/projects/{project_id}/conversion。
3. voice_model_id 可填 seedvc-small-wavenet 或 seedvc-base-f0。省略时，f0_condition=false 选择 Small Wavenet，f0_condition=true 选择 Base F0。
4. 正式转换前可以调用 POST /api/v1/projects/{project_id}/conversion/preview，并传入 vocals artifact 的 segment_start_ms 和 segment_end_ms。试听片段最长 60 秒，默认选取前 15 秒。
5. 轮询 GET /api/v1/jobs/{job_id}，直到任务完成。
6. 从试听任务 metrics 的 preview_artifact_id 获取试听文件。
7. 正式转换时调用 POST /api/v1/projects/{project_id}/conversion，从任务 metrics 的 converted_vocal_artifact_id 或项目产物列表获取 converted_vocal 文件。
8. 使用 vocals 或 converted_vocal 加 instrumental 调用 POST /api/v1/projects/{project_id}/mix，获取最终 mix 产物。

混音接口支持四个简单预设。GET /api/v1/mix/presets 返回预设和前端滑杆范围。preset 可以使用 standard、natural、clear 或 soft，也可以额外传入 auto_balance、music_ducking、ducking_db、clarity 和 naturalness 覆盖预设值。

需要快速试听时调用 POST /api/v1/projects/{project_id}/mix/preview，并传入 segment_start_ms 和 segment_end_ms。试听片段最长 60 秒，任务完成后从 metrics.mix_artifact_id 获取 preview artifact。

试听结果写入 runtime/projects/<project_id>/preview/<job_id>。Seed-VC 和 RVC 转换结果写入 runtime/projects/<project_id>/conversion/<job_id>，最终混音写入 runtime/projects/<project_id>/mix/<job_id>。

## CosyVoice3 TTS 流程

1. 创建一个 text_dubbing 项目。
2. 使用 POST /api/v1/projects/{project_id}/reference 上传 3 秒以上、包含清晰人声的参考音频。
3. 使用 POST /api/v1/projects/{project_id}/tts 创建 TTS 任务。zero_shot 模式需要同时传入参考音频产物 ID 和与参考音频对应的 prompt_text。
4. 轮询 GET /api/v1/jobs/{job_id}，直到任务完成。
5. 从任务 metrics.tts_artifact_id 或项目产物列表获取 TTS WAV 文件。

示例请求：

    {
      "model_id": "cosyvoice3-fun-0.5b",
      "text": "欢迎来到声音研究中心。",
      "mode": "zero_shot",
      "prompt_artifact_id": "reference-artifact-id",
      "prompt_text": "这是参考音频里说的原文。",
      "speed": 1.0,
      "fp16": true
    }

GET /api/v1/tts/capabilities 和 GET /api/v1/models?engine=cosyvoice 可用于检查模型、源码和 TTS Python 环境是否就绪。

CosyVoice3 负责文字到说话声和配音，现有 Seed-VC 负责已唱歌声的音色转换。TTS 产物也可以作为后续 Seed-VC 转换或混音接口的人声输入。歌词加旋律直接生成歌声仍需要 DiffSinger 等歌声合成引擎。

