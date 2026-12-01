# 验收报告：检索语料维度化、筛选默认折叠与说明重新生成（2026-12-02）

## 1. 需求与结论

| # | 需求 | 实现 | 结论 |
| --- | --- | --- | --- |
| 1 | 维度也可以作为向量的一种，丰富搜索可以找到的结果 | `recordText` 改为自然语言短句拼接（「主花是玫瑰」「风格为韩式」「用途为生日」等），同一份语料同时增强向量语义与关键字降级命中面 | 通过（本地） |
| 2 | 筛选页面标签默认隐藏，【收起】【展开】文案更具体并补图标 | `filtersCollapsed` 默认 true（含 `resetAccount`）；按钮带 ▸/▾ 图标，文案「展开标签筛选／收起标签筛选／条件已锁定」 | 通过（本地） |
| 3 | 作品详情与确认页说明编辑态提供「重新生成」，prompt 提供几种不同风格循环使用 | `analyzeImage` 新增 `regenerateDescription` 前置分支与四种风格（温馨自然/优雅文艺/活泼轻快/专业花艺）；确认页与详情页编辑态「↻ 重新生成」按钮按 `(prev+1)%4` 循环 | 通过（本地） |

## 2. 修改文件

- `cloudfunctions/accessGate/record-search.js`：`recordText` 自然语言化（维度词进入语料）。
- `cloudfunctions/analyzeImage/index.js`：`DESCRIPTION_STYLES`、`regenerateDescription(event, openid)`、exports.main 前置分支（免 fileID，管理员或已激活账号）；直连缺 key 时返回与视觉主流程一致的「未配置 DASHSCOPE_API_KEY 环境变量」提示。
- `miniprogram/utils/api.js`：`regenerateDescription(tags, styleIndex)` 封装并导出。
- `miniprogram/pages/filter/filter.js/.wxml/.wxss`：默认折叠、图标与文案。
- `miniprogram/pages/confirm/confirm.js/.wxml/.wxss`、`miniprogram/pages/detail/detail.js/.wxml/.wxss`：编辑态「↻ 重新生成」按钮、`descBusy` 防重复、`_descStyleIndex` 循环。
- `scripts/regression/server.test.js`：[9] N1 语料维度词命中、N2 说明重新生成（缺 key 提示 + 有 key 桩生成）、N3 折叠默认值。
- `scripts/regression/client.test.js`：[13] N3 `api.regenerateDescription` 透传与失败兜底。
- 文档：`修改影响范围清单.md`、`功能说明.md`、`代码说明.md`、`开发日志.md`、`miniprogram/utils/app-info.js`。

## 3. 已执行验证

- `node --check`：record-search.js、analyzeImage/index.js、api.js、filter.js、confirm.js、detail.js 全部通过。
- 服务端回归：`node scripts/regression/server.test.js` → 41/41 通过，exit 0（新增 N1-N3，既有 38 用例零回归）。
- 客户端回归：`node scripts/regression/client.test.js` → 32/32 通过，exit 0（新增 N3，既有 31 用例零回归）。
- 关键用例：
  - N1：语料含「主花是/风格为/用途为/色系为」；关键字搜「韩式」命中 style='韩式' 作品（mode='keyword'）。
  - N2：无 key 时返回「未配置 DASHSCOPE_API_KEY 环境变量」；有 key 时（桩 `/chat/completions`）返回 ok、styleName='优雅文艺'、description 含「红玫瑰」且 ≤300 码点。
  - N3：`filtersCollapsed` 初始为 true。
  - 客户端 N3：调用 analyzeImage 携带 `regenerateDescription:true`、tags、styleIndex；云函数抛错返回 ok=false 带 error。

## 4. 安全与不变量核对

- 重新生成前置分支：要求管理员或已激活且非清理中账号；`event.tags` 用既有枚举（normColor/COLOR_SCHEMES/CATEGORIES/STYLES/OCCASIONS）归一，花材名截 30 码点、≤30 项，防注入。
- 说明 ≤300 码点，与确认页/详情页输入上限一致；保存路径的文本审核不变（重新生成只写输入框，保存时仍走既有审核）。
- 筛选折叠不改变权限：`canEditFilters` 仍要求展开，选中分享锁定逻辑不变。
- 公开读取白名单不变：不含 `embedding`，含 `description`。
- 技术规范 3.6/3.8：密钥仍只存云函数环境变量；本次无新增变量。

## 5. 未测范围

- 真实云端：analyzeImage / accessGate 需重新部署后验证；真实 cloud.ai 与 DashScope 直连的生成质量、耗时与失败率未测。
- 模拟器/真机 UI：折叠按钮图标与文案、「↻ 重新生成」按钮布局、生成中态与 toast 未在模拟器/真机核验。
- 向量检索：真实 embedding 服务下维度语料对召回的改善幅度未测（本地桩验证语料内容与关键字命中）。
- 双账号真实越权调用 `regenerateDescription` 未测（本地已覆盖未激活拦截逻辑分支的代码路径，未跑真实双账号）。

## 6. 部署提醒

- 需重新部署云函数：`analyzeImage`（新增 regenerate 分支）、`accessGate`（record-search.js 语料变更，且归档/更新时 refreshEmbedding 会用新语料重建向量）。
- 无新增环境变量；`DASHSCOPE_API_KEY/DASHSCOPE_MODEL` 沿用 analyzeImage 既有配置。
- 旧作品 `embedding` 为旧语料生成：部署后可在后续更新/保存时逐步刷新，或接受旧向量与新查询的轻微语义偏差；关键字降级不受 embedding 新旧影响。
