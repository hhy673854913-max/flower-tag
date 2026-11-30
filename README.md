# 花艺图库

面向花艺师的微信作品图库：上传作品照片，经内容安全检测和视觉模型分析生成六维标签，人工确认后入库，再按标签检索并分享作品。

> 本文以 2026-11-27 的本地代码为准。代码实现、云端部署、真机验收和正式发布是四种不同状态，不能相互替代。

## 1. 当前能力

- **账号与权限**：校验码开通花艺师；管理员由服务端白名单识别；作品按微信 OPENID 隔离。
- **作品入库**：相册或拍照，单次最多 9 张；主图和附加图均须通过图片安全检测，AI 结果须人工确认。
- **六维整理**：颜色、色系、花材（主花／辅花／叶材）、种类、风格、用途；新写入数据由服务端校验。
- **找图与管理**：三列作品墙、组合筛选、详情编辑、最多 8 张附加图、个人统计和自定义花材。
- **分享展示**：单件分享、全部／精选作品集、作品集标题与描述、极简花艺名片；访客只读。
- **公共能力**：四类可配置公告、意见反馈、关于与隐私说明。
- **运行保障**：上传任务台账、幂等保存、取消与离页回收、会话缓存、图片 URL 鉴权签发。

## 2. 技术结构

原生微信小程序（JavaScript／WXML／WXSS）＋ 微信云开发。前端不直接读写业务数据库，云端身份统一取自真实 OPENID。

```text
flower-tag/
├── miniprogram/
│   ├── app.js / app.json / app.wxss
│   ├── components/welcome-guide/   # 通用公告组件
│   ├── custom-tab-bar/             # 四个底部 Tab
│   ├── utils/
│   │   ├── api.js                  # 云函数、上传、URL 与数据读取封装
│   │   ├── session-cache.js        # 会话数据、URL 缓存与代次隔离
│   │   ├── onboarding.js           # 入口识别与公告调度
│   │   ├── upload-flow.js          # 上传生命周期、取消与补偿
│   │   ├── image.js                # 展示／分析缩略图压缩
│   │   ├── tagdict.js              # 标签枚举与前端归一化
│   │   └── app-info.js             # 版本基线与更新记录
│   └── pages/                      # 12 个页面
├── cloudfunctions/
│   ├── accessGate/                 # 业务鉴权、CDN 图片签发、上传台账与回收
│   ├── imgSecCheck/                # 图片校验、审核与摘要绑定
│   ├── analyzeImage/               # Qwen／Kimi 视觉分析与标签归一化
│   └── adminMaintenance/           # 管理员分批运维清理
├── scripts/                        # 回归、公告仿真、E2E 与云开发 MCP 调试脚本
├── reports/                        # 各轮验收证据，非当前状态的唯一来源
└── cloud-storage.rules.json        # 云存储客户端访问规则
```

### 页面入口

| 类型 | 页面 |
| --- | --- |
| Tab | `index` 作品墙、`filter` 筛选、`upload` 上传、`my` 我的 |
| 入库与作品 | `confirm` 标签确认、`detail` 详情／编辑／单件分享、`tags` 标签管理 |
| 作品集与名片 | `portfolio-manage` 链接管理、`portfolio-share` 访客作品集、`creator-card` 极简名片 |
| 公共页面 | `feedback` 意见反馈、`about` 关于与隐私说明 |

## 3. 本地运行

1. 用微信开发者工具导入项目根目录，使用支持云开发的正式 AppID。
2. 在 `miniprogram/app.js` 将 `globalData.envId` 设为目标云环境 ID。
3. 在同一云环境准备下表集合，业务集合均禁止客户端直接读写。
4. 部署云函数及依赖，配置环境变量、数据库索引、存储规则和定时器。
5. 重新编译；真机预览前完成云端与权限检查。

### 当前业务集合

| 集合 | 用途 |
| --- | --- |
| `accessAccounts` | 账号、校验码状态、写版本及上传／作品集授权版本；也保存码池锁文档 |
| `records` | 作品、六维标签、主图与附加图引用、单件分享状态 |
| `tags` | 本人自定义花材；使用次数由作品实时聚合 |
| `admins` | 可选管理员名单，匹配 `openid` 字段 |
| `shareLinks` | `type: portfolio` 作品集授权及文本元数据 |
| `feedbackRecords` | 私有意见反馈，仅云函数写入 |
| `uploadJobs` | 上传 session／image 台账、审核摘要、幂等状态与回收信息 |

`florists`、`floristApplications` 仅出现在历史数据运维兼容范围，不是当前名片或账号链路的数据源。

## 4. 部署要点

### 4.1 云函数

建议先部署 `accessGate`，再部署 `imgSecCheck`、`analyzeImage` 和需要运维时的 `adminMaintenance`。均使用云端安装依赖。

- `accessGate` 额外依赖 `@cloudbase/node-sdk:2.9.1`，不要只上传 `index.js` 而遗漏同目录模块。
- `imgSecCheck` 依赖 `jimp` 和 `image-size`；其 `config.json` 声明 `security.imgSecCheck` 和 60 秒超时。
- `accessGate` 声明 `security.msgSecCheck`、60 秒超时及 `reapUploadJobs` 定时器。
- `analyzeImage` 的 `config.json` 声明 60 秒超时（模型请求超时为 55 秒），部署后核对该超时没有被改短。默认使用 Qwen，只配置 Kimi 密钥也不会自动切换提供方。完整变量见[环境变量](./环境变量.md)。

### 4.2 存储与回收

- 按 `cloud-storage.rules.json` 配置自定义存储规则：客户端不可直接读，只能写本人登记的暂存路径；正式 `sealedFiles/` 由服务端写入。
- 图片沿用环境已有的云存储 CDN 域名，由 `accessGate/image-urls.js` 统一签发一小时临时 URL 并返回逐文件过期时间；不得为了直链加速开放公共读或自行替换签名主机。
- `reapUploadJobs` 使用 `0 */10 * * * * *`；平台 Timer 的 `CustomArgument` 必须与 `accessGate.UPLOAD_GC_TOKEN` 一致。
- 重新部署或重建触发器后，复核定时器、令牌绑定和原环境变量；不要在日志中打印秘密。
- 索引必须按真实查询核对，尤其是本人作品双排序、作品集 `_id` 扫描、上传台账查询和 `analyzeImage` 的任务查找。具体联动见[修改影响范围清单](./修改影响范围清单.md)。

## 5. 验证

```bash
node scripts/regression/server.test.js
node scripts/regression/client.test.js
node scripts/notice-simulation.js
```

E2E 使用 `scripts/e2e/run.js`，需要微信开发者工具开放自动化端口；`scripts/e2e/deploy-smoke.js` 在部署后真实调用一次 `accessGate` 的只读 `status` 做冒烟。运行方式见[最新验收报告](./reports/云存储CDN图片优化验收报告-20261127.md)。`scripts/cloudbase-mcp.js` 是在终端调用云开发 MCP 工具的客户端，不属于回归脚本。本地模拟、模拟器、真实云端、真机和正式发布应分别记录，不把单项通过写成全量验收。

## 6. 文档分工

| 文档 | 回答的问题 |
| --- | --- |
| [产品需求文档](./花艺师图片整理小程序需求文档.md) | 为什么做、服务谁、当前产品范围、能力边界与后续方向 |
| [功能说明](./功能说明.md) | 用户和管理员如何操作、能看到什么结果 |
| [代码说明](./代码说明.md) | 当前代码怎样实现、模块与数据如何连接；实现参数的唯一出处 |
| [技术规范](./技术规范.md) | 修改代码时不能破坏哪些约束，以及文档如何维护 |
| [环境变量](./环境变量.md) | 每个云函数需要哪些配置，以及哪些配置不是环境变量 |
| [修改影响范围清单](./修改影响范围清单.md) | 改一个模块时还要检查哪些上下游，哪类改动必须更新哪些文档 |
| [开发日志](./开发日志.md) | 各日期发生了什么变化，历史证据在哪里 |
| [产品案例](./花艺师图片整理小程序-产品案例.md) | 对外介绍、落地背景与案例指标 |
| [操作录屏脚本](./操作录屏脚本.md) | 如何按现有界面录制演示 |

## 7. 当前边界

能力边界、已知限制与后续方向统一见[产品需求文档](./花艺师图片整理小程序需求文档.md)第 6 节。仓库只能证明源码，当前云端状态须在控制台另行确认。
