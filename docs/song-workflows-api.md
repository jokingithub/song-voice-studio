# 歌曲工作台与批量处理接口契约

所有路径以 `/api/v1` 开头，以下省略前缀。`P` 代表 `/projects/{project_id}`。请求使用 JSON。列表返回 `{items: [...]}`。时间以毫秒计，音高以半音计。沿用 [OpenAPI](../contracts/openapi.yaml) 和现有的 [Job](../contracts/job.schema.json)、[Artifact](../contracts/artifact.schema.json)。

- `ConversionSettings` 沿用整首 `ConversionRequestPayload` 的参数，去掉 `vocal_artifact_id`。`engine` 必填，支持 `rvc`、`seedvc`。RVC 选已安装的 `voice_model_id`，Seed-VC 使用本项目的 `reference_artifact_id`。支持同一个模型的不同参数版本。
- `MixSettings` 沿用 `MixParams`，去掉 `original_vocal_artifact_id`。人声、原始人声、伴奏的 ID 由当前操作提供。未指定的参数使用现有后端默认值。`name` 去除两端空白后为 1 至 80 个字符。
- 异步操作返回 `202 Job`，轮询 `GET /jobs/{job_id}`，取消用 `POST /jobs/{job_id}/cancel`。音频通过现有 `GET /artifacts/{artifact_id}/download` 读取。`400` 输入或模型不可用，`404` 资源不存在，`409` 当前音轨或状态已变化，`422` 字段校验失败。错误沿用 FastAPI 的 `detail`。

## 同片段多音色试听

`POST P/comparisons` 返回 `202 Job`。入参如下，`instrumental_artifact_id` 可省略。`variants` 有 2 至 8 项，时间范围为左闭右开，长度大于零且最多 60 秒。

~~~json
{
  "vocal_artifact_id": "vocals-id",
  "instrumental_artifact_id": "backing-id",
  "segment_start_ms": 2000,
  "segment_end_ms": 7000,
  "variants": [
    {"name": "原调", "conversion": {"engine": "rvc", "voice_model_id": "voice-a"}},
    {"name": "升两半音", "conversion": {"engine": "seedvc", "reference_artifact_id": "ref-id", "pitch_shift": 2, "f0_condition": true}}
  ]
}
~~~

成功时 `job.metrics.variants` 按请求顺序返回 `{name, conversion, preview_artifact_id, preview_mix_artifact_id}`。各版干声统一响度，带伴奏时额外提供混音，未传伴奏时混音 ID 为 `null`。`conversion` 可以直接加上 `vocal_artifact_id` 提交到 `POST P/conversion`。选定后可保存为下方项目版本，重开时恢复选定参数。清理试听缓存后可重新生成试听。

## 全局预设与项目版本

- `POST /presets` 传 `{name, conversion, mix}`，返回 `201 Preset`，包含请求字段及 `id, created_at`。`mix` 可省略，默认 `{}`。`GET /presets` 返回预设列表，`DELETE /presets/{preset_id}` 返回 `204`。同名预设按 ID 区分。跨项目使用时重新选取本项目的参考音频。载入时允许重新指定已缺失的音色和索引。
- `POST P/versions` 传 `{name, conversion, mix, vocal_artifact_id?}`，返回 `201 Version` 并激活。`vocal_artifact_id` 绑定当前分离人声或已生成干声，省略时取当前使用的人声。版本包含预设字段以及 `project_id, source_artifact_id, vocal_artifact_id, parent_version_id`。首个版本的 `parent_version_id` 可为 `null`。
- `GET P/versions` 返回 `{items: Version[], active_version_id: string | null}`，最新版本在前。`POST P/versions/{version_id}/restore` 返回 `200 Version`，恢复该版本的音轨选择和参数。恢复后刷新当前项目的产物及版本列表，在表单中回填 `conversion` 与 `mix`。默认产物列表中最后的 `converted_vocal` 对应选定版本，选择原始人声时隐藏新版干声。历史下载仍使用 `?include_history=true`。换原唱、重新分离或整首变声时刷新活动选择。

## 局部重新变声

`POST P/edits/preview` 返回 `202 Job`。`base_artifact_id` 是当前正在试听的整轨人声（原始人声或转换结果），`vocal_artifact_id` 是本次送入模型的原始分离人声。选段长 100 至 60000 ms，`crossfade_ms` 默认 30，范围 0 至 500，最长为选段一半。交叉淡化在选区内进行。

~~~json
{
  "base_artifact_id": "converted-id",
  "vocal_artifact_id": "vocals-id",
  "segment_start_ms": 3200,
  "segment_end_ms": 5900,
  "crossfade_ms": 30,
  "conversion": {"engine": "rvc", "voice_model_id": "voice-b", "pitch_shift": 2}
}
~~~

成功时 `job.metrics` 包含输入字段和 `preview_artifact_id`。这是试听用的完整合成轨，可从选区前一秒开始播放以核对接缝。选区外波形和总帧数与基准轨一致。丢弃试听时保留原轨。

`POST P/edits/{job_id}/apply` 传 `{name?, mix?}`，默认名称为「局部重做」。返回 `201 Version`，该版本的 `vocal_artifact_id` 是已保存的新干声。重复应用同一个试听返回第一次的版本。撤销时用该版本的 `parent_version_id` 调用恢复接口，刷新音轨。试听已清理或基准轨已变化时重新试听。

## 批量处理中心

每个文件通过现有创建项目和上传原唱接口得到独立的 `project_id` 和 `source_artifact_id`。Seed-VC 的参考音频也按项目上传。`POST /batches` 返回 `202 Batch`，接受 1 至 100 项，项目在同一批内唯一。每项先分离，提供 `conversion` 则变声，提供 `mix` 则混音并导出。省略变声时使用分离出的人声。`separation` 可省略，参数沿用单曲分离。

~~~json
{
  "items": [
    {"project_id": "p1", "source_artifact_id": "s1", "separation": {"model_id": "bs-roformer"}},
    {"project_id": "p2", "source_artifact_id": "s2", "conversion": {"engine": "rvc", "voice_model_id": "voice-a"}, "mix": {"format": "wav"}}
  ]
}
~~~

- `GET /batches` 返回最近的批次列表，`GET /batches/{batch_id}` 返回单个 `Batch`。轮询到所有项目结束。`POST /batches/{batch_id}/cancel` 取消所有未完成项。
- `POST /batches/{batch_id}/items/{item_id}/cancel` 取消单项，`POST /batches/{batch_id}/items/{item_id}/retry` 单独重试失败项。三个操作均返回 `202 Batch`。重试保留仍然有效的上游结果。
- `Batch` 为 `{id, created_at, status, items}`。`items` 按提交顺序返回。批次和单项 `status` 均为 `queued | running | completed | failed | cancelled`。单项失败后继续处理后续项。单项 `stage` 为 `separation | conversion | mixing`，`progress` 为该项整体完成百分比。`output_artifact_id` 指向最后一步的文件，`output_path` 是相对运行目录的存储路径，分离后的另一个音轨可从项目取回。

~~~json
{
  "id": "batch-id", "created_at": "2026-01-01T00:00:00Z", "status": "completed",
  "items": [{
    "id": "item-id", "project_id": "p1", "source_artifact_id": "s1", "filename": "录音.wav",
    "status": "completed", "stage": "mixing", "progress": 100, "job_id": "job-id",
    "error_message": null, "output_artifact_id": "mix-id", "output_path": "projects/p1/mix/job-id/mix.wav"
  }]
}
~~~

`job_id`、`error_message`、`output_artifact_id`、`output_path` 在无对应信息时返回 `null`。
