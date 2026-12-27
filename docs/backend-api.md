# 后端 API

完整的 OpenAPI 定义位于 [contracts/openapi.yaml](../contracts/openapi.yaml)。所有接口使用 /api/v1 前缀。

## API 基本约定

- JSON 请求和响应使用 UTF-8。
- 音频文件通过 multipart 或预签名 URL 上传。
- 长任务立即返回 job_id，不阻塞 HTTP 请求。
- 任务进度通过 WebSocket 推送，前端也可以轮询任务状态。
- 云端接口使用 Bearer Token。
- 桌面接口默认只监听本机地址。

## 系统状态

~~~http
GET /api/v1/system
~~~

返回当前运行模式、GPU、显存、存储、队列和功能能力。

## 模型列表

~~~http
GET /api/v1/models?engine=seedvc&status=ready
~~~

返回可用的 UVR5、RVC 和 Seed-VC 模型。

模型管理页使用下面的目录接口查看本机已安装、未安装和可下载的模型。BS-RoFormer 和 UVR-MDX-NET-Inst HQ 5 使用 Hugging Face 精确文件。Seed-VC 和 CosyVoice3 首选魔搭 ModelScope，下载失败时自动回退到 Hugging Face。

~~~http
GET /api/v1/models/catalog
~~~

对返回项中 `downloadable` 为 `true` 的模型，可以启动后台下载并轮询任务状态。

~~~http
POST /api/v1/models/{model_id}/download
GET /api/v1/models/downloads/{job_id}
~~~

下载任务的 `status` 为 `downloading`、`completed` 或 `error`，`progress` 是 0 到 100 的百分比。

## 创建项目

~~~http
POST /api/v1/projects
Content-Type: application/json
~~~

~~~json
{
  "name": "我的歌曲变声",
  "mode": "song_conversion"
}
~~~

项目列表和删除：

~~~http
GET /api/v1/projects?page=1&page_size=20&status=mixed
DELETE /api/v1/projects/{project_id}
~~~

## 上传源音频

桌面模式可以直接使用 multipart 上传。云端模式先创建上传会话。

~~~http
POST /api/v1/projects/{project_id}/source
Content-Type: multipart/form-data
~~~

云端上传完成后调用：

~~~http
POST /api/v1/uploads/{upload_id}/complete
~~~

## 开始分离

~~~http
POST /api/v1/projects/{project_id}/separation
Content-Type: application/json
~~~

~~~json
{
  "model_id": "uvr5-vocal-quality",
  "preset": "vocal_quality",
  "denoise": false,
  "dereverb": false
}
~~~

响应返回任务：

~~~json
{
  "job_id": "job_001",
  "project_id": "project_001",
  "status": "queued",
  "stage": "separating"
}
~~~

## 开始变声

先把目标音色的参考干声上传到项目。

~~~http
POST /api/v1/projects/{project_id}/reference
Content-Type: multipart/form-data
~~~

接口返回的 artifact id 作为 Seed-VC 请求中的 reference_artifact_id。Seed-VC 支持 seedvc-small-wavenet 和 seedvc-base-f0 两个 voice_model_id。RVC 使用模型目录中的 .pth 音色模型，不需要 reference_artifact_id。

~~~http
POST /api/v1/projects/{project_id}/conversion
Content-Type: application/json
~~~

RVC 请求示例：

~~~json
{
  "engine": "rvc",
  "vocal_artifact_id": "artifact_vocals",
  "voice_model_id": "my_voice",
  "index_model_id": "my_voice",
  "f0_method": "rmvpe",
  "pitch_shift": 0,
  "index_rate": 0.0,
  "protect": 0.33
}
~~~

RVC 模型放在 models/downloads/rvc/ 下，主模型使用 .pth 文件，可选索引使用同目录下的 .index 文件。RVC 基础推理资源包含 hubert_base.pt 和 rmvpe.pt，可以从模型管理接口下载到 rvc/base_model/。主下载源不可用时，RMVPE 会回退到魔搭 jaman21/rmvpe。RVC 运行器使用独立 Python 环境，环境变量 SONG_VOICE_RVC_PYTHON 可以指定该环境中的 Python 可执行文件。

Seed-VC 请求示例：

~~~json
{
  "engine": "seedvc",
  "vocal_artifact_id": "artifact_vocals",
  "reference_artifact_id": "artifact_reference",
  "voice_model_id": "seedvc-base-f0",
  "diffusion_steps": 35,
  "length_adjust": 1.0,
  "inference_cfg_rate": 0.7,
  "f0_condition": true,
  "auto_f0_adjust": false,
  "pitch_shift": 0
}
~~~

Seed-VC 试听请求可以只处理一小段人声：

~~~http
POST /api/v1/projects/{project_id}/conversion/preview
Content-Type: application/json
~~~

~~~json
{
  "engine": "seedvc",
  "vocal_artifact_id": "artifact_vocals",
  "reference_artifact_id": "artifact_reference",
  "voice_model_id": "seedvc-base-f0",
  "segment_start_ms": 60000,
  "segment_end_ms": 75000,
  "diffusion_steps": 12,
  "f0_condition": true
}
~~~

试听结果会以 `preview` artifact 登记，任务 metrics 返回 `preview_artifact_id`。片段范围按 vocals artifact 的时间轴计算，单次最长 60 秒。

## CosyVoice3 TTS

本地 TTS 使用 models/downloads/cosyvoice/Fun-CosyVoice3-0.5B。先上传 reference 音频，再创建 TTS 任务。

~~~http
GET /api/v1/tts/capabilities
~~~

~~~http
POST /api/v1/projects/{project_id}/tts
Content-Type: application/json
~~~

~~~json
{
  "model_id": "cosyvoice3-fun-0.5b",
  "text": "欢迎来到声音研究中心。",
  "mode": "zero_shot",
  "prompt_artifact_id": "reference-artifact-id",
  "prompt_text": "这是参考音频里说的原文。",
  "speed": 1.0,
  "fp16": true
}
~~~

zero_shot 模式要求 prompt_artifact_id 和 prompt_text。cross_lingual 模式只需要参考音频，instruct 模式还需要 instruction。任务完成后从 metrics.tts_artifact_id 获取 WAV artifact。CosyVoice3 负责说话和配音，歌声转换仍使用 Seed-VC。TTS artifact 也可以作为 conversion 和 mix 接口的人声输入。

## 开始混音

可先调用下面的接口获取前端需要显示的简单预设和滑杆范围。

~~~http
GET /api/v1/mix/presets
~~~

混音接口保留原有的人声和伴奏音量字段，并增加了几个面向用户的简单选项。

~~~http
POST /api/v1/projects/{project_id}/mix
Content-Type: application/json
~~~

~~~json
{
  "vocal_artifact_id": "artifact_converted_vocal",
  "instrumental_artifact_id": "artifact_instrumental",
  "preset": "natural",
  "vocal_gain_db": 0,
  "instrumental_gain_db": 0,
  "auto_balance": true,
  "music_ducking": true,
  "ducking_db": 4,
  "clarity": 0.35,
  "naturalness": 0.25,
  "auto_loudness": true,
  "format": "wav",
  "sample_rate": 44100
}
~~~

字段 preset 可以使用 standard、natural、clear 或 soft。字段 auto_balance、music_ducking、ducking_db、clarity 和 naturalness 省略时使用预设值。前端传入这些字段后会覆盖预设中的对应值。

试听接口只处理选中的一小段，返回的任务 metrics 中会提供 mix_artifact_id。

~~~http
POST /api/v1/projects/{project_id}/mix/preview
Content-Type: application/json
~~~

~~~json
{
  "vocal_artifact_id": "artifact_converted_vocal",
  "instrumental_artifact_id": "artifact_instrumental",
  "preset": "natural",
  "segment_start_ms": 60000,
  "segment_end_ms": 75000,
  "auto_loudness": true,
  "format": "wav",
  "sample_rate": 44100
}
~~~

试听片段最长 60 秒。试听结果会登记为 preview artifact，不会把项目状态改成 mixed。

旧版只传音量和导出字段的请求仍然有效。

~~~http
POST /api/v1/projects/{project_id}/mix
Content-Type: application/json
~~~

~~~json
{
  "vocal_artifact_id": "artifact_converted_vocal",
  "instrumental_artifact_id": "artifact_instrumental",
  "vocal_gain_db": 0,
  "instrumental_gain_db": 0,
  "fade_in_ms": 0,
  "fade_out_ms": 0,
  "auto_loudness": true,
  "format": "wav",
  "sample_rate": 44100
}
~~~

## 查询任务

~~~http
GET /api/v1/jobs/{job_id}
~~~

## Seed-VC 实时变声

先通过项目参考音频接口上传一个 reference artifact。实时能力和当前可用模型可以通过下面的接口查询。

~~~http
GET /api/v1/realtime/capabilities
~~~

实时会话使用下面的 WebSocket 地址。一个进程同时只允许一个本地实时会话。

~~~text
WebSocket /api/v1/realtime/seedvc
~~~

连接后先发送启动 JSON。浏览器音频块使用单声道 float32 little-endian，采样率由 sample_rate 指定，每个二进制消息必须正好包含 block_ms 对应的采样数。

~~~json
{
  "type": "start",
  "reference_artifact_id": "artifact_reference",
  "voice_model_id": "seedvc-realtime",
  "sample_rate": 16000,
  "channels": 1,
  "block_ms": 180,
  "crossfade_ms": 40,
  "diffusion_steps": 6,
  "inference_cfg_rate": 0.7,
  "max_prompt_length": 3.0,
  "adaptive_diffusion": true,
  "fp16": true
}
~~~

服务端返回 ready JSON 后即可发送音频块。每个音频块会对应一个二进制输出块，之后会跟随一条 metrics JSON。

~~~json
{
  "type": "ready",
  "model_id": "seedvc-realtime",
  "mode": "realtime",
  "sample_rate": 16000,
  "block_frames": 2880,
  "model_sample_rate": 22050,
  "device": "cuda:0"
}
~~~

发送 {"type":"stop"} 结束会话。实时接口使用 Seed-VC 上游的流式分块推理、参考音频缓存和 SOLA 拼接，离线项目转换接口不会复用这个会话。

当未安装 XLSR Tiny 专用实时权重时，能力接口会返回 mode=experimental_fallback 并选择 seedvc-small-wavenet。此模式仍使用常驻 worker 和同一 WebSocket 协议，但后端会自动关闭 FP16 以兼容回退权重，实际是否达到直播级延迟需要在目标 GPU 上测量。

## RVC 实时变声

RVC 实时会话直接使用模型目录中的 .pth 音色模型，不需要 reference artifact。能力和可用音色模型可以通过下面的接口查询。

~~~http
GET /api/v1/realtime/rvc/capabilities
GET /api/v1/models?engine=rvc
~~~

实时会话使用下面的 WebSocket 地址。RVC 与 Seed-VC 共用单个本地实时会话锁。

~~~text
WebSocket /api/v1/realtime/rvc
~~~

连接后先发送启动 JSON。音频块使用单声道 float32 little-endian，浏览器会按 sample_rate 和 block_ms 分块发送。RVC worker 会保留上下文窗口，逐块调用 RVC 推理并返回同长度的音频块。

~~~json
{
  "type": "start",
  "voice_model_id": "FeiyuVoice-RVC-v2__FeiyuVoice-RVC-v2",
  "sample_rate": 16000,
  "channels": 1,
  "block_ms": 160,
  "crossfade_ms": 0,
  "context_ms": 800,
  "right_context_ms": 40,
  "f0_method": "rmvpe",
  "pitch_shift": 0,
  "index_rate": 0.75,
  "protect": 0.33
}
~~~

服务端返回 ready JSON 后即可发送音频块。每个输入块会对应一个二进制输出块，之后会跟随一条 metrics JSON。RVC 实时推理使用独立的 SONG_VOICE_RVC_PYTHON 环境，并复用 RVC 基础资源目录中的 Hubert 与 RMVPE 文件。

## 取消任务

~~~http
POST /api/v1/jobs/{job_id}/cancel
~~~

## 任务事件

~~~text
WebSocket /api/v1/jobs/{job_id}/events
~~~

事件示例：

~~~json
{
  "event": "progress",
  "job_id": "job_001",
  "status": "running",
  "stage": "converting",
  "progress": 62,
  "message": "正在转换人声",
  "metrics": {
    "gpu_memory_used_mb": 8420,
    "gpu_memory_total_mb": 12288
  }
}
~~~

## 统一错误格式

~~~json
{
  "error": {
    "code": "GPU_OUT_OF_MEMORY",
    "message": "当前模型需要更多显存",
    "details": {
      "required_mb": 10400,
      "available_mb": 7200
    },
    "request_id": "req_001"
  }
}
~~~

## 错误码

~~~text
INVALID_AUDIO
UNSUPPORTED_FORMAT
SOURCE_NOT_FOUND
REFERENCE_NOT_FOUND
VOCAL_ARTIFACT_NOT_FOUND
INSTRUMENTAL_ARTIFACT_NOT_FOUND
PREVIEW_SEGMENT_INVALID
PREVIEW_FAILED
MODEL_NOT_FOUND
MODEL_LOAD_FAILED
GPU_NOT_AVAILABLE
GPU_OUT_OF_MEMORY
DEVICE_NOT_AVAILABLE
JOB_NOT_FOUND
JOB_ALREADY_RUNNING
JOB_CANCELLED
ARTIFACT_CHECKSUM_MISMATCH
EXPORT_FAILED
MIXER_NOT_AVAILABLE
MIXING_FAILED
~~~
