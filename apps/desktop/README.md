# Desktop App Shell (`apps/desktop`)

桌面端壳负责加载 `frontend` 构建产物、拉起本地 FastAPI / Worker sidecar，并在窗口标题栏与系统状态栏注入 `desktop` 运行时能力。

## 推荐方案

- **Tauri 2**（轻量、原生 WebView2、低内存占用，适合与本地 Python sidecar 打包）
- 或 **Electron**（生态成熟、自定义无边框窗口方便）

## 联调方式

1. 启动本地后端：
   ```powershell
   cd backend
   python -m app.main
   ```
2. 启动共享前端（桌面模式）：
   ```powershell
   cd frontend
   npm install
   npm run dev:desktop
   ```
3. 尚未安装 Node.js 时，可直接用浏览器打开 `public/studio-preview/index.html` 体验高保真前端并与本地 FastAPI 联调。
