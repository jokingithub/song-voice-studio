# 前端视觉设计与桌面/云端适配规范

## 1. 视觉风格：精密暗哑石墨录音棚（Anodized Graphite Studio）

面向长时间音频制作与 AI 歌声转换，整体采用克制的瑞士工业与 Apple Logic Pro / Linear 暗哑金属质感（无霓虹发光、无营销横幅、无账号体系）：

- **色彩层级（`frontend/src/styles/tokens.css` & `frontend/src/styles/global.css`）**
  - 画布与面板：`#0A0A0C` / `#0F0F12` / `#141418` + `1px` 细实线描边
  - 主强调色（哑光琥珀）：`#D99B43` — 激活步骤、播放头、变声人声轨
  - 次强调色（冷青蓝）：`#61AED6` — 人声干声轨、Seed-VC 参考参数
  - 辅助强调色（冷靛紫）：`#9589C4` — 纯净伴奏轨与淡入淡出曲线
- **动态多轨 DAW 与交互体系**
  - **歌曲项目列表 + 内置项目播放栏**：默认进入 `/projects` 展示歌曲工程卡片；点进具体项目后才展示多轨时间轴与底部 58px 播控栏（不跨越左侧栏，不泄漏到其他模块）。
  - **动态音轨生长**：随阶段逐轨出现（导入原声 → 原唱母带；人声分离 → 干声+伴奏；变声完成 → 变声人声；混音完成 → 混音成品），支持 `S/M` 独奏静音与第 05 步实时 Web Audio 人声融合优化。
  - **实时 GPU 遥测**：通过 `/api/v1/system`（`nvidia-smi`）定时刷新显存占用、GPU 核心利用率与温度。
  - **全站音色库、模型一键下载与本地配音**：支持参考音色增删改查、ModelScope / Hugging Face 模型一键下载、CosyVoice3 本地文本配音（超 30 秒自动弹出裁剪器）以及 WebSocket 实时麦克风变声与噪声门。
  - 所有数字（dB、kHz、ms、VRAM、半音）统一使用 `JetBrains Mono` 等宽数字对齐（`tabular-nums`）。

## 2. 页面视觉素材清单

所有视觉素材统一存放在 `frontend/public/assets/`：

| 文件名 | 用途 | 视觉风格 |
|---|---|---|
| `brand-logo.jpg` | 应用图标 / 顶栏 Logo / 桌面 `.ico` 源图 | 暗钛圆角菱形声波棱镜 + 琥珀/青蓝双色轮廓光 |
| `dropzone-vinyl-orb.jpg` | 原唱音频上传区背景视觉 | 精密铣削黑铝声学圆盘 + 同心声波光环 |
| `voice-cover-amber.jpg` | 音色库封面（琥珀质感） | 琥珀熔金声波丝绸雕塑 |
| `voice-cover-cyan.jpg` | 音色库封面（冰青质感） | 冰青流体声波与黑曜石磨砂球体 |
| `voice-cover-violet.jpg` | 音色库封面（谐波紫质感） | 碳纤维与半透明谐波紫声学环面 |

## 3. 桌面端与云端一套代码双端适配

桌面端（`apps/desktop` Tauri 2 外壳）与云端共用唯一前端工程 `frontend/`，构建产出位于 `frontend/dist/`，通过 `/api/v1/system` 的 `runtime_mode` 与 `diagnostics` 自动适配：

| 维度 | 桌面端 (`desktop`) | 云端 (`cloud`) |
|---|---|---|
| 顶部导航栏 | `声音研究中心 / 当前模块` + 本地服务连接状态 | 个人自建云端节点状态 + 网络延迟 |
| 侧边栏底部遥测 | 本地显卡型号、显存、核心负载、温度、可用磁盘空间 | 个人云端显卡显存与任务状态 |
| 实时变声页 | 完整开启低延迟本地麦克风推理、噪声门与虚拟声卡路由 | 提示云端延迟，引导使用桌面端 |
| 系统设置页 | 运行环境自检、模型/工程/日志目录配置与试听缓存清理 | 个人云端服务地址、可选访问密钥与连通性测试（无账号体系） |

## 4. 本地开发与构建

```powershell
cd frontend
pnpm install
pnpm run dev:desktop   # 桌面模式开发（默认代理 /api 到 127.0.0.1:8000）
pnpm run build         # TypeScript 检查 + Vite 生产构建到 frontend/dist/
```
