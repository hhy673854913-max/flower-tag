# 云存储 CDN 图片优化 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 复用现有私有云存储 CDN，降低缩略图传输体积并减少重复图片换链。

**Architecture:** 云函数通过单一模块以 3600 秒有效期签发 URL 并返回逐文件过期时间；客户端以 30 分钟为 TTL 上限且服从真实签名到期时间。上传审核链路不变，只缩小展示／分析缩略图并补齐作品集懒加载。

**Tech Stack:** 原生微信小程序 JavaScript／WXML、CloudBase Node.js 云函数、Node `assert` 回归脚本、CloudBase MCP。

## Global Constraints

- 不开放公共读，不修改 `cloud-storage.rules.json`，不把密钥写入前端、仓库或文档。
- 保留签发后归属、账号、删除及分享状态复核；不修改上传、审核、归档和回收语义。
- 产品基线 v1.6.0 与 `accessGate` 包版本 1.1.0 分开管理，不声称已正式发布。

---

### Task 1: 统一 CDN 签名 URL 与过期时间

**Files:**
- Create: `cloudfunctions/accessGate/image-urls.js`
- Modify: `cloudfunctions/accessGate/index.js`
- Modify: `cloudfunctions/accessGate/record-page.js`
- Modify: `cloudfunctions/accessGate/portfolio.js`
- Modify: `cloudfunctions/accessGate/package.json`
- Test: `scripts/regression/server.test.js`
- Test: `scripts/regression/stubs.js`

**Interfaces:**
- Produces: `createImageUrls(cloud).sign(fileIDs) -> Promise<{ fileList, urls, expiresAt }>`；`fileList` 保留平台原始状态，`urls` 仅含状态 0 的 URL，`expiresAt` 为逐文件毫秒时间戳。

- [ ] **Step 1: 写失败测试**：断言 `getOwnFileUrls` 与 `getRecordPage` 返回 `expiresAt[fileID]`，且桩的 `getTempFileURL` 收到 `{ fileList, maxAge: 3600 }`。
- [ ] **Step 2: 运行 `node scripts/regression/server.test.js`**：预期新增断言失败，因为当前未传 `maxAge` 且未返回 `expiresAt`。
- [ ] **Step 3: 实现签发模块并接线**：`sign` 调用 `cloud.getTempFileURL({ fileList: ids, maxAge: 3600 })`；从 `q-sign-time` 结束段或 `Expires` 解析到期时间，无法解析时使用 `Date.now()+3600000`。三个调用方保留原有 `fileList` 状态检查。
- [ ] **Step 4: 运行服务端回归**：预期全部通过。

### Task 2: 客户端缓存、缩略图和懒加载

**Files:**
- Modify: `miniprogram/utils/session-cache.js`
- Modify: `miniprogram/utils/image.js`
- Modify: `miniprogram/pages/portfolio-share/portfolio-share.wxml`
- Modify: `miniprogram/utils/app-info.js`
- Test: `scripts/regression/client.test.js`

**Interfaces:**
- Consumes: Task 1 的 `expiresAt`；沿用 `api.cacheUrls` 和 `knownExpiry`。
- Produces: `URL_TTL=1800000`、`MAX_SIDE=960`、作品集网络图片 `lazy-load`、产品基线 `1.6.0`。

- [ ] **Step 1: 写失败测试**：断言 URL TTL 为 30 分钟、4000×3000 图片生成 960×720 缩略图、作品集 WXML 含 `lazy-load`、本地版本为 v1.6.0。
- [ ] **Step 2: 运行 `node scripts/regression/client.test.js`**：预期新增断言失败。
- [ ] **Step 3: 修改实现**：仅调整上述常量与属性，在 `HISTORY` 顶部加入 v1.6.0 更新说明，并让 `versionLabel` 使用 `PRODUCT_BASELINE` 而不是硬编码旧版本。
- [ ] **Step 4: 运行客户端回归**：预期全部通过。

### Task 3: 文档、部署与验证

**Files:**
- Modify: `README.md`
- Modify: `代码说明.md`
- Modify: `技术规范.md`
- Modify: `环境变量.md`
- Modify: `修改影响范围清单.md`
- Modify: `开发日志.md`
- Create: `reports/云存储CDN图片优化验收报告-20261127.md`

- [ ] **Step 1: 更新文档**：参数事实集中在代码说明，缓存与权限约束集中在技术规范，非变量配置集中在环境变量；README 只保留部署与测试入口，开发日志链接验收报告。
- [ ] **Step 2: 全量本地验证**：运行 `node scripts/regression/server.test.js`、`node scripts/regression/client.test.js`、`node scripts/notice-simulation.js`，并对改动 JS 执行 `node --check`。
- [ ] **Step 3: 腾讯云部署**：使用插件 `manageFunctions(action=updateFunctionCode, functionName=accessGate, functionRootPath=<cloudfunctions 绝对路径>)` 部署；不更新环境变量、不删除触发器。
- [ ] **Step 4: 云端核对**：查询 `accessGate` 详情与 `reapUploadJobs` 触发器，确认函数 Active/Available、60 秒超时、原环境变量和 Timer 保留；报告真实结果与未测范围。
