# Checklist

- [x] 三处枚举（`tagdict.js`、`tag-validation.js`、`analyzeImage` 提示词）均包含种类「香烟、有钱花人民币、奶茶、水果」与用途「订婚」，且新增旧数据兼容。
- [x] 确认页维度顺序为：附加图区、花材、颜色、色系、种类、风格、用途、说明；详情编辑保持花材在前。
- [x] 确认页可为当前作品添加附加图（合计 ≤8 张），保存本张时附加图原图经审核归档到 `extraFiles`；跳过/放弃可回收，无孤儿文件。
- [x] `analyzeImage` 返回 `description`（约 150 字、可空），确认页可编辑、≤300 码点，保存经服务端文本审核写入 `records.description`。
- [x] 说明生成优先走 `cloud.ai().createModel('dashscope')`（`DASHSCOPE_MODEL`），失败回退现有 `/chat/completions` 直连，任一可用路径均可产出说明。
- [x] embedding 走 `EMBED_BASE_URL`/`EMBED_API_KEY`/`EMBED_MODEL`，写入与查询使用同一模型且维度均为 `EMBED_DIMENSIONS`（1024），密钥不出现在前端、仓库、日志或文档。
- [x] 详情页本人可查看/编辑说明，访客只读；`readShared`/`readPortfolioShare`/`readPortfolioRecord` 返回 `description` 且不返回 `embedding`。
- [x] 保存或更新说明时服务端写入 `records.embedding`；旧作品无 `embedding` 不报错。
- [x] 筛选页搜索栏可触发 `searchRecords`：向量召回按相似度排序并与标签筛选取交集；embedding 未配置或失败时降级关键字搜索并提示，结果不清空。
- [x] 搜索结果、标签筛选结果及两者叠加都走同一 `_matched`：「选中分享」的多选、全选/反选、二次确认、锁定与作品集创建流程与原有逻辑完全一致，分享范围与上限校验不变；清除关键字恢复纯标签筛选且不影响已选标签。
- [x] 搜索栏独立于筛选条件区（不随折叠隐藏、多选锁定不影响关键字），筛选摘要体现当前关键字；`searchRecords` 仅返回本人作品 ID，不返回向量本体或他人数据。
- [x] 作品墙支持多选、全选/反选与批量删除；二次确认明确件数与不可恢复，分批执行并反馈进度。
- [x] `batchRemoveRecords` 仅删除本人作品，逐件复用单件删除语义（归属、`deleting`、文件回收），部分失败可重试且不重复删除已成功项。
- [x] 批量删除后列表、筛选、统计与分享同步排除已删作品，缓存失效正确。
- [x] 上传、审核、归档、撤销、回收等高风险不变量未被破坏；`description`/`embedding` 不进入公开响应之外的链路。
- [x] `修改影响范围清单.md` 已补充本次涉及模块；PRD、功能说明、代码说明、技术规范、环境变量、README、`utils/app-info.js` 已按分工同步；`开发日志.md` 已记录并链接报告。
- [x] `scripts/regression` 新增用例通过；验收报告已写入 `reports/`，未测范围（真实云端、模拟器、真机、向量性能）明确标注。
