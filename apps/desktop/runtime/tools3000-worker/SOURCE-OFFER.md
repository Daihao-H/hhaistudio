# 源码获取说明

本目录下的 Tools3000 Recorder Worker 以 GNU General Public License v3.0 授权。

- 上游项目：https://github.com/yuan278501381/Tools3000
- 上游版本：v1.6.42（锁定版本，不追踪上游后续提交）
- 本分发版本的完整源码：https://github.com/Daihao-H/tools3000
- 无法访问网络时，可向 1159654881@qq.com 书面索取，费用不超过介质与邮寄成本。

修改内容：新增无窗口录制入口 `--worker=record`（`src/capture/RecordWorker.h` /
`RecordWorker.cpp`），并在 `CaptureWorkerCommon.h`、`CaptureWorkerEntry.cpp` 注册该模式。
未改动上游既有行为。
