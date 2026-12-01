# 保存原图压缩提速验收报告（2026-12-01）

## 背景与目的

保存作品时「正在审核原图」阶段慢。原实现中，保存一张图服务端需对原图做一次「下载 → Jimp 解码 → 缩放 → 重编码 JPEG → 调审核接口」，Jimp 纯 JS 解码大图 CPU 开销大，是审核阶段主要耗时；且原图为手机直出几 MB 大图，上传与归档复制 IO 也大。

本次把归档原图前移到客户端压缩为「最长边 1600、≤1MB」的 JPEG（与服务端审核副本同规格），使审核可直接复用该字节送审、跳过 Jimp 重编码；上传、审核、归档复制三处 IO 同步减小。

## 安全模型核对（未破坏高风险不变量）

- 审核与归档仍基于服务端下载的实际字节，不信任客户端 `ok`；双摘要齐全才归档，字节不匹配拒绝。
- 审核对象就是最终归档的原图字节本身，不存在「客户端另传良性小图配违规原图」的绕过空间（该方案在评审中被否决）。
- 未放宽任何格式/大小/像素限制：≤1MB、最长边 1600 为既有审核副本规格，仅前移到客户端生成；服务端对超规格输入仍回退 Jimp 重编码并强制 ≤1MB。
- 缩略图上传页审核、原图保存时审核、提交重核摘要的分阶段链路不变。

## 修改文件

| 文件 | 变更 |
| --- | --- |
| `miniprogram/utils/image.js` | 新增 `compressOriginal`：最长边 1600、质量 75，超 1MB 自动降质量 60 重压；失败回退原路径 |
| `miniprogram/pages/confirm/confirm.js` | 保存时先 `compressOriginal` 再 `uploadWorkImage`，上传归档原图 |
| `cloudfunctions/imgSecCheck/index.js` | 新增 `needsRecode` 判断：JPEG 且 ≤1MB 且最长边 ≤1600 直接送审，否则回退 Jimp 生成审核副本 |
| `scripts/regression/server.test.js` | 新增 R12（小图直审 + 大图回退 Jimp） |
| `scripts/regression/client.test.js` | K7 增加 `compressOriginal` 断言 |
| `修改影响范围清单.md` | 标签确认行补「原图压缩版延迟上传与审核」及验收项 |
| `代码说明.md` | 4.1 保存流程、4.2 审核副本参数更新 |
| `开发日志.md` | 添加本变更记录 |

## 兼容性说明

- 归档原图由手机直出几 MB 原图变为 ≤1MB 压缩版（产品已确认接受）。
- `prepareUploadJob` 登记的 `originalExt` 来自手机原图扩展名，压缩后统一为 JPEG，扩展名可能与实际内容不符；服务端全程按实际字节判格式（`sizeOf`），不依赖扩展名，功能与安全不受影响。
- 客户端压缩失败回退手机原图（可能 >1MB），服务端 `needsRecode` 回退 Jimp 重编码，安全不破。

## 验证层次及结果

- 静态：改动文件 `node --check` 通过。
- 服务端回归：`scripts/regression/server.test.js` 21/21 通过，exit 0。其中 R5 走「≤1MB 小图直接送审」新路径（miniJpeg 为 2x2 小图，needsRecode=false）；新增 R12 显式覆盖「小图直审绑定原始字节」与「1800x1800 超规格大图回退 Jimp 重编码」两条路径。
- 客户端回归：`scripts/regression/client.test.js` 29/29 通过，exit 0；K7 断言确认保存时调用 `compressOriginal`。

## 未测／回滚注意

- 云端部署：`imgSecCheck` 改动需重新部署后生效，本次未部署。
- 真实上传与审核耗时、模拟器 UI、真机、双账号、并发时序均未测。
- 回滚：还原 `imgSecCheck/index.js` 的 `needsRecode` 分支与 `confirm.js` 的 `compressOriginal` 调用即可恢复原行为；客户端已上传的 ≤1MB 压缩原图在旧逻辑下会走 Jimp 重编码路径，仍可正常审核归档。

## 证据

- 服务端回归输出：通过 21 / 失败 0。
- 客户端回归输出：通过 29 / 失败 0。
