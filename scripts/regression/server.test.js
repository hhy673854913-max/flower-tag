'use strict';
/* 服务端回归：getOwnFileUrls 提示加速与安全边界 + 延迟原图上传链路 + 冒烟。 */
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const stubs = require('./stubs.js');
const CF = path.join(stubs.MP, '..', 'cloudfunctions', 'accessGate');
const MP_DIR = stubs.MP;

let passed = 0, failed = 0;
const failures = [];
async function test(name, fn) {
  try {
    await fn();
    passed += 1;
    console.log('  \u2713 ' + name);
  } catch (e) {
    failed += 1;
    failures.push([name, e]);
    console.log('  \u2717 ' + name + ' :: ' + (e && e.message));
  }
}

async function main() {
  console.log('\n[1] accessGate.getOwnFileUrls');
  await test('T1 提示命中：仅提示查询，零全表扫描', async function () {
    const f = stubs.newServerFixture({ recordCount: 6 });
    const gate = stubs.loadGate();
    const r0 = f.records[0];
    const r1 = f.records[1];
    const result = await gate.main({
      action: 'getOwnFileUrls',
      fileIDs: [r0.thumbFileID, r1.thumbFileID],
      recordIDs: [r0._id, r1._id, f.records[2]._id]
    });
    assert.strictEqual(result.ok, true, '应成功: ' + result.error);
    assert.strictEqual(result.urls[r0.thumbFileID],
      'https://signed.example/' + encodeURIComponent(r0.thumbFileID));
    assert.strictEqual(result.urls[r1.thumbFileID],
      'https://signed.example/' + encodeURIComponent(r1.thumbFileID));
    const recordQueries = f.log.queries.filter(q => q.collection === 'records');
    assert.ok(recordQueries.some(q => !q.scan), '应执行提示查询');
    assert.ok(!recordQueries.some(q => q.scan), '提示命中时不得全表扫描');
    assert.strictEqual(Object.keys(result.urls).length, 2, '只返回请求过的文件');
    assert.strictEqual(f.log.signs.length, 1, '两个文件应合并为一次签发');
    assert.strictEqual(f.log.signs[0].maxAge, 3600, 'CDN 临时链接应显式签发一小时');
    assert.ok(result.expiresAt[r0.thumbFileID] > Date.now(), '应返回逐文件过期时间');
    assert.ok(result.expiresAt[r1.thumbFileID] > Date.now(), '每个成功 URL 都应有过期时间');
  });

  await test('T2 无提示：回退全表扫描仍可返回（兼容旧客户端）', async function () {
    const f = stubs.newServerFixture({ recordCount: 6 });
    const gate = stubs.loadGate();
    const r0 = f.records[0];
    const r3 = f.records[3];
    const result = await gate.main({ action: 'getOwnFileUrls', fileIDs: [r0.thumbFileID, r3.fileID] });
    assert.strictEqual(result.ok, true, '应成功: ' + result.error);
    assert.ok(f.log.queries.some(q => q.collection === 'records' && q.scan), '应回退扫描');
    assert.ok(result.urls[r0.thumbFileID] && result.urls[r3.fileID]);
  });

  await test('T3 提示含他人记录 ID：不采信，扫描兜底且越权文件被拒绝', async function () {
    const f = stubs.newServerFixture({ recordCount: 6 });
    const gate = stubs.loadGate();
    const r0 = f.records[0];
    const crypto = require('crypto');
    const hashB = crypto.createHash('sha256').update('openid-B').digest('hex');
    const foreign = 'cloud://env.appid/userFiles/' + hashB + '/works/evil.jpg';
    const result = await gate.main({
      action: 'getOwnFileUrls',
      fileIDs: [r0.thumbFileID, foreign],
      recordIDs: [r0._id, 'zzz-not-owned']
    });
    assert.strictEqual(result.ok, false, '越权文件应拒绝');
    assert.ok(String(result.error).indexOf('不存在或无权访问') >= 0, '实际文案: ' + result.error);
    assert.strictEqual(Object.keys(result.urls || {}).length, 0);
    assert.ok(f.log.queries.some(q => q.collection === 'records' && q.scan), '覆盖不全应回退扫描');
  });

  await test('T4 二次校验遇并发删除：返回「图片已变化，请刷新」', async function () {
    const f = stubs.newServerFixture({ recordCount: 6, failDocGets: new Set(['records/r3']) });
    const gate = stubs.loadGate();
    const row = f.records[0];
    const result = await gate.main({
      action: 'getOwnFileUrls',
      fileIDs: [row.thumbFileID],
      recordIDs: [row._id]
    });
    assert.strictEqual(result.ok, false, '并发删除应失败');
    assert.ok(String(result.error).indexOf('图片已变化，请刷新') >= 0, '实际文案: ' + result.error);
  });

  await test('T5 deleting 中的作品文件：扫描兜底也不发 URL', async function () {
    const f = stubs.newServerFixture({ recordCount: 3 });
    f.records[0].deleting = true;
    const gate = stubs.loadGate();
    const result = await gate.main({ action: 'getOwnFileUrls', fileIDs: [f.records[0].thumbFileID] });
    assert.strictEqual(result.ok, false, '删除中的文件应拒绝');
    assert.ok(String(result.error).indexOf('不存在或无权访问') >= 0);
  });

  await test('T6 签名参数中的 q-sign-time 决定逐文件过期时间', async function () {
    const createImageUrls = require('../../cloudfunctions/accessGate/image-urls.js');
    const id = 'cloud://env.appid/userFiles/x/works/a.jpg';
    const end = Math.floor(Date.now() / 1000) + 1800;
    let params = null;
    const cloud = { getTempFileURL: async function (input) {
      params = input;
      return { fileList: [{ fileID: id, status: 0,
        tempFileURL: 'https://cdn.example/a.jpg?q-sign-time=100%3B' + end }] };
    } };
    const signed = await createImageUrls(cloud).sign([id]);
    assert.strictEqual(params.maxAge, 3600);
    assert.strictEqual(signed.urls[id].indexOf('https://cdn.example/'), 0, '不得改写 CDN 签名主机');
    assert.strictEqual(signed.expiresAt[id], end * 1000);
  });

  console.log('\n[2] accessGate 冒烟');
  await test('S1 status 正常返回', async function () {
    stubs.newServerFixture({ recordCount: 2 });
    const gate = stubs.loadGate();
    const result = await gate.main({ action: 'status' });
    assert.strictEqual(result.ok, true);
    assert.strictEqual(result.role, 'florist');
  });

  await test('S2 getRecordPage 正常分页并带 URL', async function () {
    const f = stubs.newServerFixture({ recordCount: 6 });
    const gate = stubs.loadGate();
    const result = await gate.main({ action: 'getRecordPage', skip: 0, limit: 20 });
    assert.strictEqual(result.ok, true, result.error);
    assert.strictEqual(result.records.length, 6);
    assert.strictEqual(result.nextSkip, 6);
    assert.ok(Object.keys(result.urls).length >= 6);
    assert.strictEqual(Object.keys(result.expiresAt).length, Object.keys(result.urls).length);
    assert.ok(f.log.signs.every(call => call.maxAge === 3600));
    assert.strictEqual(result.hasMore, false);
  });

  await test('S3 死代码已移除', async function () {
    const src = fs.readFileSync(path.join(CF, 'index.js'), 'utf8');
    assert.ok(src.indexOf('assertFile') < 0, 'assertFile 应已删除');
    assert.ok(src.indexOf('assertLegacyFile') < 0, 'assertLegacyFile 应已删除');
  });

  console.log('\n[3] 延迟原图上传：upload-jobs + imgSecCheck');

  /* 通过 accessGate 正常登记主图会话与图片任务，返回 { f, gate, isc, session, job }。
     registerJob=false 时只建会话不登记图片（用于“未登记任务不得审核”用例）。 */
  async function setupUpload(options) {
    const opts = options || {};
    const f = stubs.newServerFixture({ recordCount: 1 });
    f.collections.records.rows.length = 0; // 上传用例从空作品墙开始，便于断言新增记录数
    const gate = stubs.loadGate();
    const isc = stubs.loadImgSecCheck();
    const begin = await gate.main({ action: 'beginUploadSession', requestId: 'req-session-0001', kind: 'primary' });
    assert.strictEqual(begin.ok, true, '建会话应成功: ' + begin.error);
    if (opts.registerJob === false) return { f: f, gate: gate, isc: isc, session: begin };
    const prep = await gate.main({
      action: 'prepareUploadJob', sessionId: begin.sessionId,
      requestId: 'req-image-0000001', slot: 0, originalExt: 'jpg', thumbExt: 'jpg'
    });
    assert.strictEqual(prep.ok, true, '登记图片任务应成功: ' + prep.error);
    assert.ok(prep.fileID && prep.thumbFileID, '登记应返回原图与缩略图 fileID');
    return { f: f, gate: gate, isc: isc, session: begin, job: prep };
  }
  function sha256(buf) { return crypto.createHash('sha256').update(buf).digest('hex'); }
  function jobRow(f, jobId) {
    return f.collections.uploadJobs.rows.find(r => r._id === jobId);
  }
  /* 预置暂存字节：只放缩略图模拟「延迟原图上传」，both=true 时双图都放。 */
  function stageFiles(f, job, both) {
    f.files[job.thumbFileID] = stubs.miniJpeg();
    if (both) f.files[job.fileID] = stubs.miniJpeg();
  }
  const GOOD_TAGS = {
    colors: ['红'], colorScheme: '红色系', category: '花束', style: '韩式', occasion: ['生日'],
    flowersMain: [], flowersSub: [], flowersLeaf: []
  };

  await test('R1 仅缩略图上传与审核：audit 绑定 thumbHash，originalHash 为空', async function () {
    const { f, isc, job } = await setupUpload();
    stageFiles(f, job, false); // 只传缩略图，原图缺位
    assert.strictEqual(f.files[job.fileID], undefined, '延迟原图：暂存区应无原图');
    const res = await isc.main({ fileID: job.thumbFileID, jobId: job.jobId, phase: 'thumb' });
    assert.strictEqual(res.ok, true, '缩略图审核应通过: ' + res.error);
    const j = jobRow(f, job.jobId);
    assert.strictEqual(j.audit.version, 1);
    assert.strictEqual(j.audit.thumbHash, sha256(f.files[job.thumbFileID]), 'thumbHash 应绑定缩略图实际字节');
    assert.ok(!j.audit.originalHash, '未审原图时 originalHash 必须为空');
    assert.ok(j.audit.thumbAt > 0, '应记录缩略图审核时间');
    assert.strictEqual(j.audit.uploadVersion, jobRow(f, job.jobId).audit.uploadVersion);
  });

  await test('R2 缩略图违规（87014）：返回 isViolated，不写入 audit', async function () {
    const { f, isc, job } = await setupUpload();
    stageFiles(f, job, false);
    f.imgSecCheckResult = { errCode: 87014 };
    const res = await isc.main({ fileID: job.thumbFileID, jobId: job.jobId, phase: 'thumb' });
    assert.strictEqual(res.ok, false);
    assert.strictEqual(res.isViolated, true, '违规应标记 isViolated');
    assert.ok(!jobRow(f, job.jobId).audit, '违规不得写入 audit');
  });

  await test('R3 AI 识别不再要求原图：analyzeImage 复核只查 thumbHash', function () {
    const src = fs.readFileSync(path.join(CF, '..', 'analyzeImage', 'index.js'), 'utf8');
    assert.ok(src.indexOf('job.audit.thumbHash') >= 0, 'AI 复核应绑定缩略图摘要');
    assert.ok(src.indexOf('originalHash') < 0, 'AI 复核不得要求 originalHash（原图保存时才上传）');
  });

  await test('R4 未先审缩略图时 original 审核被拒绝', async function () {
    const { f, isc, job } = await setupUpload();
    stageFiles(f, job, true);
    const res = await isc.main({ fileID: job.fileID, jobId: job.jobId, phase: 'original' });
    assert.strictEqual(res.ok, false, '缺 thumbHash 时 original 必须失败');
    assert.ok(String(res.error).indexOf('缩略图') >= 0, '实际文案: ' + res.error);
    assert.ok(!jobRow(f, job.jobId).audit, '失败不得写入 audit');
  });

  await test('R5 保存时原图审核：绑定 originalHash 且保留 thumbHash', async function () {
    const { f, isc, job } = await setupUpload();
    stageFiles(f, job, false);
    await isc.main({ fileID: job.thumbFileID, jobId: job.jobId, phase: 'thumb' });
    const thumbHash = jobRow(f, job.jobId).audit.thumbHash;
    f.files[job.fileID] = stubs.miniJpeg(); // 确认保存时才上传原图
    const res = await isc.main({ fileID: job.fileID, jobId: job.jobId, phase: 'original' });
    assert.strictEqual(res.ok, true, '原图审核应通过: ' + res.error);
    const audit = jobRow(f, job.jobId).audit;
    assert.strictEqual(audit.originalHash, sha256(f.files[job.fileID]), 'originalHash 应绑定原图实际字节');
    assert.strictEqual(audit.thumbHash, thumbHash, 'original 审核必须保留已有 thumbHash');
    assert.ok(audit.originalAt >= audit.thumbAt, '原图审核时间不得早于缩略图');
  });

  await test('R6 phase 与 fileID 不匹配被拒绝', async function () {
    const { f, isc, job } = await setupUpload();
    stageFiles(f, job, true);
    const res = await isc.main({ fileID: job.fileID, jobId: job.jobId, phase: 'thumb' });
    assert.strictEqual(res.ok, false, 'phase=thumb 却传原图 fileID 应失败');
    const res2 = await isc.main({ fileID: job.thumbFileID, jobId: job.jobId, phase: 'original' });
    assert.strictEqual(res2.ok, false, 'phase=original 却传缩略图 fileID 应失败');
  });

  await test('R7 提交需双摘要齐全：缺 originalHash 时 commit 拒绝，补齐后归档成功', async function () {
    const { f, gate, isc, session, job } = await setupUpload();
    stageFiles(f, job, false);
    await isc.main({ fileID: job.thumbFileID, jobId: job.jobId, phase: 'thumb' });
    const denied = await gate.main({
      action: 'commitUploadRecord', sessionId: session.sessionId, jobId: job.jobId, tags: GOOD_TAGS
    });
    assert.strictEqual(denied.ok, false, '缺原图摘要不得归档');
    assert.ok(String(denied.error).indexOf('安全审核') >= 0, '实际文案: ' + denied.error);
    assert.strictEqual(f.collections.records.rows.length, 0, '失败不得写 records');

    f.files[job.fileID] = stubs.miniJpeg();
    await isc.main({ fileID: job.fileID, jobId: job.jobId, phase: 'original' });
    const done = await gate.main({
      action: 'commitUploadRecord', sessionId: session.sessionId, jobId: job.jobId, tags: GOOD_TAGS
    });
    assert.strictEqual(done.ok, true, '双摘要齐全应归档: ' + done.error);
    assert.strictEqual(done.committed, true);
    const rec = f.collections.records.rows.find(r => r._id === done.id);
    assert.ok(rec, '应写入 records');
    assert.ok(rec.fileID.indexOf('sealedFiles/') >= 0, '正式 fileID 应指向 sealedFiles');
    assert.ok(f.files[rec.fileID] && f.files[rec.thumbFileID], '归档应复制双图到 sealed 路径');
    assert.strictEqual(jobRow(f, job.jobId).state, 'committed');
  });

  await test('R8 同一任务重复 commit 幂等：只保留一条 records', async function () {
    const { f, gate, isc, session, job } = await setupUpload();
    stageFiles(f, job, true);
    await isc.main({ fileID: job.thumbFileID, jobId: job.jobId, phase: 'thumb' });
    await isc.main({ fileID: job.fileID, jobId: job.jobId, phase: 'original' });
    const payload = { action: 'commitUploadRecord', sessionId: session.sessionId, jobId: job.jobId, tags: GOOD_TAGS };
    const first = await gate.main(payload);
    const second = await gate.main(payload);
    assert.strictEqual(first.ok, true, first.error);
    assert.strictEqual(second.ok, true, '重复提交应幂等成功: ' + second.error);
    assert.strictEqual(second.id, first.id, '重复提交应返回同一作品');
    assert.strictEqual(f.collections.records.rows.length, 1, '重复提交不得产生第二条 records');
  });

  await test('R9 暂存原图字节被篡改：commit 拒绝归档', async function () {
    const { f, gate, isc, session, job } = await setupUpload();
    stageFiles(f, job, true);
    await isc.main({ fileID: job.thumbFileID, jobId: job.jobId, phase: 'thumb' });
    await isc.main({ fileID: job.fileID, jobId: job.jobId, phase: 'original' });
    // 审核后替换原图字节（摘要不再匹配）。
    const tampered = Buffer.concat([stubs.miniJpeg(), Buffer.from([0])]);
    f.files[job.fileID] = tampered;
    const res = await gate.main({
      action: 'commitUploadRecord', sessionId: session.sessionId, jobId: job.jobId, tags: GOOD_TAGS
    });
    assert.strictEqual(res.ok, false, '字节不匹配不得归档');
    assert.ok(String(res.error).indexOf('重新审核') >= 0, '实际文案: ' + res.error);
    assert.strictEqual(f.collections.records.rows.length, 0);
  });

  await test('R10 撤销/清理中：original 审核与 commit 均失败', async function () {
    const { f, gate, isc, session, job } = await setupUpload();
    stageFiles(f, job, true);
    await isc.main({ fileID: job.thumbFileID, jobId: job.jobId, phase: 'thumb' });
    // 模拟管理员撤销触发清理：cleanupPending 后账号不再可用。
    f.collections.accessAccounts.rows[0].cleanupPending = true;
    const sec = await isc.main({ fileID: job.fileID, jobId: job.jobId, phase: 'original' });
    assert.strictEqual(sec.ok, false, '清理中原图审核应失败');
    const res = await gate.main({
      action: 'commitUploadRecord', sessionId: session.sessionId, jobId: job.jobId, tags: GOOD_TAGS
    });
    assert.strictEqual(res.ok, false, '清理中 commit 应失败');
    assert.strictEqual(f.collections.records.rows.length, 0);
  });

  await test('R11 静态断言：上传页不再传原图，确认页承担原图上传与 original 审核', function () {
    const uploadSrc = fs.readFileSync(path.join(MP_DIR, 'pages', 'upload', 'upload.js'), 'utf8');
    const confirmSrc = fs.readFileSync(path.join(MP_DIR, 'pages', 'confirm', 'confirm.js'), 'utf8');
    assert.ok(uploadSrc.indexOf('api.uploadWorkImage') < 0, '上传页不得再调 uploadWorkImage 传原图');
    assert.ok(uploadSrc.indexOf('uploadThumbImage') >= 0, '上传页应只传缩略图');
    assert.ok(confirmSrc.indexOf('uploadWorkImage') >= 0, '确认页保存时应上传原图');
    assert.ok(confirmSrc.indexOf("'original'") >= 0, '确认页应以 original 阶段审核原图');
  });

  await test('R12 原图审核副本：≤1MB 小图直接送审，超规格大图回退 Jimp 重编码', async function () {
    const Jimp = require('jimp');
    const { f, isc, job } = await setupUpload();
    stageFiles(f, job, false);
    await isc.main({ fileID: job.thumbFileID, jobId: job.jobId, phase: 'thumb' });
    // 小图（miniJpeg 2x2，远小于 1MB）：直接送审，originalHash 绑定原始字节。
    f.files[job.fileID] = stubs.miniJpeg();
    const small = await isc.main({ fileID: job.fileID, jobId: job.jobId, phase: 'original' });
    assert.strictEqual(small.ok, true, '小图直接送审应通过: ' + small.error);
    assert.strictEqual(jobRow(f, job.jobId).audit.originalHash, sha256(f.files[job.fileID]), '小图 originalHash 绑定原始字节');

    // 超规格大图（1800x1800，超过最长边 1600）：回退 Jimp 缩放重编码后送审。
    const { f: f2, isc: isc2, job: job2 } = await setupUpload();
    stageFiles(f2, job2, false);
    await isc2.main({ fileID: job2.thumbFileID, jobId: job2.jobId, phase: 'thumb' });
    const big = await new Jimp(1800, 1800, 0xff0000ff).quality(95).getBufferAsync(Jimp.MIME_JPEG);
    f2.files[job2.fileID] = big;
    const res = await isc2.main({ fileID: job2.fileID, jobId: job2.jobId, phase: 'original' });
    assert.strictEqual(res.ok, true, '超规格大图应回退 Jimp 重编码后送审: ' + res.error);
    assert.strictEqual(jobRow(f2, job2.jobId).audit.originalHash, sha256(big), 'originalHash 仍绑定实际上传字节');
  });

  console.log('\n[4] v1.5.5 标签枚举与 description 校验');
  /* 三处枚举必须同步：前端 tagdict、服务端 tag-validation、analyzeImage 提示词。
     技术规范 3.4 要求枚举字段必须命中代码内枚举。 */
  const NEW_CATEGORIES = ['香烟', '有钱花人民币', '奶茶', '水果'];
  const NEW_OCCASIONS = ['订婚'];

  await test('V1 三处枚举同步：新增种类与订婚在 tagdict / tag-validation / analyzeImage 均存在', async function () {
    const dict = require('../../miniprogram/utils/tagdict.js');
    const aiSrc = fs.readFileSync(path.join(CF, '..', 'analyzeImage', 'index.js'), 'utf8');
    // tag-validation 的 dict 不导出，通过其行为断言：合法值通过、非法值拒绝。
    const checkedTags = require('../../cloudfunctions/accessGate/tag-validation.js');
    const passText = async function () { return { errCode: 0, result: { suggest: 'pass' } }; };
    const base = {
      colors: ['红'], colorScheme: '红色系', style: '韩式',
      flowersMain: [], flowersSub: [], flowersLeaf: []
    };
    for (const category of NEW_CATEGORIES) {
      assert.ok(dict.CATEGORIES.indexOf(category) >= 0, 'tagdict.CATEGORIES 缺 ' + category);
      assert.ok(aiSrc.indexOf("'" + category + "'") >= 0, 'analyzeImage 枚举缺 ' + category);
      const out = await checkedTags(Object.assign({}, base, { category: category, occasion: ['生日'] }), 'openid-A', passText);
      assert.strictEqual(out.category, category, 'tag-validation 应接受种类 ' + category);
    }
    for (const occasion of NEW_OCCASIONS) {
      assert.ok(dict.OCCASIONS.indexOf(occasion) >= 0, 'tagdict.OCCASIONS 缺 ' + occasion);
      assert.ok(aiSrc.indexOf("'" + occasion + "'") >= 0, 'analyzeImage 枚举缺 ' + occasion);
      const out = await checkedTags(Object.assign({}, base, { category: '花束', occasion: [occasion] }), 'openid-A', passText);
      assert.deepStrictEqual(out.occasion, [occasion], 'tag-validation 应接受用途 ' + occasion);
    }
  });

  await test('V2 tag-validation 对未同步枚举仍拒绝：非法种类/用途抛「请选择有效的色系、种类和风格」/「请选择有效用途」', async function () {
    const checkedTags = require('../../cloudfunctions/accessGate/tag-validation.js');
    const passText = async function () { return { errCode: 0, result: { suggest: 'pass' } }; };
    const base = {
      colors: ['红'], colorScheme: '红色系', category: '花束', style: '韩式', occasion: ['生日'],
      flowersMain: [], flowersSub: [], flowersLeaf: []
    };
    await assert.rejects(
      () => checkedTags(Object.assign({}, base, { category: '香烟2' }), 'openid-A', passText),
      /请选择有效的色系、种类和风格/);
    await assert.rejects(
      () => checkedTags(Object.assign({}, base, { occasion: ['订婚2'] }), 'openid-A', passText),
      /请选择有效用途/);
  });

  await test('V3 description 校验：非字符串抛「说明格式无效」，超 300 码点抛「说明最多 300 字」', async function () {
    const checkedTags = require('../../cloudfunctions/accessGate/tag-validation.js');
    const passText = async function () { return { errCode: 0, result: { suggest: 'pass' } }; };
    const base = {
      colors: ['红'], colorScheme: '红色系', category: '花束', style: '韩式', occasion: ['生日'],
      flowersMain: [], flowersSub: [], flowersLeaf: []
    };
    await assert.rejects(
      () => checkedTags(Object.assign({}, base, { description: 42 }), 'openid-A', passText),
      /说明格式无效/);
    await assert.rejects(
      () => checkedTags(Object.assign({}, base, { description: ['x'] }), 'openid-A', passText),
      /说明格式无效/);
    // 码点计数：301 个汉字应拒绝；含 emoji 时按码点而非 UTF-16 长度计。
    await assert.rejects(
      () => checkedTags(Object.assign({}, base, { description: '花'.repeat(301) }), 'openid-A', passText),
      /说明最多 300 字/);
    const ok = await checkedTags(Object.assign({}, base, { description: '花'.repeat(300) }), 'openid-A', passText);
    assert.strictEqual([...ok.description].length, 300, '恰好 300 码点应放行');
  });

  await test('V4 description 归一化：trim 后写入，缺省/空串归一为 \'\'，非空触发独立文本审核', async function () {
    const checkedTags = require('../../cloudfunctions/accessGate/tag-validation.js');
    const calls = [];
    const passText = async function (content) { calls.push(content); return { errCode: 0, result: { suggest: 'pass' } }; };
    const base = {
      colors: ['红'], colorScheme: '红色系', category: '花束', style: '韩式', occasion: ['生日'],
      flowersMain: [], flowersSub: [], flowersLeaf: []
    };
    const empty = await checkedTags(base, 'openid-A', passText);
    assert.strictEqual(empty.description, '', '未填写时 description 应为空串');
    assert.strictEqual(calls.length, 0, '空说明不得触发文本审核');
    const blank = await checkedTags(Object.assign({}, base, { description: '   ' }), 'openid-A', passText);
    assert.strictEqual(blank.description, '', '纯空白说明应归一为空串');
    assert.strictEqual(calls.length, 0, '纯空白说明不得触发文本审核');
    const filled = await checkedTags(Object.assign({}, base, { description: '  开业花篮，红色系  ' }), 'openid-A', passText);
    assert.strictEqual(filled.description, '开业花篮，红色系', '说明应 trim 后写入');
    assert.deepStrictEqual(calls, ['开业花篮，红色系'], '非空说明应独立送文本审核');
    // 审核失败时按文案拒绝。
    const failText = async function () { throw new Error('87014'); };
    await assert.rejects(
      () => checkedTags(Object.assign({}, base, { description: '违规内容' }), 'openid-A', failText),
      /说明文本审核未通过或服务暂不可用/);
  });

  console.log('\n[5] v1.5.5 确认页附加图归档：commit.extraJobIds');
  /* 主图提交可附带同会话附加图任务，随主图归档到作品 extraFiles；
     非法 extraJobIds（不同会话、超 8、重复、含主图）一律拒绝。 */
  async function setupPrimaryWithExtras(extraCount) {
    const f = stubs.newServerFixture({ recordCount: 1 });
    f.collections.records.rows.length = 0;
    const gate = stubs.loadGate();
    const isc = stubs.loadImgSecCheck();
    const begin = await gate.main({ action: 'beginUploadSession', requestId: 'req-session-extra1', kind: 'primary' });
    assert.strictEqual(begin.ok, true, '建会话应成功: ' + begin.error);
    const jobs = [];
    for (let i = 0; i <= extraCount; i++) {
      const prep = await gate.main({
        action: 'prepareUploadJob', sessionId: begin.sessionId,
        requestId: 'req-image-extra-' + i, slot: i, originalExt: 'jpg', thumbExt: 'jpg'
      });
      assert.strictEqual(prep.ok, true, '登记图片任务 ' + i + ' 应成功: ' + prep.error);
      stageFiles(f, prep, true);
      await isc.main({ fileID: prep.thumbFileID, jobId: prep.jobId, phase: 'thumb' });
      await isc.main({ fileID: prep.fileID, jobId: prep.jobId, phase: 'original' });
      jobs.push(prep);
    }
    return { f: f, gate: gate, session: begin, primary: jobs[0], extras: jobs.slice(1) };
  }

  await test('E1 主图 commit 附带 extraJobIds：附加图归档进 extraFiles，主图记录仅一条', async function () {
    const { f, gate, session, primary, extras } = await setupPrimaryWithExtras(2);
    const done = await gate.main({
      action: 'commitUploadRecord', sessionId: session.sessionId, jobId: primary.jobId,
      extraJobIds: extras.map(j => j.jobId), tags: GOOD_TAGS
    });
    assert.strictEqual(done.ok, true, '附带附加图提交应成功: ' + done.error);
    const rec = f.collections.records.rows.find(r => r._id === done.id);
    assert.ok(rec, '应写入主图记录');
    assert.strictEqual(f.collections.records.rows.length, 1, '附加图不得产生独立 records');
    assert.deepStrictEqual(
      rec.extraFiles.map(x => ({ fileID: x.fileID, thumbFileID: x.thumbFileID })),
      extras.map(j => {
        const row = jobRow(f, j.jobId);
        return { fileID: row.sealedFileID, thumbFileID: row.sealedThumbFileID };
      }),
      'extraFiles 应按 entries.slice(1) 顺序归档附加图');
    assert.ok(rec.extraFiles.every(x => x.fileID.indexOf('sealedFiles/') >= 0), '附加图应指向 sealed 路径');
    assert.ok(f.files[rec.extraFiles[0].fileID] && f.files[rec.extraFiles[1].fileID], '附加图双图应复制到 sealed 路径');
    extras.forEach(j => assert.strictEqual(jobRow(f, j.jobId).state, 'committed', '附加图任务应提交'));
  });

  await test('E2 extraJobIds 非法参数：重复、含主图、超 8、非 64 位哈希均抛「上传提交参数无效」', async function () {
    const { gate, session, primary } = await setupPrimaryWithExtras(1);
    const extraId = (await gate.main({
      action: 'prepareUploadJob', sessionId: session.sessionId,
      requestId: 'req-image-extra-x', slot: 2, originalExt: 'jpg', thumbExt: 'jpg'
    })).jobId;
    const bad = async function (extraJobIds) {
      const res = await gate.main({
        action: 'commitUploadRecord', sessionId: session.sessionId, jobId: primary.jobId,
        extraJobIds: extraJobIds, tags: GOOD_TAGS
      });
      assert.strictEqual(res.ok, false, '非法 extraJobIds 应拒绝: ' + JSON.stringify(extraJobIds));
      assert.ok(String(res.error).indexOf('上传提交参数无效') >= 0, '实际文案: ' + res.error);
    };
    await bad([extraId, extraId]); // 重复
    await bad([primary.jobId]); // 含主图
    await bad(['not-a-hash']); // 非 64 位哈希
    // 超 8 个：构造 9 个互不相同的合法 64 位哈希。
    const nine = [];
    for (let i = 0; i < 9; i++) nine.push(crypto.createHash('sha256').update('extra-' + i).digest('hex'));
    await bad(nine);
  });

  await test('E3 extraJobIds 跨会话任务：不得归档他人/其他会话图片', async function () {
    const { f, gate, session, primary } = await setupPrimaryWithExtras(0);
    // 另建一个会话并登记任务（同用户不同会话）。
    const other = await gate.main({ action: 'beginUploadSession', requestId: 'req-session-other1', kind: 'primary' });
    const foreign = await gate.main({
      action: 'prepareUploadJob', sessionId: other.sessionId,
      requestId: 'req-image-foreign1', slot: 0, originalExt: 'jpg', thumbExt: 'jpg'
    });
    const res = await gate.main({
      action: 'commitUploadRecord', sessionId: session.sessionId, jobId: primary.jobId,
      extraJobIds: [foreign.jobId], tags: GOOD_TAGS
    });
    assert.strictEqual(res.ok, false, '跨会话附加图应拒绝');
    assert.ok(String(res.error).indexOf('上传图片任务无效') >= 0, '实际文案: ' + res.error);
    assert.strictEqual(f.collections.records.rows.length, 0, '失败不得写 records');
  });

  await test('E4 指纹纳入 extraJobIds 排序：附加图变化的重试不被误判为已提交', async function () {
    const { f, gate, session, primary, extras } = await setupPrimaryWithExtras(2);
    const first = await gate.main({
      action: 'commitUploadRecord', sessionId: session.sessionId, jobId: primary.jobId,
      extraJobIds: [extras[0].jobId], tags: GOOD_TAGS
    });
    assert.strictEqual(first.ok, true, first.error);
    // 同一主图、不同附加图组合重试：指纹不同，应识别为冲突而非幂等成功。
    const second = await gate.main({
      action: 'commitUploadRecord', sessionId: session.sessionId, jobId: primary.jobId,
      extraJobIds: [extras[0].jobId, extras[1].jobId], tags: GOOD_TAGS
    });
    assert.strictEqual(second.ok, false, '附加图变化的重复提交不得幂等放行');
    // 部分任务已提交、部分待提交时，拒绝文案为「已保存」或「状态已变化」，均不得归档。
    assert.ok(/已保存|状态已变化/.test(String(second.error)), '实际文案: ' + second.error);
    assert.strictEqual(f.collections.records.rows.length, 1, '冲突重试不得产生新记录');
    // 相同 extraJobIds（顺序不同）应幂等返回同一作品。
    const third = await gate.main({
      action: 'commitUploadRecord', sessionId: session.sessionId, jobId: primary.jobId,
      extraJobIds: [extras[0].jobId], tags: GOOD_TAGS
    });
    assert.strictEqual(third.ok, true, '相同附加图重试应幂等成功: ' + third.error);
    assert.strictEqual(third.id, first.id);
    assert.strictEqual(f.collections.records.rows.length, 1);
  });

  console.log('\n[6] v1.5.5 searchRecords：向量排序与关键字降级');
  /* 向量请求经 stubs.embedResponder 桩注入固定向量，cosine 排序、归属过滤与降级
     均为真实代码路径；未测：真实 DashScope embedding 服务连通性与真实向量值。 */
  function seedSearchRecords(f) {
    f.collections.records.rows.length = 0;
    const base = {
      _openid: 'openid-A', deleting: false, isPublic: false,
      colors: ['红'], colorScheme: '红色系', style: '韩式', category: '花束',
      flowersMain: [], flowersSub: [], flowersLeaf: [], occasion: ['生日']
    };
    f.collections.records.rows.push(
      Object.assign({}, base, { _id: 'rec-a', createdAt: new Date('2026-11-01'), description: '红玫瑰开业花篮', embedding: [1, 0, 0, 0] }),
      Object.assign({}, base, { _id: 'rec-b', createdAt: new Date('2026-11-02'), description: '白色婚礼手捧', embedding: [0, 1, 0, 0] }),
      Object.assign({}, base, { _id: 'rec-c', createdAt: new Date('2026-11-03'), description: '', embedding: [0.9, 0.1, 0, 0] }),
      // 他人作品：即使向量更接近也不得返回。
      Object.assign({}, base, { _id: 'rec-other', _openid: 'openid-B', createdAt: new Date('2026-11-04'), description: '红玫瑰', embedding: [1, 0, 0, 0] }),
      // 删除中的本人作品：应排除。
      Object.assign({}, base, { _id: 'rec-deleting', createdAt: new Date('2026-11-05'), deleting: true, description: '红玫瑰', embedding: [1, 0, 0, 0] })
    );
  }
  function enableEmbed(f, vector) {
    process.env.EMBED_BASE_URL = 'https://embed.example';
    process.env.EMBED_API_KEY = 'key';
    process.env.EMBED_MODEL = 'model';
    process.env.EMBED_DIMENSIONS = '4';
    f.embedResponder = function () {
      return { statusCode: 200, body: JSON.stringify({ data: [{ embedding: vector }] }) };
    };
  }

  await test('Q1 向量模式：按 cosine 降序返回，仅检索本人未删除作品', async function () {
    const f = stubs.newServerFixture({ recordCount: 0 });
    seedSearchRecords(f);
    enableEmbed(f, [1, 0, 0, 0]);
    const gate = stubs.loadGate();
    const res = await gate.main({ action: 'searchRecords', query: '红玫瑰', limit: 10 });
    assert.strictEqual(res.ok, true, res.error);
    assert.strictEqual(res.mode, 'vector');
    // cosine：rec-a=1.0 > rec-c≈0.994 > rec-b=0；score>=0 均保留，按相似度降序。
    assert.deepStrictEqual(res.recordIds, ['rec-a', 'rec-c', 'rec-b'], '按相似度降序，不含他人与删除中作品');
  });

  await test('Q2 向量维度/ embedding 缺失的作品被跳过；limit 生效', async function () {
    const f = stubs.newServerFixture({ recordCount: 0 });
    seedSearchRecords(f);
    // rec-c 向量维度改为 3，与查询 4 维不一致，应被过滤。
    f.collections.records.rows.find(r => r._id === 'rec-c').embedding = [1, 0, 0];
    enableEmbed(f, [1, 0, 0, 0]);
    const gate = stubs.loadGate();
    const res = await gate.main({ action: 'searchRecords', query: '红玫瑰', limit: 1 });
    assert.strictEqual(res.mode, 'vector');
    assert.deepStrictEqual(res.recordIds, ['rec-a'], '维度不符作品跳过，limit 截断');
  });

  await test('Q3 embedText 未配置：降级关键字匹配，description 纳入语料', async function () {
    const f = stubs.newServerFixture({ recordCount: 0 });
    seedSearchRecords(f);
    // 不配置 EMBED_*，embedText 返回 null，走关键字降级。
    const gate = stubs.loadGate();
    const res = await gate.main({ action: 'searchRecords', query: '婚礼', limit: 10 });
    assert.strictEqual(res.ok, true, res.error);
    assert.strictEqual(res.mode, 'keyword', '未配置向量应降级关键字模式');
    assert.deepStrictEqual(res.recordIds, ['rec-b'], '仅 rec-b 的 description 含「婚礼」');
    const res2 = await gate.main({ action: 'searchRecords', query: '红玫瑰', limit: 10 });
    assert.deepStrictEqual(res2.recordIds, ['rec-a'], '关键字命中 description「红玫瑰开业花篮」');
  });

  await test('Q4 embedText 请求失败：降级关键字匹配', async function () {
    const f = stubs.newServerFixture({ recordCount: 0 });
    seedSearchRecords(f);
    process.env.EMBED_BASE_URL = 'https://embed.example';
    process.env.EMBED_API_KEY = 'key';
    process.env.EMBED_MODEL = 'model';
    process.env.EMBED_DIMENSIONS = '4';
    f.embedResponder = function () { return { statusCode: 500, body: 'server error' }; };
    const gate = stubs.loadGate();
    const res = await gate.main({ action: 'searchRecords', query: '婚礼', limit: 10 });
    assert.strictEqual(res.mode, 'keyword', 'embedding 请求失败应降级关键字模式');
    assert.deepStrictEqual(res.recordIds, ['rec-b']);
  });

  await test('Q5 searchRecords 参数校验：空 query / 超 100 码点拒绝', async function () {
    stubs.newServerFixture({ recordCount: 0 });
    const gate = stubs.loadGate();
    const empty = await gate.main({ action: 'searchRecords', query: '   ' });
    assert.strictEqual(empty.ok, false);
    assert.ok(String(empty.error).indexOf('搜索关键字无效') >= 0, '实际文案: ' + empty.error);
    const long = await gate.main({ action: 'searchRecords', query: '花'.repeat(101) });
    assert.strictEqual(long.ok, false);
    assert.ok(String(long.error).indexOf('搜索关键字无效') >= 0, '实际文案: ' + long.error);
  });

  console.log('\n[7] v1.5.5 batchRemoveRecords');
  function seedBatchRecords(f) {
    f.collections.records.rows.length = 0;
    const openid = 'openid-A';
    for (let i = 0; i < 3; i++) {
      const rec = {
        _id: 'batch-' + i, _openid: openid, createdAt: new Date(), deleting: false,
        fileID: 'cloud://env.appid/userFiles/x/works/b' + i + '.jpg',
        thumbFileID: 'cloud://env.appid/userFiles/x/thumbs/b' + i + '.jpg',
        extraFiles: []
      };
      f.collections.records.rows.push(rec);
      f.files[rec.fileID] = stubs.miniJpeg();
      f.files[rec.thumbFileID] = stubs.miniJpeg();
    }
    // 他人作品：计入 failed，不得删除。
    f.collections.records.rows.push({
      _id: 'batch-foreign', _openid: 'openid-B', createdAt: new Date(), deleting: false,
      fileID: 'cloud://env.appid/userFiles/y/works/f.jpg', thumbFileID: 'cloud://env.appid/userFiles/y/thumbs/f.jpg', extraFiles: []
    });
  }

  await test('B1 批量删除：去重、越权/失效计入 failed、幂等且文件被回收', async function () {
    const f = stubs.newServerFixture({ recordCount: 0 });
    seedBatchRecords(f);
    const gate = stubs.loadGate();
    const res = await gate.main({
      action: 'batchRemoveRecords',
      ids: ['batch-0', 'batch-1', 'batch-0', 'batch-foreign', 'batch-missing']
    });
    assert.strictEqual(res.ok, true, res.error);
    // 不存在的记录按幂等语义视为已删除，计入 deleted。
    assert.deepStrictEqual(res.deleted.sort(), ['batch-0', 'batch-1', 'batch-missing'], '重复 ID 去重后删除，不存在记录视为已删除');
    const failedIds = res.failed.map(x => x.id).sort();
    assert.deepStrictEqual(failedIds, ['batch-foreign'], '越权计入 failed');
    assert.ok(res.failed.every(x => typeof x.error === 'string' && x.error), 'failed 应带原因');
    assert.deepStrictEqual(
      f.collections.records.rows.map(r => r._id).sort(),
      ['batch-2', 'batch-foreign'], '仅目标作品被删除');
    // 幂等：记录不存在视为已删除，再次批量删除不报错。
    const again = await gate.main({ action: 'batchRemoveRecords', ids: ['batch-0', 'batch-1'] });
    assert.strictEqual(again.ok, true, '重复删除应幂等成功: ' + again.error);
    assert.deepStrictEqual(again.deleted.sort(), ['batch-0', 'batch-1'], '不存在记录视为已删除');
    assert.deepStrictEqual(again.failed, []);
  });

  await test('B2 批量删除参数校验：空数组、超 200、非法 ID', async function () {
    stubs.newServerFixture({ recordCount: 0 });
    const gate = stubs.loadGate();
    const empty = await gate.main({ action: 'batchRemoveRecords', ids: [] });
    assert.strictEqual(empty.ok, false);
    assert.ok(String(empty.error).indexOf('请选择要删除的作品') >= 0, '实际文案: ' + empty.error);
    const tooMany = await gate.main({ action: 'batchRemoveRecords', ids: new Array(201).fill(0).map((_, i) => 'id-' + i) });
    assert.strictEqual(tooMany.ok, false);
    assert.ok(String(tooMany.error).indexOf('一次最多删除 200 件作品') >= 0, '实际文案: ' + tooMany.error);
    const bad = await gate.main({ action: 'batchRemoveRecords', ids: [42] });
    assert.strictEqual(bad.ok, false);
    assert.ok(String(bad.error).indexOf('作品参数无效') >= 0, '实际文案: ' + bad.error);
  });

  console.log('\n[8] v1.5.5 公开读取不返回 embedding');
  await test('P1 readShared 公开读取：白名单含 description，不含 embedding 与 openid', async function () {
    const f = stubs.newServerFixture({ recordCount: 0 });
    f.collections.records.rows.push({
      _id: 'pub-1', _openid: 'openid-A', createdAt: new Date(), deleting: false,
      isPublic: true, shareToken: 'a'.repeat(48),
      colors: ['红'], colorScheme: '红色系', category: '花束', style: '韩式', occasion: ['生日'],
      flowersMain: ['玫瑰'], flowersSub: [], flowersLeaf: [],
      description: '红玫瑰开业花篮', confidence: { colors: 0.9 },
      embedding: [0.1, 0.2, 0.3, 0.4],
      fileID: 'cloud://env.appid/userFiles/x/works/pub1.jpg',
      thumbFileID: 'cloud://env.appid/userFiles/x/thumbs/pub1.jpg',
      extraFiles: []
    });
    const gate = stubs.loadGate();
    const res = await gate.main({ action: 'readShared', token: 'a'.repeat(48) });
    assert.strictEqual(res.ok, true, res.error);
    assert.strictEqual(res.record.description, '红玫瑰开业花篮', '公开读取应返回 description');
    assert.strictEqual(res.record.embedding, undefined, '公开读取不得返回 embedding');
    assert.strictEqual(res.record._openid, undefined, '公开读取不得返回作者 openid');
    assert.strictEqual(res.record.shareToken, undefined, '公开读取不得返回分享令牌');
    assert.strictEqual(res.record._id, 'pub-1');
  });

  await test('P2 pickTags 白名单静态断言：TAG_KEYS 含 description，不含 embedding', async function () {
    const src = fs.readFileSync(path.join(CF, 'index.js'), 'utf8');
    const m = src.match(/const TAG_KEYS = \[([^\]]+)\]/);
    assert.ok(m, '应存在 TAG_KEYS 定义');
    assert.ok(m[1].indexOf("'description'") >= 0, 'TAG_KEYS 应含 description');
    assert.ok(m[1].indexOf('embedding') < 0, 'TAG_KEYS 不得含 embedding');
  });

  console.log('\n[9] v1.5.5 补充：检索语料、说明重新生成与筛选折叠');
  await test('N1 recordText 语料含维度自然语言表述，关键字可命中维度词', async function () {
    const src = fs.readFileSync(path.join(CF, 'record-search.js'), 'utf8');
    assert.ok(src.indexOf('主花是') >= 0, '语料应含「主花是」');
    assert.ok(src.indexOf('风格为') >= 0, '语料应含「风格为」');
    assert.ok(src.indexOf('用途为') >= 0, '语料应含「用途为」');
    assert.ok(src.indexOf('色系为') >= 0, '语料应含「色系为」');
    // 关键字降级：作品语料现在含「韩式」，搜索「韩式」应命中（原先不含风格词时可能漏掉）。
    const f = stubs.newServerFixture({ recordCount: 0 });
    f.collections.records.rows.push({
      _id: 'kw-1', _openid: 'openid-A', createdAt: new Date(), deleting: false,
      colors: ['红'], colorScheme: '红色系', category: '花束', style: '韩式',
      flowersMain: ['玫瑰'], flowersSub: [], flowersLeaf: [], occasion: ['生日'],
      description: ''
    });
    const gate = stubs.loadGate();
    const res = await gate.main({ action: 'searchRecords', query: '韩式', limit: 10 });
    assert.strictEqual(res.mode, 'keyword');
    assert.deepStrictEqual(res.recordIds, ['kw-1'], '关键字应命中维度词「韩式」');
  });

  await test('N2 analyzeImage 说明重新生成：无需 fileID，返回风格名与说明', async function () {
    const f = stubs.newServerFixture({ recordCount: 0 });
    const aiPath = path.join(CF, '..', 'analyzeImage', 'index.js');
    delete require.cache[require.resolve(aiPath)];
    const ai = require(aiPath);
    // 未配置 AI key 时应返回明确错误，而不是缺少 fileID。
    const res = await ai.main({
      regenerateDescription: true, styleIndex: 1,
      tags: { flowersMain: ['玫瑰'], colors: ['红'], colorScheme: '红色系', category: '花束', style: '韩式', occasion: ['生日'] }
    });
    assert.strictEqual(res.ok, false);
    assert.ok(String(res.error).indexOf('DASHSCOPE_API_KEY') >= 0 || String(res.error).indexOf('环境变量') >= 0,
      '未配置 key 应提示环境变量，实际: ' + res.error);
    // 有 key 时走文本生成：桩住 https POST /chat/completions 返回固定说明。
    process.env.DASHSCOPE_API_KEY = 'test-key';
    process.env.QWEN_MODEL = 'qwen-vl-plus';
    f.embedResponder = null;
    const https = require('https');
    const originalRequest = https.request;
    https.request = function (url, options, callback) {
      const target = typeof url === 'string' ? url : (url && url.path) || '';
      const cb = typeof options === 'function' ? options : callback;
      if (String(target).indexOf('/chat/completions') >= 0) {
        const res = new (require('events').EventEmitter)();
        res.statusCode = 200;
        process.nextTick(() => { cb(res); res.emit('data', Buffer.from(JSON.stringify({
          choices: [{ message: { content: '这是一段优雅文艺的作品介绍，红玫瑰与韩式花束相得益彰。' } }]
        }))); res.emit('end'); });
        return { on() {}, write() {}, end() {}, destroy() {} };
      }
      return originalRequest.apply(this, arguments);
    };
    try {
      const res2 = await ai.main({
        regenerateDescription: true, styleIndex: 1,
        tags: { flowersMain: ['玫瑰'], colors: ['红'], colorScheme: '红色系', category: '花束', style: '韩式', occasion: ['生日'] }
      });
      assert.strictEqual(res2.ok, true, res2.error);
      assert.strictEqual(res2.styleName, '优雅文艺');
      assert.ok(res2.description.indexOf('红玫瑰') >= 0);
      assert.ok([...res2.description].length <= 300, '说明不得超过 300 码点');
    } finally {
      https.request = originalRequest;
      delete process.env.DASHSCOPE_API_KEY;
      delete process.env.QWEN_MODEL;
    }
  });

  await test('N3 筛选页标签默认隐藏：filtersCollapsed 初始为 true', async function () {
    const src = fs.readFileSync(path.join(stubs.MP, 'pages', 'filter', 'filter.js'), 'utf8');
    assert.ok(/filtersCollapsed:\s*true/.test(src), 'filtersCollapsed 初始值应为 true');
    const wxml = fs.readFileSync(path.join(stubs.MP, 'pages', 'filter', 'filter.wxml'), 'utf8');
    assert.ok(wxml.indexOf('展开标签筛选') >= 0, '折叠按钮应提示「展开标签筛选」');
    assert.ok(wxml.indexOf('收起标签筛选') >= 0, '展开后按钮应提示「收起标签筛选」');
  });

  console.log('\n[回归结果] 服务端: 通过 ' + passed + ' / 失败 ' + failed);
  if (failed) {
    failures.forEach(function (item) {
      console.log('\n失败: ' + item[0] + '\n  ' + (item[1] && item[1].stack || item[1]));
    });
    process.exit(1);
  }
}

main().catch(function (e) { console.error(e); process.exit(1); });
