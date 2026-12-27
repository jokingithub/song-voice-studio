# 前端视觉设计与桌面/云端适配规范

## 1. 视觉风格：精密暗哑石墨录音棚（Anodized Graphite Studio）

面向长时间音频制作与 AI 歌声转换，整体采用克制的瑞士工业与 Apple Logic Pro / Linear 暗哑金属质感（无霓虹发光、无营销横幅、无账号体系）：

- **色彩层级（`frontend/src/styles/tokens.css` & `public/studio-preview/studio.css`）**
  - 画布与面板：`#0C0D10` / `#111317` / `#16191F` + `1px` 细实线描边
  - 主强调色（哑光琥珀）：`#E59A3C` — 激活步骤、播放头、变声人声轨
  - 次强调色（冷青蓝）：`#5FA8D3` — 人声干声轨、Seed-VC 参考参数
  - 辅助强调色（冷靛紫）：`#8F84D8` — 纯净伴奏轨与淡入淡出曲线
- **动态多轨 DAW 与交互体系**
  - **解耦式时间轴与底部播控栏**：顶部保持干净的 44px 工程栏，音乐播放控制、防抖进度条、循环开关（`L`）、主监听音量与立体声电平表统一下沉到底部 58px 播控栏；时间轴支持 `1× / 2× / 4×` 缩放、鼠标悬浮时间码指示与步骤 03 片段选区边缘拖拽。
  - **动态音轨生长**：随阶段逐轨出现（导入原声 → 原唱母带；人声分离 → 干声+伴奏；变声完成 → 变声人声；混音完成 → 混音成品），切换 `S/M`、步骤或参数均原位增量更新，零闪烁。
  - **实时 GPU 遥测**：通过 `/api/v1/system`（`nvidia-smi`）每 2.5 秒刷新显存占用、GPU 核心利用率与温度。
  - **历史音色库与实时变声**：自动聚合历史项目的 `reference` 产物支持试听与一键复用，并接入 `GET /api/v1/realtime/capabilities` 与 `WS /api/v1/realtime/seedvc` 低延迟流式变声协议。
  - 所有数字（dB、kHz、ms、VRAM、半音）统一使用 `JetBrains Mono` 等宽数字对齐（`tabular-nums`）。

## 2. 生成页面视觉素材清单

所有视觉素材同时存放在 `frontend/public/assets/` 与 `public/studio-preview/assets/`：

| 文件名 | 用途 | 视觉风格 |
|---|---|---|
| `brand-logo.jpg` | 应用图标 / 顶栏 Logo | 暗钛圆角菱形声波棱镜 + 琥珀/青蓝双色轮廓光 |
| `hero-studio-wave.jpg` | 歌曲工作台主视觉横幅 | 左侧深黑留白护眼 + 右侧丝绸声波与钛金属共振环 |
| `dropzone-vinyl-orb.jpg` | 原唱音频拖拽上传区视觉 | 精密铣削黑铝声学圆盘 + 同心声波光环 |
| `realtime-mic-console.jpg` | 实时变声控制台头图 | 滚花黑铝硬件增益旋钮 + 分段 LED 遥测环 |
| `voice-cover-amber.jpg` | 音色卡封面（丝绒女声 / 爵士男嗓） | 琥珀熔金声波丝绸雕塑 |
| `voice-cover-cyan.jpg` | 音色卡封面（清澈男声） | 冰青流体声波与黑曜石磨砂球体 |
| `voice-cover-violet.jpg` | 音色卡封面（赛博电音） | 碳纤维与半透明谐波紫声学环面（AI 3D 渲染） |

## 3. 桌面端与云端一套代码双端适配

Web 与桌面壳（Tauri / Electron）共用同一套 `frontend/` 源码，通过 `/api/v1/system` 的 `runtime_mode` 与 `capabilities` 动态切换 UI：

| 维度 | 桌面端 (`desktop`) | 云端 (`cloud`) |
|---|---|---|
| 顶部导航壳 | 仿原生无边框窗口控制 + 本地服务连接状态 | 个人自建云端节点状态 + 网络延迟 |
| 侧边栏底部遥测 | 本地显卡型号（如 RTX 5070）、显存、温度、磁盘剩余空间 | 个人云端显卡显存、任务队列与网络延迟 |
| 音频上传通道 | 直接上传至本机 `127.0.0.1:8000` | 云端直传 / 对象存储上传 |
| 实时变声页 | 完整开启低延迟本地麦克风推理与虚拟声卡路由 | 显示云端延迟提示，引导至桌面端使用 |
| 系统设置页 | 项目目录、导出目录、模型目录、缓存清理 | 个人云端服务地址、可选访问密钥与连通性测试（无账号体系） |

## 4. 启动与体验方式

### 方式 A：零构建立即体验（无需 Node.js）

直接用浏览器打开：
- `public/studio-preview/index.html`

或使用 Python 启动本地静态服务：
```powershell
python -m http.server 4173 --directory public/studio-preview
```
打开 `http://127.0.0.1:4173` 即可完整交互，并可点击顶部「桌面端 / 云端」一键对比双端界面；如果拖入任意 `.wav`/`.mp3`/`.flac` 文件，会自动解码真实波形并播放。

### 方式 B：完整 React + TypeScript 工程（安装 Node.js 18+ 后）

```powershell
cd frontend
npm install
npm run dev:desktop   # 桌面模式联调（默认代理 /api 到 127.0.0.1:8000）
npm run dev:cloud     # 云端模式预览
```
