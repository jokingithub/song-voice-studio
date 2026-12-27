# 部署设计

## 桌面模式

桌面应用由前端窗口、本地 API、本地 GPU Worker 和本地数据目录组成。

~~~text
桌面壳
├─ 启动 song-voice-api
├─ 启动 song-voice-worker
├─ 等待健康检查通过
└─ 打开 React 前端
~~~

### 桌面版数据

~~~text
应用数据目录/
├─ projects/
├─ models/
├─ cache/
├─ exports/
├─ logs/
└─ settings.json
~~~

安装目录只保存程序文件。模型、项目和导出音频保存到用户数据目录，软件升级时保留这些数据。

### 桌面版服务

- LocalFilesystemStorage 保存音频和模型。
- SQLiteRepository 保存项目、任务和模型元数据。
- LocalQueue 保持任务串行。
- LocalWorker 调用 GPU 推理。
- LocalAuth 负责本地设备状态，不强制登录。

## 云端模式

云端版本由 Web 前端、API、任务队列、GPU Worker、数据库和对象存储组成。

~~~text
浏览器
→ Web 前端
→ API 服务
→ Redis 队列
→ GPU Worker
→ S3 或 MinIO
~~~

### 云端服务

#### Web

提供静态前端资源，不处理音频和模型。

#### API

负责认证、项目、上传会话、任务创建、任务查询、权限和结果下载。

#### GPU Worker

负责下载输入文件、运行 UVR5、运行 RVC 或 Seed-VC、执行混音、上传输出文件和回传进度。

#### PostgreSQL

保存用户、项目、任务、音色、模型和文件元数据。

#### Redis

保存任务队列和短期进度事件。

#### S3 或 MinIO

保存源音频、分离结果、变声结果、混音结果和预览文件。

## 云端文件流程

~~~text
创建上传会话
→ 获取预签名 URL
→ 浏览器上传原唱
→ API 创建分离任务
→ Worker 下载源文件
→ Worker 上传中间文件
→ API 推送进度
→ 浏览器获取结果下载 URL
~~~

## 配置文件

建议使用部署配置选择运行时实现。

~~~yaml
runtime_mode: desktop
storage_backend: local_filesystem
metadata_backend: sqlite
queue_backend: local
model_root: ./models/downloads
runtime_root: ./runtime
~~~

云端配置可以替换为：

~~~yaml
runtime_mode: cloud
storage_backend: s3
metadata_backend: postgres
queue_backend: redis
model_root: /models/cache
~~~

## 第一版云端部署

先支持单台 GPU 服务器上的 Docker Compose。等任务、存储和模型缓存稳定后，再增加 Kubernetes 多 Worker 部署。
