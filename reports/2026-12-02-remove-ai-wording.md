# 移除 AI 相关对外文案验收报告（个人主体合规）

- 日期：2026-12-02
- 范围：个人主体小程序不可暴露 AI 能力，全面移除项目中对用户可见及现行文档里的 AI 表述；功能与调用链路不变，仅改文案与描述。
- 统一替换词表：AI 打标→自动打标、AI 分析→自动识别、AI 生成→自动生成、AI 接口／返回→识别接口／识别返回、AI 不太确定→不太确定、模型提供方→识别提供方、Qwen／Kimi 提供方描述→「识别能力随后台配置／双提供方适配」。

## 1. 清理范围

### 1.1 小程序端用户可见文案（审核可见，最高优先级）

| 文件 | 变更 |
| --- | --- |
| `miniprogram/app.js` | 分享标题「花艺作品 AI 打标与检索」→「花艺作品打标与检索」 |
| `miniprogram/pages/about/about.wxml` | 产品简介「通过 AI 辅助打标」→「自动整理标签」；删「模型随后台配置使用 Qwen 或 Kimi」；隐私入口副标题「AI 分析」→「图片整理」 |
| `miniprogram/pages/about/about.js` | 隐私弹窗「使用 Qwen 或 Kimi 进行 AI 图片分析」→「在云端自动整理为作品标签」 |
| `miniprogram/pages/confirm/confirm.wxml` | 「⚠ AI 不太确定」→「⚠ 不太确定」 |
| `miniprogram/pages/upload/upload.js` | 阶段文案「AI 正在整理标签」→「正在整理标签」；「AI 分析失败」→「标签整理失败」 |
| `miniprogram/utils/app-info.js` | 更新记录「AI 生成、可编辑的作品说明」→「自动生成、可编辑的作品说明」 |

### 1.2 代码内部错误提示与注释

| 文件 | 变更 |
| --- | --- |
| `cloudfunctions/analyzeImage/index.js` | 透传前端 toast 的错误提示去 AI 化：「识别接口返回非 JSON／识别接口超时／识别返回为空／识别接口报错／生成结果为空，请重试」；头部与分支注释去 AI 化 |
| `cloudfunctions/analyzeImage/package.json` | description 去模型名罗列 |
| `miniprogram/utils/image.js`、`pages/detail/detail.js`、`pages/confirm/confirm.js`、`pages/upload/upload.js`、`utils/tagdict.js` | 注释去 AI 化 |

### 1.3 现行文档

需求文档、功能说明、代码说明、技术规范、README、环境变量（仅描述文字）、操作录屏脚本、产品案例、修改影响范围清单（主图上传／标签确认行与文档分工行）、`.trae/specs/optimize-cdn-images/spec.md`。

## 2. 保留不动项（有意保留，非漏改）

| 项 | 原因 |
| --- | --- |
| 环境变量名 `AI_PROVIDER/DASHSCOPE_API_KEY/QWEN_MODEL/QWEN_ENABLE_THINKING/KIMI_API_KEY/KIMI_MODEL/DASHSCOPE_MODEL/EMBED_*` | 云端配置标识，改名会破坏线上函数读取；不对用户可见 |
| `cloud.ai().createModel('dashscope')` 调用 | 代码功能本身，改名即破坏 |
| qwen/kimi 提供方名、`qwen-vl-plus` 等模型 ID、`OpenAI 兼容 /chat/completions` 协议名 | 技术配置与第三方协议标识 |
| `package-lock.json` integrity 哈希含 "AI" 子串 | 巧合子串，非文案 |
| `reports/*` 历史报告、开发日志历史条目、`.trae/specs/*` 历史规格 | 历史证据不改原结论 |

## 3. 验证

| 验证项 | 结果 |
| --- | --- |
| 小程序端 Grep 全量复查（`AI/智能/Qwen/Kimi/qwen/kimi`） | 0 残留 |
| 云函数 Grep 复查 | 残留均为第 2 节技术标识（变量名/协议名/提供方名/lock 哈希） |
| 现行文档 Grep 复查 | 仅剩环境变量名与技术标识 |
| 本地回归 `node scripts/regression/server.test.js` | 41/41 通过，exit 0 |
| 本地回归 `node scripts/regression/client.test.js` | 32/32 通过，exit 0 |
| 改动文件语法 | 前端纯文案改动；`analyzeImage/index.js` 经回归加载通过 |

## 4. 部署提醒

`analyzeImage` 错误提示文案变更会透传到前端 toast，**需重新部署 `analyzeImage` 后线上提示才更新**；环境变量与调用契约不变，无需改云控制台配置。

## 5. 未测

- 未测真实云端部署后 toast 实际展示文案。
- 未测模拟器／真机 UI 文案渲染。
- 未测微信审核视角的合规判定（仅按「不出现 AI 字样」自查）。
