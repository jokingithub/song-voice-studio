# Cloud Web App Entry (`apps/web`)

云端 Web 入口复用 `frontend` 的所有页面、音频组件与状态管理，通过 `/api/v1/system` 返回的 `runtime_mode: "cloud"` 与 `capabilities` 自动启用：

- 个人云端 GPU 节点连接与延迟监测（无账号体系，可选个人访问密钥）
- 对象存储 / 预签名直传与进度反馈
- 远程任务队列与显存状态遥测
- 云端结果音频下载链接

## 本地预览云端模式

```powershell
cd frontend
npm install
npm run dev:cloud
```

或在界面顶部直接点击「桌面端 / 云端」模式切换开关，即可实时预览两端的界面差异。
