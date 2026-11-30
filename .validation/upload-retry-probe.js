'use strict';
/* 复现新用户首次状态请求被并发数据更新打断；全部云端响应为内存桩。 */
const assert = require('assert');
const automator = require('miniprogram-automator');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const SCOPE = 'e2e00000000000000000000000000000000000000000000000000000000000ab';
const MOCK = function (scope) {
  const status = {
    ok: true, activated: false, isAdmin: false, role: 'other', name: '',
    cleanupPending: false, canUpload: false, canShare: false, uploadScope: scope,
    filePrefix: '', onboardingEligible: false,
    notices: { newUser: null, pending: null, everyEntry: null, firstEntry: null }
  };
  wx.__retryProbe = { statusCalls: 0 };
  wx.cloud.callFunction = function (params) {
    if (params.data.action !== 'status') return Promise.resolve({ result: { ok: true } });
    wx.__retryProbe.statusCalls += 1;
    if (wx.__retryProbe.statusCalls > 1) return Promise.resolve({ result: status });
    return new Promise(resolve => {
      setTimeout(() => {
        // 模拟首个请求在途时，开通或其他数据更新已经改变本地会话代次。
        const data = getApp().globalData;
        data.dbUpdateTime = (Number(data.dbUpdateTime) || Date.now()) + 1;
        resolve({ result: status });
      }, 150);
    });
  };
};

async function main() {
  const mp = await automator.connect({ wsEndpoint: 'ws://127.0.0.1:9420' });
  const exceptions = [];
  mp.on('exception', error => exceptions.push(error && error.message || String(error)));
  await mp.evaluate(MOCK, SCOPE);
  await mp.evaluate(function () {
    const app = getApp();
    const options = { scene: 1001, path: 'pages/upload/upload', query: {} };
    app.onHide();
    app.globalData.accessStatus = null;
    app.globalData.accessStatusTime = 0;
    app.onLaunch(options);
    app.onShow(options);
  });
  const page = await mp.reLaunch('/pages/upload/upload');
  const deadline = Date.now() + 10000;
  let data;
  while (Date.now() < deadline) {
    data = await page.data();
    if (data.accessState === 'locked' || data.accessState === 'error') break;
    await sleep(100);
  }
  const probe = await mp.evaluate(() => wx.__retryProbe);
  console.log('UPLOAD_RETRY_STATE', JSON.stringify({ data, probe }));
  assert.strictEqual(data.accessState, 'locked', '首次检查应自动恢复并显示未开通上传锁定态');
  assert.strictEqual(data.accessMessage, '', '不应向新用户展示内部会话冲突');
  assert.strictEqual(probe.statusCalls, 2, '应只自动重试一次');
  assert(await page.$('.open-action'), '恢复后应直接显示前往我的空间入口');
  assert.deepStrictEqual(exceptions, []);
  console.log('UPLOAD_RETRY_PROBE PASS');
  process.exit(0);
}

main().catch(error => {
  console.error('UPLOAD_RETRY_PROBE FAIL', error && error.stack || error);
  process.exit(1);
});
