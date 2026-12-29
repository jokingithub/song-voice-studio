# 创作工具接口契约

基础路径 `/api/v1`。下文 `P` 表示 `/projects/{project_id}`。复用现有创建项目、上传 `P/source` 或 `P/reference`、`GET P/artifacts` 和 `GET /artifacts/{id}/download`。同一项目可以多次上传 reference 来追加录音。替换 source 会让基于旧源的处理失效。新增产物 kind 包括 processed、stem、slice、video、subtitle、recording。音频时间使用整数毫秒，选区左闭右开，音高用半音，增益用 dB。涉及音频处理的 POST 默认为 JSON，返回 202 Job。轮询 `GET /jobs/{id}`，取消用 `POST /jobs/{id}/cancel`。下文箭头右侧为完成后的 `job.metrics`，标有同步的接口直接返回相应内容。`GET P/jobs?type=analysis&limit=20` 返回最近任务 `{items:Job[]}`，type 可选。新增 type 为 analysis、restoration、stems、slicing、timeline、training、transcription、dubbing、video，对应新增阶段 analyzing、restoring、slicing、rendering、training、transcribing，也可复用已有阶段。资源缺失返回 404，项目状态或版本冲突返回 409，参数错误返回 422。推理失败查看 Job.error_message。空值和无有效音高以 null 表示。

## 分析、修复与分轨

基频每 10 毫秒估算一次，长录音按步长抽取最多 6000 点供绘图。`time_ms` 相对整条素材，`cents` 为距离最近十二平均律音高的音分偏差。常用音域取有效基频的第 10 和第 90 百分位。响度按 BS.1770 K 加权和双门限计算。底噪按 40 毫秒帧电平的第 10 百分位估算，动态范围采用第 95 与第 10 百分位之差。亮度基于频谱重心，厚度取 80–400 Hz 的能量占比，气声取高频平坦度与占比的组合。相似度比较两段录音的归一化频带能量分布，受音高、伴奏与录音设备影响。

- `POST P/analysis`，`{artifact_id,start_ms?:0,end_ms?:null,compare_artifact_id?:null}` → `{artifact_id,start_ms,end_ms,pitch:[{time_ms,hz,midi,cents}],min_hz,max_hz,range_hz:[low,high],spectrum:[{hz,db}],spectrogram:{times_ms:number[],frequencies_hz:number[],db:number[][]},lufs,peak_db,dynamic_db,noise_db,snr_db,voiced_ratio,brightness,thickness,breathiness,similarity,score,reasons:string[],suggestions:{pitch_shift,index_rate,protect}}`。声谱图每行一个频带。音色属性与相似度为 0–1，评分为 0–100。建议参数可以带入原有试听或时间线。
- `POST P/restoration`，`{artifact_id,start_ms?,end_ms?,denoise?:true,dereverb?:false,hum_hz?:0,deess?:false,deplosive?:false,enhance?:false,target_lufs?:null,super_resolution?:false}` → `{original_artifact_id,processed_artifact_id,matched_artifact_id,input_lufs,output_lufs}`。工频可选 0、50、60。matched 是用于和原始选段等响对比的修复版。target_lufs 为 -36 至 -8。
- `POST P/stems`，`{artifact_id,mode:'band'|'vocals'|'all'}` → `{stems:[{name,artifact_id}],engine}`。乐队输出 vocals、drums、bass、other；人声输入输出 lead、backing；all 同时输出两组。
- `POST P/slices`，`{artifact_id,threshold_db?:-40,min_silence_ms?:300,min_clip_ms?:250,padding_ms?:50,max_clip_ms?:30000}` → `{slices:[{start_ms,end_ms,artifact_id}]}`。

## 时间线与修音

- 同步 `GET P/timeline` 与 `PUT P/timeline` 均返回 `{revision:number,tracks:Track[]}`。首次为 0 和空轨。PUT 提交同一结构，revision 传当前版本，每次保存递增。同步 `POST P/timeline/undo` 提交 `{revision}` 撤销一次并返回新状态。
- Track 为 `{id:string,name:string,mute?:false,solo?:false,pan?:0,gain_db?:0,clips:Clip[]}`。pan 为 -1 至 1。Clip 为 `{id:string,artifact_id,start_ms,end_ms,position_ms,gain_db?:0,pitch_shift?:0,fade_in_ms?:0,fade_out_ms?:0,conversion?:ConversionSettings|null,tuning?:Tuning|null}`。id 由客户端生成，start/end 对应源素材，position 是时间线起点。轨道可重叠，使用淡入淡出做交叉淡化。ConversionSettings 同歌曲预设，不含 vocal_artifact_id。
- Tuning 为 `{root?:0,scale?:'chromatic'|'major'|'minor',target_midi?:number|null,strength?:1,curve?:[{time_ms,midi}]}`。根音 C=0 至 B=11，目标和曲线为 MIDI 音高，曲线时间相对片段开头，强度 0–1。用分析接口取得音准偏差。
- `POST P/timeline/render`，`{revision,preview?:false,start_ms?:0,end_ms?:null,export_stems?:true}` → `{revision,mix_artifact_id,stems:[{track_id,artifact_id}],reused_clips:number}`。试听也使用已保存版本。

## RVC 训练

准备、训练、试听、导出分别进入 `slicing`、`training`、`converting`、`exporting` 阶段。恢复监控时按 `engine` 识别操作，排队时所有任务的阶段都是 `validating`。

任务类型统一为 `training`，四个操作的 `engine` 依次为 `rvc-prepare`、`rvc-training`、`rvc-listen`、`rvc-export`。续训时沿用原任务的 `prepare_job_id` 和 `clip_ids`。省略 `resume_epoch` 会从最近的完整检查点恢复。`save_every` 表示保存间隔轮数，最后一轮始终保存。每个完整检查点包含生成器、判别器、优化器、随机状态和试听权重，40 kHz v2 实测约 1.35 GB。已完成的检查点保存在项目目录的 `rvc-checkpoints/{job_id}`。

- `POST P/training/prepare`，`{artifact_ids:string[],denoise?:true,dereverb?:false,min_silence_ms?:300,max_clip_ms?:10000}` → `{clips:[{artifact_id,duration_ms,score,reasons:string[]}]}`。以任务 id 标识本批素材。
- `POST P/training/run`，`{prepare_job_id,clip_ids:string[],epochs?:10,batch_size?:2,save_every?:1,learning_rate?:0.0001,resume_job_id?:string|null,resume_epoch?:number|null}`，clip_ids 为选中切片的 artifact_id，epochs 为目标总轮数。提取特征和 F0 后训练。运行中及结束 metrics 为 `{epoch,epochs,losses:[{epoch,loss}],vram_mb,eta_seconds,checkpoints:number[]}`。用任务取消停止，续训使用已保存的检查点。
- `POST P/training/listen`，`{training_job_id,epoch,artifact_id}` → `{audio_artifact_id}`，用指定素材试听。
- `POST P/training/export`，`{training_job_id,epoch,name}` → `{voice_model_id,index_model_id,pth_artifact_id,index_artifact_id,training_job_id,epoch}`，下载权重与索引使用产物接口，音色库使用现有模型列表刷新。

## 转写、台本与视频

角色使用当前项目内不超过 30 秒的参考音频。可先保存尚未分配角色的台词。合成优先使用语气指令，其次使用参考原文进行零样本配音，两者均为空时走跨语言模式。渲染时至少选择一个句子的配音版本，尚未配音的句子保留时段和字幕。MP4 使用 AAC 和 mov_text 字幕，MKV 使用 FLAC 和 SubRip 字幕。

- `POST P/transcription`，`{artifact_id,language?:'auto',speakers?:1}` → `{segments:Line[],text,language}`，speakers 为预计人数。结果先预览再写入台本或回填原配音页的 prompt_text。Line 为 `{id:string,start_ms,end_ms,speaker:string,text:string,translation?:string,versions?:string[],selected_artifact_id?:string|null}`，versions 为该句配音产物 id 数组。
- 同步 `GET P/script` 与 `PUT P/script` 返回 `{revision:number,lines:Line[],roles:Role[],video_artifact_id?:string|null,background_artifact_id?:string|null}`，首次为 0 和空数组。PUT 提交同一结构，revision 传当前版本。Role 为 `{name:string,prompt_artifact_id:string,prompt_text?:string,instruction?:string,speed?:1}`。按 speaker 匹配 name。修改后先保存。
- 同步 `POST P/script/import` 提交 `{text:string}`，自动识别 SRT 或逐行文本，可用「角色：台词」，返回 `{lines:Line[]}` 预览。同步 `POST P/script/subtitles` 提交 `{lines:Line[]}` 直接返回 SRT 文件。优先使用非空 translation。
- `POST P/script/translate`，`{lines:Line[],target_language:'en'|'zh',polish?:false}` → `{lines:Line[]}`，预览翻译或润色后再保存。
- `POST P/script/synthesize`，`{revision,line_id}` → `{line_id,audio_artifact_id,duration_ms,overrun_ms}`。前端将新 id 加入该句 versions 并选中，调用 PUT 保存；旧版本可单独切换。
- `POST P/video` 以 multipart/form-data 上传 file (MP4/MKV)，返回 202 Job → `{video_artifact_id,audio_artifact_id,dialogue_artifact_id,background_artifact_id,duration_ms}`。转写使用 dialogue_artifact_id。将视频和背景 id 写入台本。
- `POST P/script/render`，`{revision,include_video?:false,align?:true,background_gain_db?:0}` → `{audio_artifact_id,video_artifact_id:string|null,subtitle_artifact_id,overruns:[{line_id,overrun_ms}]}`。按选择的逐句版本渲染。

## 实时会话

保留现有 RVC 和 Seed-VC 的启动、二进制帧与指标。收到 ready 后可发送以下 JSON 命令，命令失败返回 `{type:'error',code,message}`。选项和场景预设由客户端本地持久化。

- `{type:'effects',effects:{denoise?:0,low_db?:0,mid_db?:0,high_db?:0,compression?:0,reverb?:0,delay?:0,space?:0,distortion?:0,style?:'clean'|'electronic'|'robot'|'phone',vst_id?:string|null,vst_bypass?:false}}`。三个 EQ 为 ±12 dB，其他强度 0–1，省略表示关闭。确认 `{type:'effects',active:true}`。同步 `GET /realtime/vst` 返回 `{available:boolean,items:[{id,name}],reason?:string}`，vst_id 为空即卸载。帧指标附加 effects_ms 和 vst_ms，异常时回到内置效果并附加 vst_error。
- `{type:'bypass',enabled:boolean}` 为 true 时直接听原声。独立 `WS /realtime/hotkeys` 建连发送 `{ptt:'F8',next:'Ctrl+F9'}`（Windows，支持 Ctrl/Alt/Shift 和 F1–F24 或 A–Z）。返回 `{type:'ready'}`，切换音色时发 `{type:'next'}`，按下或松开发 `{type:'ptt',pressed:boolean}`。关闭即解除。前端按住时发送 bypass=false，松开、失焦或断连时恢复原声。下一音色用已有停止再启动生效。
- `{type:'record',project_id,compensation_ms?:0}` 开始录制，允许 -2000 至 2000，正值提前处理轨；返回 `{type:'recording'}`。`{type:'record_stop'}` 结束，返回 `{type:'recorded',raw_artifact_id,processed_artifact_id,duration_ms}`，停止会话自动结束录制，产物通过项目重新读取。
- 同步 `POST /realtime/tune`，`{block_ms,latency_ms,inference_ms,dropped_blocks,buffer_ms,gpu_load?:number|null}` → `{block_ms,buffer_ms,reason}`。GPU 使用率为百分数。界面展示推荐和当前值，允许手动覆盖、应用与恢复。

录制写入同一目录下的 `raw.wav` 和 `processed.wav`，产物类型均为 `recording`。补偿在处理轨前后补零或裁剪，两轨保持等长。网络断开时服务端保存已收到的音频，重连后可从项目产物取回。`INVALID_COMMAND`、`EFFECTS_FAILED`、`RECORD_FAILED` 为可恢复错误。插件附加的 `vst_latency_samples` 是宿主报告的采样延迟，`vst_ms` 为本次进程通信与处理耗时。

## 运行环境与模型

下表的相对路径从模型根目录开始，开发环境默认为 `models/downloads/`。使用 `SONG_VOICE_MODEL_ROOT` 可指定位置。主环境安装 `backend/requirements.txt`。音频与模型推理在本机执行。

| 功能 | 环境与权重 |
| --- | --- |
| 分轨 | `studio/955717e8.safetensors` 为 HTDemucs，`studio/UVR_MDXNET_KARA_2.onnx` 用于主唱与和声。首次使用会校验缓存或下载对应文件。HTDemucs 默认使用后端 Python，可用 `SONG_VOICE_DEMUCS_PYTHON` 选择另一个已装有 Demucs、PyTorch、soundfile 和 safetensors 的解释器。 |
| 修复 | 降噪、去混响、去工频、齿音、爆破音、清晰度与响度使用本地信号处理。超分辨率使用 VoiceFixer 的 `studio/analysis.onnx` 与 `studio/vocoder.onnx`，首次加载共约 415 MB，输出 44.1 kHz。 |
| RVC | 音色管理中安装 RVC 独立环境与 HuBERT、RMVPE。首次训练下载约 216 MB 的 `rvc/base_model/pretrained_v2/f0G40k.pth` 和 `f0D40k.pth`。支持预置校验通过的权重。 |
| 转写与翻译 | 默认使用 `SONG_VOICE_COSYVOICE_PYTHON`，可用 `SONG_VOICE_SCRIPT_PYTHON` 覆盖。该环境安装匹配的 PyTorch、torchaudio 和 `backend/requirements-script.txt`。`SONG_VOICE_SCRIPT_DEVICE` 可设为 `cpu` 或 `cuda`。Whisper 读取 `script/whisper-small/` 中的 config.json 与 model.safetensors 或 small.pt。Qwen 读取 `script/Qwen2.5-1.5B-Instruct/`。也可使用本地 Hugging Face 缓存或通过 `SONG_VOICE_WHISPER_MODEL`、`SONG_VOICE_TRANSLATION_MODEL` 指定位置。 |
| 视频和角色 | FFmpeg、FFprobe、BS-RoFormer 或 MDX 分离权重、CosyVoice3。多人分段额外使用 CosyVoice3 中的 `campplus.onnx`。 |
| Windows 插件 | 后端使用 pedalboard 在独立进程中加载单声道兼容的 VST3 效果器。扫描系统及当前用户的 Common/VST3 目录，可用 `SONG_VOICE_VST3_DIR` 增加本地目录。选择插件后会加载，清空选择即可卸载。 |

转写与翻译模型可以预先下载到本地缓存，在配音环境下运行以下命令。

~~~powershell
hf download openai/whisper-small config.json model.safetensors
hf download Qwen/Qwen2.5-1.5B-Instruct --include "*.json" "*.txt" "*.safetensors"
~~~

模型版本与校验值见[分轨及修复模型清单](../backend/app/model_management/studio.py)和[训练底模清单](../backend/workers/training_data.py)。[VoiceFixer ONNX 模型说明与许可](https://huggingface.co/stellars/voicefixer-onnx)
