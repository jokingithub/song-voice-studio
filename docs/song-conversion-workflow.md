# 歌曲转换流程

## 主流程

~~~text
导入原唱
→ 音频检查
→ UVR5 分离人声和伴奏
→ 选择 RVC 或 Seed-VC
→ 变换人声
→ 时间对齐
→ 音量匹配
→ 混合人声和伴奏
→ 导出 WAV 或 MP3
~~~

## 第一步导入原唱

输入可以是 WAV、FLAC、MP3、M4A、OGG 或 Opus。后端需要记录原始文件名、时长、采样率、声道数和文件校验值。

前端功能包括上传、拖拽导入、波形预览、试听、裁剪和删除。

## 第二步 UVR5 分离

UVR5 输出两个主要文件。

~~~text
separation/vocals.wav
separation/instrumental.wav
~~~

分离任务需要保存模型、预设、降噪选项、去混响选项和运行日志。

前端需要支持分别试听人声和伴奏，并提供“使用已有伴奏”入口跳过分离。

## 第三步 RVC 或 Seed-VC

### RVC

RVC 请求需要包含：

- RVC 模型 ID
- 索引文件 ID
- F0 提取方式
- 半音升降
- Index Rate
- Protect
- 输出采样率

### Seed-VC

Seed-VC 请求需要包含：

- 参考音频 artifact ID
- 扩散步数
- Length Adjust
- F0 Condition
- Auto F0 Adjust
- Pitch Shift

歌曲转换默认 Length Adjust = 1.0。歌声模式启用 F0 条件模型，自动 F0 调整默认关闭。

## 第四步时间对齐

变声结果需要和原始人声保持相同的起始位置和总时长。

对齐模块负责：

- 采样率统一
- 首尾裁剪
- 不足部分补零
- 起始偏移修正
- 人声长度检查
- 伴奏长度检查

## 第五步混音

混音请求需要包含：

- 变声人声 artifact ID
- 伴奏 artifact ID
- 人声音量
- 伴奏音量
- 淡入时间
- 淡出时间
- 输出格式
- 输出采样率

混音结果保存为 WAV，预览文件可以保存为 MP3。

## 缓存规则

每个阶段使用输入文件校验值和参数生成缓存键。

~~~text
separation:{source_checksum}:{model_id}:{preset}
conversion:{vocal_checksum}:{engine}:{voice_id}:{params_hash}
mix:{vocal_checksum}:{instrumental_checksum}:{mix_params_hash}
~~~

参数不变时直接复用结果。参数改变时只重新执行当前阶段和后续阶段。

## 任务状态

~~~text
draft
queued
running
completed
failed
cancelled
~~~

## 阶段状态

~~~text
validating
separating
converting
aligning
mixing
exporting
~~~

## 失败处理

常见错误包括文件格式错误、模型不存在、模型加载失败、GPU 显存不足、音频设备不可用、任务被取消和输出校验失败。错误需要保存稳定的 error_code，前端根据错误码显示用户可理解的提示。
