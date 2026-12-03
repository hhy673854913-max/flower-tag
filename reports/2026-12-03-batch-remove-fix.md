# 2026-12-03 批量删除修复验收报告

## 变更摘要

修复真机批量删除多选后实际只删除一条的问题。根因是 `accessGate.batchRemoveRecords` 使用 `Promise.all` 并发执行 `removeOwnedRecord`，而每个删除操作都通过 `userWrite` 开启事务更新同一账号文档 `accessAccounts/{openid}`，并发事务冲突导致只有一条真正完成，其余进入 `failed`。

## 修改文件

- `cloudfunctions/accessGate/index.js`：`batchRemoveRecords` 内 `Promise.all` 并发改为 `for` 串行，避免同一账号事务并发冲突。

## 验证结果

### 本地回归

- 命令：`node scripts/regression/server.test.js`
- 结果：服务端 41/41 通过，exit 0
- 关键用例：
  - B1 批量删除：去重、越权/失效计入 failed、幂等且文件被回收
  - B2 批量删除参数校验：空数组、超 200、非法 ID

### 未测范围

- 真实云端部署后真机多条删除
- 模拟器/真机 UI 展示
- 大量作品（接近 200 条上限）删除性能

## 回滚注意

回滚还原 `cloudfunctions/accessGate/index.js` 即可，无数据或配置迁移。

## 同步文档

- `代码说明.md` 6.1.1：补充串行执行说明
- `技术规范.md` 3.1：新增批量删除必须串行执行约束
- `开发日志.md`：添加 2026-12-03 变更记录
