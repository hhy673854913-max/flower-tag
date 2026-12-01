# Tasks

- [x] Task 1: 扩展枚举与说明字段基础：同步三处枚举、标签校验与数据结构。
  - [x] SubTask 1.1: `miniprogram/utils/tagdict.js` 种类新增「香烟、有钱花人民币、奶茶、水果」，用途新增「订婚」；调整 `DIMENSIONS` 顺序使花材相关维度在前（确认页/筛选页展示顺序以 WXML 为准，这里保证枚举一致）。
  - [x] SubTask 1.2: `cloudfunctions/accessGate/tag-validation.js` 同步枚举，新增 `description` 校验（≤300 Unicode 码点、文本审核、可空）。
  - [x] SubTask 1.3: `cloudfunctions/analyzeImage/index.js` 枚举同步，提示词新增输出 `description`（约 150 字、面向客户），`normalize` 透传并截断保护；说明生成优先走 `cloud.ai().createModel('dashscope')`（`DASHSCOPE_MODEL=qwen-plus`），失败回退现有 `/chat/completions` 直连。
  - [x] SubTask 1.4: `accessGate/index.js` 的 `TAG_KEYS` 与公开读取白名单加入 `description`，公开读取明确排除 `embedding`。

- [x] Task 2: 确认页附加图与说明项：确认页结构调整为附加图 → 花材 → 五维 → 说明。
  - [x] SubTask 2.1: `pages/confirm/confirm.wxml/wxss/js` 顶部新增附加图区（选择、预览、删除、≤8 张计数），花材块移到五维之前，末尾新增「说明」多行输入与字数提示。
  - [x] SubTask 2.2: 复用 `utils/upload-flow.js` 附加图任务：确认页选择附加图后完成缩略图上传与审核，保存本张时与主图一同上传原图并归档到 `extraFiles`；跳过/放弃可回收。
  - [x] SubTask 2.3: `saveOne` 把 `description` 纳入首次快照与提交，AI 未返回时允许为空；保存失败保留说明草稿。

- [x] Task 3: 详情页与分享展示说明：详情页可查看/编辑说明，分享白名单展示。
  - [x] SubTask 3.1: `pages/detail/detail.wxml/js/wxss` 在花材后、操作区前展示「说明」，编辑模式可修改并复用 `updateRecordTags` 保存；本人编辑、访客只读。
  - [x] SubTask 3.2: `readShared`/`readPortfolioShare`/`readPortfolioRecord` 白名单返回 `description`，不返回 `embedding`。

- [x] Task 4: 向量模糊搜索：新增 `searchRecords` 与筛选页搜索栏，含降级。
  - [x] SubTask 4.1: 新增 embedding 能力（云函数 `embedText` 或在 `accessGate` 内复用模型供应商 embedding 接口）；embedding 无云开发内置接口，固定走 `EMBED_BASE_URL`（DashScope 兼容端点）+ `EMBED_API_KEY` + `EMBED_MODEL=qwen3.7-text-embedding`，维度固定 `EMBED_DIMENSIONS=1024`；这些变量按「云环境＋云函数」在云开发控制台配置、经 `process.env` 读取（与现有 15 个变量同一惯例，不引入本地 `.env`），密钥只存云函数环境变量，写入 `环境变量.md`（仅占位）。
  - [x] SubTask 4.2: `records` 写入/更新 `description` 时由服务端生成 `embedding`；无向量字段的旧作品兼容。
  - [x] SubTask 4.3: `accessGate.searchRecords({ query, limit })` 仅检索本人作品，向量余弦相似度排序；失败或未配置时降级关键字匹配并标记 `mode`。
  - [x] SubTask 4.4: `pages/filter` 顶部新增搜索栏：独立于筛选条件区（不随筛选折叠隐藏、多选锁定时不影响已有关键字），支持输入、清除与搜索态；搜索结果作为候选 ID 集与标签筛选取交集后写入 `_matched`，在筛选摘要中体现当前关键字；「选中分享」对搜索结果与标签筛选结果的多选、全选/反选、二次确认、锁定与作品集创建流程保持原有逻辑不变；展示「已切换为关键字搜索」提示；结果仍按 60 件分批展示。

- [x] Task 5: 作品墙批量删除：多选、确认、分批删除与失败重试。
  - [x] SubTask 5.1: `pages/index/index.js/wxml/wxss` 新增多选模式（进入/退出、全选/反选、已选计数、底部操作栏），与单件进入详情手势区分。
  - [x] SubTask 5.2: `accessGate.batchRemoveRecords({ ids })` 逐件复用单件删除（归属校验、`deleting` 标记、文件回收、记录删除），分批并返回 `deleted/failed`。
  - [x] SubTask 5.3: 前端二次确认、进度与失败重试；删除成功后使会话缓存失效并刷新列表/总数。

- [x] Task 6: 回归、文档与验收：补影响清单、回归用例与维护文档。
  - [x] SubTask 6.1: 修改前补 `修改影响范围清单.md`（标签确认、附加图、筛选、作品墙、存储与 URL 行），修改后同步 PRD、功能说明、代码说明、技术规范、环境变量、README、`utils/app-info.js` 开发更新列表。
  - [x] SubTask 6.2: `scripts/regression` 新增用例：枚举一致性、description 校验、确认页附加图归档、searchRecords 降级、batchRemoveRecords 幂等与越权。
  - [x] SubTask 6.3: `开发日志.md` 添加当日变更记录，验收报告写入 `reports/` 并标注未测范围（真实云端、模拟器、真机、向量性能）。

# Task Dependencies

- Task 1 是 Task 2、Task 3、Task 4 的前置（枚举与字段先一致）。
- Task 2 与 Task 3 可并行；Task 4 依赖 Task 1 的 description 与 embedding 写入点；Task 5 相对独立，可与 Task 2/3/4 并行。
- Task 6 依赖 Task 1–5 完成。
