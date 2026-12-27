# 实施计划

## 阶段一建立本地服务

目标是完成一条能在 RTX 5070 本地运行的最小链路。

- 初始化前端和 Python 后端
- 实现系统状态接口
- 实现本地文件存储
- 实现 SQLite 项目和任务表
- 实现本地任务队列
- 实现 GPU 环境检查

验收结果是启动本地 API 后可以创建项目、上传源音频并查看 GPU 状态。

## 阶段二接入 audio-separator

- 完成 audio-separator 分离引擎
- 实现分离预设
- 保存 vocals 和 instrumental artifact
- 推送分离进度
- 支持失败重试
- 支持使用已有伴奏跳过分离

验收结果是用户可以在项目页分别试听人声和伴奏。

## 阶段三接入 Seed-VC

- 完成 SeedVcEngine
- 支持参考音频
- 支持歌声 F0 参数
- 支持扩散步数和音高调整
- 保存变声人声 artifact
- 实现变声进度

验收结果是用户可以使用参考音频完成歌曲人声转换。

## 阶段四接入 RVC

- [x] 完成 RvcEngine 适配层和独立 runner
- [x] 扫描 pth 和 index 文件
- [x] 接入 RMVPE、CREPE、Harvest 和 PM
- [x] 支持 Index Rate 和 Protect
- [x] 接入整首转换、片段试听和产物登记
- [ ] 接入 RVC 音色上传界面和音色库持久化
- [ ] 在独立环境安装 rvc-python 并使用真实 .pth 模型完成 GPU 验收

验收结果是用户可以在同一页面切换 RVC 和 Seed-VC。

## 阶段五实现混音和导出

- 实现采样率统一
- 实现时长对齐
- 实现人声和伴奏音量调整
- 导出 WAV
- 导出 MP3
- 保存预览文件

验收结果是完整歌曲可以播放、下载和重新导出。

## 阶段六打包桌面版

- 选择 Tauri 或 Electron
- 打包前端
- 打包 API sidecar
- 打包 Worker sidecar
- 添加启动健康检查
- 保存用户数据到系统应用目录
- 提供模型下载和缓存清理

验收结果是没有 Python 开发环境的用户可以安装并运行桌面版。

## 阶段七支持云端

- 增加 PostgreSQL Repository
- 增加 S3 或 MinIO Storage
- 增加 Redis Queue
- 构建 API Docker 镜像
- 构建 CUDA Worker 镜像
- 增加 Web 登录和权限
- 增加预签名上传和下载
- 增加任务配额

验收结果是 Web 前端可以提交任务，云端 GPU Worker 可以处理并返回结果。

## 首个可交付版本

第一个版本只需要完成：

~~~text
本地 API
本地 Worker
SQLite
UVR5
Seed-VC
基础 RVC
混音导出
项目历史
~~~

云端接口在第一版就按 OpenAPI 契约实现，但云端部署可以放在本地链路稳定之后。
