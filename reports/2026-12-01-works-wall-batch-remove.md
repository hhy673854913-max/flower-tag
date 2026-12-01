# 作品墙批量删除验收报告（2026-12-01）

## 范围

花艺图库 v1.5.5 Task 5：作品墙批量删除。仅改 `miniprogram/pages/index/`、`miniprogram/utils/api.js`、`cloudfunctions/accessGate/index.js`，保持现有代码风格与中文注释。未执行部署。

## 修改文件

- `cloudfunctions/accessGate/index.js`：抽取 `removeOwnedRecord(id, openid)` 共用单件删除语义（事务标记 `deleting/isPublic/shareToken` → 回收全部文件 → 删除记录，幂等）；`removeRecord` 改调用它；新增 `batchRemoveRecords` action。
- `miniprogram/utils/api.js`：`mutations` 新增 `batchRemoveRecords`；新增 `batchRemoveRecords(ids)` 封装并导出。
- `miniprogram/pages/index/index.js`：新增多选态（`selecting/selectedCount/allSelected/deleting/deleteProgress`）、`startSelecting/cancelSelecting/updateSelection/toggleSelect/toggleSelectAll/removeSelected`；`goDetail` 区分多选勾选与进详情；`clearContent/onHide/rows` 同步多选状态。
- `miniprogram/pages/index/index.wxml`：头部「管理」入口、卡片选中角标、底部操作栏（全选/反选、删除、取消）。
- `miniprogram/pages/index/index.wxss`：管理按钮、选中卡片、选中角标与底部操作栏样式。

## 实现要点

- 入参校验：`ids` 非空数组、去重、上限 200，元素须为有效字符串。
- 逐件复用 `removeOwnedRecord`，按 20 件一批 `Promise.all` 并发，避免超时；越权/失效项计入 `failed`，不中断整批；已删除/删除中项幂等不重复回收。
- 返回 `{ ok:true, deleted:[ids], failed:[{id,error}] }`。
- 前端删除前 `wx.showModal` 二次确认（件数 + 不可恢复），分批调用并显示进度；部分失败保留失败项选中可重试，成功项 `api.invalidate()` 并刷新列表/总数；全部成功退出多选。
- 删除中作品由作品墙查询、筛选与分享既有 `deleting` 排除逻辑统一过滤。

## 验证

- 静态：`cloudfunctions/accessGate/index.js`、`miniprogram/utils/api.js`、`miniprogram/pages/index/index.js`、`index.wxml`、`index.wxss` 经编辑器诊断均无语法错误。
- 逻辑自查：多选态与详情手势区分、全选/反选、越权计入 failed、幂等、分批、失败重试、缓存失效与刷新、离页/身份变化隔离（epoch 校验）。

## 未测

- 真实云端 `accessGate` 部署与真实微信身份调用。
- 模拟器 / 真机 UI、双账号越权、并发删除、真实文件回收与超时表现。
- 回归脚本（`scripts/regression`）未覆盖本功能，本次未新增用例。

## 回滚注意

- 回滚需同时还原三处代码；`removeRecord` 与 `batchRemoveRecords` 共用 `removeOwnedRecord`，单独回滚其一需保留该函数。
- 未改数据库集合、索引、环境变量、存储规则或 Timer。
