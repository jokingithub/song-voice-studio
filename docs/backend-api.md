# 后端 API

完整的 OpenAPI 定义位于 [contracts/openapi.yaml](../contracts/openapi.yaml)。所有接口使用 /api/v1 前缀。

多音色试听、参数预设、项目版本、局部重做与批量处理的请求示例和状态约定见[歌曲工作台与批量处理接口契约](song-workflows-api.md)。

分析、修复、分轨、切片、时间线、训练、转写、台本与视频共用项目和任务接口。项目任务列表、各类结果字段、实时 WebSocket 命令及模型配置见[创作工具接口契约](studio-tools-api.md)。

## API 基本约定

- JSON 请求和响应使用 UTF-8。
- 音频文件通过 multipart 或预签名 URL 上传。
- 桌面端长任务返回 HTTP 202 和任务对象，使用其中的 `id` 轮询 `GET /api/v1/jobs/{job_id}`。
- 云端接口使用 Bearer Token。
- 桌面接口默认只监听本机地址。HTTP 和 WebSocket 接受同源、本机回环地址以及 Tauri 页面。独立部署的前端可通过后端环境变量 `SONG_VOICE_ALLOWED_ORIGINS` 添加网页来源，多个来源以逗号分隔，包含协议和端口。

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

## 项目音轨与音色库

`GET /api/v1/projects/{project_id}/artifacts` 默认返回当前原唱的音轨和可复用的参考音频、TTS 产物。重新分离后，默认列表会隐藏上一次分离后的变声、试听和混音结果。生成新的变声人声后，默认列表只显示这次变声之后生成的混音。替换原唱会重置项目进度。

使用 `?include_history=true` 可以查看包含旧版本的全部产物，按返回的 `download_url` 下载对应文件。`source_artifact_id` 标明对应原唱。旧数据库首次升级时按音频登记顺序关联原唱。

`GET /api/v1/references?limit_projects=25` 一次返回最近 25 个项目的参考音频，相同内容保留最近一次登记。项目数可设为 1 至 100。

## 开始分离

~~~http
POST /api/v1/projects/{project_id}/separation
Content-Type: application/json
~~~

~~~json
{
  "model_id": "bs-roformer",
  "preset": "vocal_quality",
  "denoise": false,
  "dereverb": false
}
~~~

`preset` 可选 `fast_preview`、`vocal_quality`（默认）和 `karaoke_clean`，分别使用不同的分块重叠参数。相同配置可复用模型，空闲 60 秒或切换引擎时释放。

响应示例

~~~json
{
  "id": "job_001",
  "project_id": "project_001",
  "type": "separation",
  "status": "queued",
  "stage": "validating",
  "progress": 0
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

RVC 整首转换与试听均支持 `use_index`。设为 `false` 时跳过索引检索。启用时可传模型列表中的 `index_model_id` 及大于零的 `index_rate`，后者默认值为 0。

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

传入同项目的 `instrumental_artifact_id` 可同时获得带伴奏的 `preview_mix_artifact_id`。系统截取同一时间段的伴奏并匹配原始人声音量。可用 `instrumental_pitch_shift` 指定伴奏升降的半音数，省略时跟随人声的手动移调，整八度时沿用原伴奏。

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

混音和混音试听均支持 `original_vocal_artifact_id`。传入当前项目分离出的原始人声时，系统优先匹配其均方根电平，再应用手动增益和伴奏退让。省略该字段时使用预设的平衡逻辑。

工作台从已生成干声的 `conversion.pitch_shift` 读取移调记录。监听用 `GET /api/v1/artifacts/{artifact_id}/download?pitch_shift=7`，导出向 `instrumental_pitch_shift` 传同一数值。两个接口共用移调后的伴奏，范围为 −24 到 +24 半音，默认使用原调。旧版缺少移调记录时，可在对比试听和混音导出页手选伴奏调高。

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

RVC 的 `ready` 包含 `pitch_supported` 和 `pitch_shift`。带 F0 的音色使用麦克风的基频，默认偏移为 0 半音。运行中可发送 `{"type":"pitch","pitch_shift":7}`，将偏移设为相对原声的 +7 半音。取值为 −24 到 +24 的整数。收到 `{"type":"pitch","pitch_shift":7}` 表示已生效，之后的变声帧在 `metrics.pitch_shift` 中报告当前值。原声旁路期间仍可调整，恢复变声后生效。每次连接以本次启动参数为准。

未启用 F0 的音色返回 `pitch_supported: false` 和 `pitch_shift: 0`。对这类音色或 Seed-VC 发送调音命令，或传入无效偏移量，会收到可恢复的 `INVALID_COMMAND` 错误。旧版后端缺少 `pitch_supported` 字段时，偏移量仅在启动时生效。

## 取消任务

~~~http
POST /api/v1/jobs/{job_id}/cancel
~~~

单个后端进程内，离线推理和实时会话共用一个执行位置，CPU 混音最多并行两项。取消排队任务会立即移出队列。取消执行中的 RVC、Seed-VC 或 CosyVoice 任务会终止推理子进程。分离和混音在当前计算结束后释放资源，取消后丢弃输出。重复取消返回当前任务状态。

推理子进程默认超时为 7200 秒，环境变量 `SONG_VOICE_INFERENCE_TIMEOUT_SECONDS` 可调整，设为 0 可关闭超时。重启后，中断的任务标记为 `failed`，错误码为 `JOB_INTERRUPTED`，可重新提交。

`POST /api/v1/settings/cleanup-previews` 清理已结束任务的试听文件和对应记录，返回删除数量及释放空间。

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
