# 模型引擎集成

## 引擎适配器原则

模型代码不直接暴露给 API 和前端。每个模型由适配器包装成统一的音频引擎。

## 统一接口

~~~python
class AudioEngine:
    engine_id: str

    def validate(self, request) -> None:
        """检查输入文件、模型和参数。"""

    def estimate(self, request) -> dict:
        """返回预计耗时、显存和输出格式。"""

    def run(self, request, reporter, cancellation) -> list:
        """执行任务并返回 artifact 列表。"""

    def cancel(self) -> None:
        """停止正在运行的进程。"""
~~~

## audio-separator 适配器

输入是完整歌曲，输出是人声和伴奏。

当前实现通过 audio-separator 调用 BS-RoFormer 和 UVR-MDX-NET 模型。模型文件和配置放在 models/downloads/uvr5，分离任务通过本地 API 创建并由后台任务执行。

~~~text
input.source_audio
→ uvr5 model
→ output.vocals
→ output.instrumental
~~~

适配器需要处理模型选择、预设、降噪、去混响、进度和输出检查。

## RVC 适配器

输入是分离后的人声和目标 RVC 模型。输出是变声人声。

当前实现通过 [rvc_runner.py](../backend/workers/rvc_runner.py) 在独立 RVC Python 环境中调用 rvc-python。RVC 音色模型从 models/downloads/rvc 递归扫描，.pth 是必需文件，旁边的 .index 文件会自动关联。基础 Hubert 和 RMVPE 文件由模型管理接口下载到 rvc/base_model。POST /api/v1/projects/{project_id}/conversion 和 /conversion/preview 已经可以根据 engine=rvc 创建整首转换或片段试听任务。

需要校验：

- .pth 文件
- 可选 .index 文件
- F0 方法
- 目标模型采样率
- 半音升降范围
- Index Rate
- Protect

当前运行器支持 rmvpe、crepe、harvest 和 pm，FCPE 仍需单独的推理实现。RVC 依赖通过 backend/requirements-rvc.txt 安装，避免与 Seed-VC 和主 API 环境发生版本冲突。

RVC 实时变声通过 [realtime_rvc_worker.py](../backend/workers/realtime_rvc_worker.py) 常驻加载同一套权重。WebSocket /api/v1/realtime/rvc 接收麦克风 float32 分块，worker 保留上下文窗口后逐块调用 RVC pipeline，输出等长音频块。实时页支持 RVC 与 Seed-VC 切换、RVC 音色选择、F0 方法、音高偏移和 Index Rate。

## Seed-VC 适配器

输入是分离后的人声和参考音频。输出是变声人声。

离线变声通过 [seed_vc_runner.py](../backend/workers/seed_vc_runner.py) 在 Seed-VC 独立虚拟环境中加载上游 inference.py。API 使用 seedvc-small-wavenet 和 seedvc-base-f0 两个模型 ID，权重与配置从 models/downloads/seed-vc/checkpoints 递归查找。POST /api/v1/projects/{project_id}/reference 保存参考音频，POST /api/v1/projects/{project_id}/conversion 创建后台转换任务。

实时变声通过 [realtime_seed_vc_worker.py](../backend/workers/realtime_seed_vc_worker.py) 处理 `/api/v1/realtime/seedvc` 的音频分块。RVC 与 Seed-VC 复用同一套[实时帧协议](../backend/app/engines/stream.py)。

需要校验：

- 参考音频存在
- 参考音频时长
- 扩散步数
- Length Adjust
- F0 Condition
- Auto F0 Adjust
- Pitch Shift

f0_condition=true 时选择 Base F0 模型，f0_condition=false 时选择 Small Wavenet 模型。显式传入 voice_model_id 后，运行器会按所选检查点的固定条件模式执行。Length Adjust、扩散步数、推理 CFG、自动 F0 对齐和半音调整都从转换请求传入。

## Mixer 适配器

混音器负责：

- 采样率统一
- 声道统一
- 时长对齐
- 起始偏移处理
- 增益匹配
- 淡入和淡出
- WAV 和 MP3 导出

## CosyVoice3 TTS 适配器

输入是文字和参考音频，输出是 24 kHz WAV 语音。当前使用本地 Fun-CosyVoice3-0.5B，适合普通说话、零样本音色复刻和配音指令控制。

处理链路是 text + reference audio + prompt text/instruction → CosyVoice3 0.5B → output.tts。

TTS 任务通过 POST /api/v1/projects/{project_id}/tts 创建，任务完成后在 metrics.tts_artifact_id 返回语音产物。[cosyvoice_tts_runner.py](../backend/workers/cosyvoice_tts_runner.py) 在独立 Python 子进程中执行推理，使用 SONG_VOICE_COSYVOICE_PYTHON 指定的 CosyVoice 环境。zero_shot 模式要求参考音频和参考文本，cross_lingual 模式只要求参考音频，instruct 模式要求参考音频和自然语言指令。

CosyVoice3 不负责歌词和旋律到歌声的声学合成。当前项目的歌唱链路仍是音频分离后使用 Seed-VC 进行歌声音色转换。

## 进程隔离

UVR5、RVC 和 Seed-VC 的 Python 依赖可能不同。适配器可以直接调用 Python 模块，也可以通过独立虚拟环境或子进程调用。

API 只接收统一的引擎请求和统一的输出 artifact，不依赖具体安装方式。

## 模型清单

models/manifests 保存模型元数据，不保存权重本身。

~~~json
{
  "id": "seedvc-singing-v1",
  "engine": "seedvc",
  "name": "Seed-VC Singing",
  "version": "v1",
  "tasks": ["singing_voice_conversion"],
  "sample_rate": 44100,
  "requires_reference_audio": true,
  "files": [
    {
      "name": "checkpoint.pth",
      "url": "https://example.invalid/model",
      "sha256": "replace-with-real-checksum"
    }
  ]
}
~~~

## 依赖固定

打包时固定模型版本、配置文件、Python 版本、PyTorch 版本和 CUDA 版本。不要让桌面安装器直接执行未固定的上游依赖文件。
