# 声音研究中心 · Tauri 2 桌面端外壳与 Windows 独立安装包

本目录为 **声音研究中心** 的 Tauri 2 桌面应用壳（原生 WebView2），采用「**轻量壳 + 本地 FastAPI Sidecar**」架构：

- 启动时先显示暗色启动页，自动拉起内嵌 Python 后端（`backend/desktop_server.py`）并分配空闲本地端口；
- 后端在同一 `http://127.0.0.1:<port>` 安全源上托管 `frontend/dist` 构建产物（天然满足麦克风实时变声权限要求）；
- 关闭窗口时自动回收全部 Python / GPU 推理子进程（带父进程 PID 看门狗双保险，防止显存残留）；
- 支持单实例锁、原生目录选择、在资源管理器中打开模型/工程/日志目录；
- 所有运行数据与模型权重默认写入 `%LOCALAPPDATA%\SongVoiceStudio`（用户可在「系统设置」改为任意大空间磁盘），**安装包不包含 10GB+ 大模型权重**，首次打开通过「模型管理」一键下载。

## 构建 Windows 独立安装包（NSIS）

### 1. 本机构建前置依赖
- **Rust 工具链**（`rustup`，含 `cargo` / `rustc`）与 **Visual Studio C++ Build Tools**
- **Node.js LTS**（或 `pnpm`）
- **Python 3.11 + Pillow**（用于生成 `.ico` 图标）

### 2. 一键打包命令
```powershell
# 完整独立安装包（附带便携 CUDA Python 运行时）
.\packaging\build_windows_installer.ps1 `
  -PythonCoreDir "D:\portable-envs\py-core-cuda" `
  -PythonTtsDir  "D:\portable-envs\py-tts-cosyvoice"

# 仅联调桌面壳（跳过复制几 GB 便携 Python，复用本机 Python）
.\packaging\build_windows_installer.ps1 -SkipPythonRuntimes
```

生成结果位于 `apps/desktop/src-tauri/target/release/bundle/nsis/`。

### 3. 本地开发联调（不打包）
```powershell
# 方式 A：直接验证一体化桌面后端（先在 frontend/ 构建 dist，浏览器打开打印的 READY_URL 即可）
python backend/desktop_server.py --port 0 --static-dir frontend/dist

# 方式 B：装好 Rust/Node 后启动 Tauri 2 窗口联调
cd apps/desktop
pnpm install
pnpm run dev
```
