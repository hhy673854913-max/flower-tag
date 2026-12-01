# Tasks

- [x] Task 1: 影响地图与技术规范先行
  - [x] SubTask 1.1: 在 `修改影响范围清单.md` 第 2 节补充/调整「主图上传」「标签确认」「撤销与清理」行，覆盖原图延迟上传链路
  - [x] SubTask 1.2: 在 `技术规范.md` 3.2 更新上传链路描述与审核摘要分段要求，保持高风险不变量语义不放宽

- [x] Task 2: 服务端拆分审核与任务结构
  - [x] SubTask 2.1: 扩展 `uploadJobs` 任务结构：`prepareUploadJob` 仍登记四路径，但允许暂存原图缺位；`audit` 支持分段记录缩略图/原图摘要
  - [x] SubTask 2.2: 改造 `imgSecCheck` 支持「仅缩略图审核」阶段，下载实际缩略图字节审核并绑定 `thumbHash`
  - [x] SubTask 2.3: 新增/改造原图审核入口，保存时下载原图实际字节审核并绑定 `originalHash`，保持 20MB/JPG/PNG/2000 万像素与 1MB 审核副本限制

- [x] Task 3: 服务端提交与回收适配
  - [x] SubTask 3.1: 调整 `commit`：提交前确认双图均已上传、审核通过且摘要匹配，再复制 `sealedFiles/` 与写 `records`；支持暂存仅含缩略图的任务
  - [x] SubTask 3.2: 调整回收/GC：覆盖仅缩略图与双图两种暂存形态，放弃/取消/过期时只回收已存在文件，已提交任务 7 天重扫与台账压缩语义不变

- [x] Task 4: AI 识别校验适配
  - [x] SubTask 4.1: `analyzeImage` 复核任务、会话、上传版本与缩略图摘要，识别前不再要求原图已上传，其余校验与无有效颜色失败语义不变

- [x] Task 5: 客户端上传页缩略图先行
  - [x] SubTask 5.1: `pages/upload` 改为选图后仅生成并上传缩略图，依次完成缩略图审核与 AI 识别，移除上传页的原图上传步骤与「正在保存原图」阶段
  - [x] SubTask 5.2: `utils/api.js`/`upload-flow.js` 支持仅缩略图的上传任务流程，保留断网、取消、离页与重试语义

- [x] Task 6: 客户端确认页保存时传原图
  - [x] SubTask 6.1: 保存时上传原图并展示「原图上传中」进度，完成后触发服务端原图审核与提交
  - [x] SubTask 6.2: 处理原图上传/审核失败与中断：不写入作品、可重试，恢复后重试保存语义与现有 unknown 核对一致

- [x] Task 7: 回归与验收
  - [x] SubTask 7.1: 更新 `scripts/regression` 客户端/服务端用例与桩，覆盖仅缩略图上传、保存时传原图、原图审核失败、原图传一半/字节不匹配、重复与并发保存、撤销中保存、仅缩略图回收
  - [x] SubTask 7.2: 运行回归并产出验收报告到 `reports/`，未覆盖范围标注「未测」

- [x] Task 8: 文档同步
  - [x] SubTask 8.1: 按文档分工更新 `代码说明.md`（上传链路、审核、提交、回收）、`功能说明.md` 与 `操作录屏脚本.md`（上传/保存操作流程）
  - [x] SubTask 8.2: 在 `开发日志.md` 添加当日变更记录（目的、范围、报告链接）

# Task Dependencies

- Task 1 先行，Task 2/3/4 依赖 Task 1
- Task 4 依赖 Task 2
- Task 3 依赖 Task 2
- Task 5 依赖 Task 2、Task 4
- Task 6 依赖 Task 3、Task 5
- Task 7 依赖 Task 5、Task 6
- Task 8 依赖 Task 7
