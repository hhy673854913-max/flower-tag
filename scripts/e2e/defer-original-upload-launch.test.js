'use strict';
/* 使用 miniprogram-automator launch 方式启动并测试 */
const path = require('path');
const fs = require('fs');
const assert = require('assert');
const automator = require('miniprogram-automator');

const ROOT = path.resolve(__dirname, '..', '..');
const SHOT_DIR = path.join(ROOT, '.screenshots', 'e2e-launch');
const sleep = ms => new Promise(r => { setTimeout(r, ms); });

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

async function shot(mp, name) {
  try { await mp.screenshot({ path: path.join(SHOT_DIR, name + '.png') }); }
  catch (e) { console.log('  (截图失败: ' + name + ' :: ' + e.message + ')'); }
}

const MOCK_FN = function () {
  const e2e = { calls: [], uploads: [], imgSecCheckPhases: [] };
  wx.__e2e = e2e;
  function status(active) {
    return {
      ok: true, activated: active, isAdmin: false, role: active ? 'florist' : 'other',
      name: 'E2E', cleanupPending: false, canUpload: active, canShare: active,
      uploadScope: 'e2e0000000000000000000000000000000000000000000000000000000000ab',
      filePrefix: 'userFiles/e2e/',
      notices: { newUser: null, pending: null, everyEntry: null, firstEntry: null },
      onboardingEligible: false
    };
  }
  wx.cloud.callFunction = function (params) {
    const data = params.data || {};
    e2e.calls.push(data.action);
    if (data.action === 'status') return Promise.resolve({ result: status(true) });
    if (data.action === 'beginUploadSession') {
      return Promise.resolve({ result: { ok: true, sessionId: 's'.repeat(64), expiresAt: Date.now() + 86400000 } });
    }
    if (data.action === 'prepareUploadJob') {
      const jobId = 'j' + String(e2e.calls.filter(c => c === 'prepareUploadJob').length).padStart(63, '0');
      return Promise.resolve({
        result: {
          ok: true, jobId,
          cloudPath: 'works/uploads/s/' + jobId + '.jpg',
          thumbCloudPath: 'thumbs/uploads/s/' + jobId + '.jpg',
          fileID: 'cloud://e2e/works/uploads/s/' + jobId + '.jpg',
          thumbFileID: 'cloud://e2e/thumbs/uploads/s/' + jobId + '.jpg'
        }
      });
    }
    if (data.action === 'imgSecCheck') {
      e2e.imgSecCheckPhases.push({ fileID: data.fileID, phase: data.phase });
      return Promise.resolve({ result: { ok: true } });
    }
    if (data.action === 'analyzeImage') {
      return Promise.resolve({
        result: {
          ok: true,
          tags: {
            colors: ['红'], colorScheme: '红色系', category: '花束', style: '清新',
            occasion: ['日常花礼'], flowersMain: ['玫瑰'], flowersSub: [], flowersLeaf: [],
            confidence: { colors: 0.9 }
          }
        }
      });
    }
    if (data.action === 'commitUploadRecord') {
      return Promise.resolve({ result: { ok: true, id: 'r' + Date.now(), committed: true } });
    }
    if (data.action === 'readUploadSession') {
      return Promise.resolve({
        result: {
          ok: true, sessionId: data.sessionId, state: 'open',
          expiresAt: Date.now() + 86400000, expired: false,
          jobs: [{ jobId: data.jobId || 'j' + '0'.repeat(63), state: 'pending', recordId: '', commitFingerprint: '' }]
        }
      });
    }
    return Promise.resolve({ result: { ok: false, error: 'E2E 未覆盖动作: ' + data.action } });
  };
  wx.cloud.uploadFile = function (opts) {
    e2e.uploads.push({ cloudPath: opts.cloudPath, filePath: opts.filePath });
    if (opts.success) opts.success({ fileID: 'cloud://e2e/' + opts.cloudPath });
    return { onProgressUpdate: function () {}, abort: function () {} };
  };
};

async function main() {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  console.log('使用 automator.launch 启动开发者工具...');
  let mp = null;
  try {
    mp = await automator.launch({
      cliPath: 'C:\\Program Files (x86)\\Tencent\\微信web开发者工具\\cli.bat',
      projectPath: ROOT,
      timeout: 60000,
      port: 9420
    });
    console.log('启动成功');
  } catch (e) {
    console.error('启动失败:', e.message);
    process.exit(1);
  }

  await mp.evaluate(MOCK_FN);

  await test('U1 上传页：步骤精简为 3 步', async () => {
    const page = await mp.reLaunch('/pages/upload/upload');
    await sleep(1500);
    const wxml = await page.wxml();
    assert(wxml.includes('/ 3'), '步骤应为 / 3');
    assert(!wxml.includes('正在保存原图'), '不应再显示「正在保存原图」');
    await shot(mp, 'u1-upload-page');
  });

  await test('U2 上传页：仅上传缩略图并触发 thumb 审核', async () => {
    const page = await mp.reLaunch('/pages/upload/upload');
    await sleep(1200);
    await mp.evaluate(() => {
      const pages = getCurrentPages();
      const page = pages[pages.length - 1];
      page.setData({
        items: [{ tempPath: 'http://tmp/1.jpg', status: 'pending', error: '', tags: null }],
        running: false
      });
      page._flow = { alive: () => true, checkpoint: async () => {}, prepare: async () => ({ jobId: 'j' + '0'.repeat(63), fileID: 'cloud://e2e/works/uploads/s/j.jpg', thumbFileID: 'cloud://e2e/thumbs/uploads/s/j.jpg' }), sessionId: 's'.repeat(64), systemCall: fn => fn(), cancel: async () => {}, transfer: () => {}, show: () => {}, hide: () => {}, unload: () => {} };
      page.processAll();
    });
    await sleep(2000);
    const e2e = await mp.evaluate(() => wx.__e2e);
    const thumbUploads = e2e.uploads.filter(u => u.cloudPath.includes('/thumbs/'));
    const origUploads = e2e.uploads.filter(u => u.cloudPath.includes('/works/uploads/'));
    assert(thumbUploads.length >= 1, '应上传缩略图');
    assert(origUploads.length === 0, '上传页不应上传原图');
    const thumbChecks = e2e.imgSecCheckPhases.filter(p => p.phase === 'thumb');
    assert(thumbChecks.length >= 1, '应触发 thumb 阶段审核');
    await shot(mp, 'u2-thumb-only');
  });

  await test('U3 确认页：保存时上传原图并触发 original 审核', async () => {
    await mp.evaluate(() => {
      const app = getApp();
      app.globalData.pendingList = [{
        sessionId: 's'.repeat(64),
        jobId: 'j' + '0'.repeat(63),
        job: { jobId: 'j' + '0'.repeat(63), fileID: 'cloud://e2e/works/uploads/s/j.jpg', thumbFileID: 'cloud://e2e/thumbs/uploads/s/j.jpg' },
        fileID: '',
        thumbFileID: 'cloud://e2e/thumbs/uploads/s/j.jpg',
        tempPath: 'http://tmp/1.jpg',
        tags: { colors: ['红'], colorScheme: '红色系', category: '花束', style: '清新', occasion: [], flowersMain: ['玫瑰'], flowersSub: [], flowersLeaf: [] }
      }];
      app.globalData.pendingUpload = {
        controller: { alive: () => true, checkpoint: async () => {}, cancel: async () => {}, transfer: () => {}, show: () => {}, hide: () => {}, unload: () => {}, abandon: async () => ({ state: 'abandoned' }) }
      };
    });
    const page = await mp.reLaunch('/pages/confirm/confirm');
    await sleep(1500);
    await shot(mp, 'u3-confirm-before-save');
    await page.callMethod('saveCurrent');
    await sleep(2500);
    const e2e = await mp.evaluate(() => wx.__e2e);
    const origUploads = e2e.uploads.filter(u => u.cloudPath.includes('/works/uploads/'));
    assert(origUploads.length >= 1, '保存时应上传原图');
    const origChecks = e2e.imgSecCheckPhases.filter(p => p.phase === 'original');
    assert(origChecks.length >= 1, '保存时应触发 original 阶段审核');
    const commits = e2e.calls.filter(c => c === 'commitUploadRecord');
    assert(commits.length >= 1, '保存时应调用 commitUploadRecord');
    await shot(mp, 'u3-confirm-after-save');
  });

  console.log('\n[E2E 结果] 通过 ' + passed + ' / 失败 ' + failed);
  if (failures.length) {
    failures.forEach(item => {
      console.log('\n失败: ' + item[0] + '\n  ' + (item[1] && item[1].message));
    });
  }
  console.log('\n截图目录: ' + SHOT_DIR);
  await mp.close();
  process.exit(failed ? 1 : 0);
}

main().catch(e => { console.error(e); process.exit(1); });
