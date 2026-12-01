# 延迟原图上传回归验收报告（2026-12-01）

## 1. 变更范围

本次为已实施的「延迟原图上传」优化补充自动化回归，**只改回归脚本，不改业务代码**。

链路变化（既有实施，本次仅回归覆盖）：

- 旧链路：原图 + 缩略图都上传 → 双图审核 → AI → 保存
- 新链路：只传缩略图 → 缩略图审核（`phase:'thumb'`）→ AI 用缩略图打标 →（确认保存时）传原图 → 原图审核（`phase:'original'`）→ 提交归档
- 服务端 `imgSecCheck` 支持 `event.phase`（`'thumb'`/`'original'`/缺省双图同审），audit 分段为 `{thumbHash, thumbAt, originalHash, originalAt, uploadVersion, version, checkedAt}`
- `commit` 前强制 `thumbHash + originalHash` 齐全，并重新 `downloadFile` 核对双图实际字节 SHA-256，归档仅由服务端写 `sealedFiles/`

## 2. 改动文件

| 文件 | 改动 |
| --- | --- |
| `scripts/regression/stubs.js` | 新增 `MINI_JPEG_BASE64`/`miniJpeg()` 最小合法 JPG；`sizeOfStub` 拦截 `image-size`；`cloudSdkStub` 增加 `downloadFile`/`uploadFile`/`openapi.security.imgSecCheck`；`https` 拦截避免 verifyFiles 真实外网 HEAD；`getUploadMetadata` 回显真实 cloudPath；`db.serverDate` 补齐；`newServerFixture` 初始化 `srv.files`/`srv.imgSecCheckResult`；`purgeAll` 覆盖 imgSecCheck/analyzeImage；新增 `loadImgSecCheck` 并导出 |
| `scripts/regression/server.test.js` | 新增「[3] 延迟原图上传：upload-jobs + imgSecCheck」R1–R11 共 11 条用例 |
| `scripts/regression/client.test.js` | 新增 K6/K7/K8 三条延迟原图静态断言 |

## 3. 回归结果

| 套件 | 命令 | 结果 |
| --- | --- | --- |
| 服务端 | `node scripts/regression/server.test.js` | 通过 20 / 失败 0，exit 0 |
| 客户端 | `node scripts/regression/client.test.js` | 通过 29 / 失败 0，exit 0 |

## 4. 逐条用例结论

### 服务端（[3] 延迟原图上传，R1–R11）

| 用例 | 结论 |
| --- | --- |
| R1 仅缩略图上传与审核 | 通过：只传缩略图时 `audit.thumbHash` 绑定缩略图实际字节 SHA-256，`originalHash` 为空，记录 `thumbAt` |
| R2 缩略图违规（87014） | 通过：返回 `isViolated:true`，不写入 audit |
| R3 AI 识别不再要求原图 | 通过（静态）：`analyzeImage` 复核只查 `job.audit.thumbHash`，不引用 `originalHash` |
| R4 未先审缩略图时 original 审核 | 通过：缺 `thumbHash` 时 `phase:'original'` 失败，提示「请先完成缩略图安全审核」，不写 audit |
| R5 保存时原图审核 | 通过：`phase:'original'` 绑定 `originalHash` 且保留已有 `thumbHash`，`originalAt >= thumbAt` |
| R6 phase 与 fileID 不匹配 | 通过：`phase:'thumb'` 传原图 fileID、`phase:'original'` 传缩略图 fileID 均失败 |
| R7 提交需双摘要齐全 | 通过：缺 `originalHash` 时 commit 拒绝且不写 records；补齐原图审核后归档成功，records 的 fileID 指向 `sealedFiles/`，双图已复制到 sealed 路径 |
| R8 重复/并发保存幂等 | 通过：同一 job 重复 commit 返回同一 `id`，records 只保留一条 |
| R9 字节不匹配拒绝归档 | 通过：审核后篡改原图字节，commit 失败提示「图片内容已变化，请重新审核」，不写 records |
| R10 撤销/清理中保存失败 | 通过：`cleanupPending:true` 时 original 审核与 commit 均失败，不写 records |
| R11 静态断言 | 通过：`upload.js` 不含 `api.uploadWorkImage`，`confirm.js` 含 `uploadWorkImage` 与 `'original'` |

### 客户端（[6] 静态检查新增，K6–K8）

| 用例 | 结论 |
| --- | --- |
| K6 上传页只传缩略图 | 通过：`upload.js` 不含 `api.uploadWorkImage(`，含 `api.uploadThumbImage(` 与 `imgSecCheck(thumbFileID, job, 'thumb')` |
| K7 确认页保存传原图 | 通过：`confirm.js` 含 `api.uploadWorkImage(`、`imgSecCheck(it.fileID, { jobId: it.jobId }, 'original')`、`api.commitUploadRecord(` |
| K8 步骤精简为 3 步 | 通过：`upload.wxml` 步骤显示 `/ 3` 且无 `/ 4`；`STAGES` 不含 `uploading`，保留 compressing/thumbnail/checking/analyzing |

## 5. spec checklist 覆盖对照

`.trae/specs/defer-original-upload/checklist.md` 16 条验收项：

**已被脚本覆盖（9 条）：**

- ✅ 上传页仅上传缩略图，出标签链路不依赖原图已上传（K6、R1、R11）
- ✅ 服务端仅对缩略图审核并绑定缩略图摘要，AI 识别前复核（R1、R3）
- ✅ 确认页保存时才上传原图并绑定原图摘要（K7、R5）
- ✅ 提交前双图摘要齐全且与实际字节一致，归档仅服务端写 `sealedFiles/`（R7、R9）
- ✅ 原图字节不完整/不匹配时提交失败，不归档、不写作品（R9）
- ✅ 原图未审核或审核失败时拒绝提交，不写 `records`（R4、R7 前半）
- ✅ 重复或并发保存幂等，只产生一个作品记录（R8）
- ✅ 撤销或清理进行中保存失败（R10）
- ✅ 回归用例覆盖仅缩略图上传、保存传原图、原图审核失败、重复/并发保存、撤销中保存，报告产出到 `reports/`（本报告）

**仍为「未测」（7 条）：**

- ⚠️ 回收/GC 覆盖仅缩略图与双图两种暂存形态（未测）：`reap`/`cleanOne` 的仅缩略图暂存回收路径未跑通，需补 `db.command.lte` 桩后专项覆盖
- ⚠️ 已提交任务的 7 天重扫、晚落盘收回与台账压缩语义（未测）：`compacted`/`stagingCleaned` 时序依赖时钟推进，脚本未覆盖
- ⚠️ 审核限制未放宽（20MB/JPG/PNG/2000 万像素/1MB 审核副本）（部分未测）：`sizeOfStub`/jimp 走真实字节但只验证了 2x2 小图通过路径，超限拒绝路径未逐条跑
- ⚠️ 上传页移除原图阶段后步骤精简的 UI 呈现、确认页保存进度与防重复点击（未测）：仅静态断言源码，未做真机/模拟器渲染与交互验证
- ⚠️ 原图保存失败/中断文案通俗、保留已填标签、可重试、保存结果未知可核对（未测）：文案与交互属真机 UI 范畴
- ⚠️ 真机原图上传进度、真实微信 `imgSecCheck` API、并发上传真实时序（未测）：桩替代了 `wx.cloud.uploadFile` 与 `openapi.security.imgSecCheck`，真实网络与并发时序需真机回归
- ⚠️ 文档同步（`修改影响范围清单.md`、`技术规范.md`、`代码说明.md`、`功能说明.md`、`操作录屏脚本.md`）（未测）：本次只补回归，文档同步状态以开发日志为准

## 6. 未测范围声明

以下范围脚本未覆盖，统一标记「未测」：

- 真机/模拟器 UI 渲染与交互（步骤条、保存进度、防重复点击、失败文案）
- 真实微信 `imgSecCheck` API 与真实网络时序（桩固定返回 `errCode:0` 或覆盖为 87014）
- 真机原图上传进度回调与弱网中断
- 并发上传/保存的真实时序（脚本串行 await，未模拟真正并发交叉）
- GC/回收的仅缩略图暂存形态、7 天重扫与台账压缩（`reap` 依赖 `db.command.lte` 桩与时钟推进）
- 图片审核超限路径（>20MB、非 JPG/PNG、>2000 万像素、审核副本 >1MB）
