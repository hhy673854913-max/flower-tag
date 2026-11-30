'use strict';
const assert = require('assert');
const automator = require('miniprogram-automator');
const { sleep } = require('../scripts/e2e/run.js');

const SCOPE = 'e2e00000000000000000000000000000000000000000000000000000000000ab';
const MOCK = function (scope) {
  const status = {
    ok: true, activated: false, isAdmin: false, role: 'other', name: '',
    cleanupPending: false, canUpload: false, canShare: false,
    uploadScope: scope, filePrefix: '', onboardingEligible: true,
    notices: {
      newUser: { title: '欢迎来到花艺图库', body: ['首次进入专项测试', '开通后可以上传和整理作品。'] },
      pending: { title: '开通花艺师身份', body: ['到「我的」填写名字和校验码。'] },
      everyEntry: null, firstEntry: null
    }
  };
  wx.__newUserCalls = [];
  wx.__welcomeReads = [];
  const originalGetStorage = wx.getStorageSync;
  wx.getStorageSync = function (key) {
    const value = originalGetStorage.call(wx, key);
    if (String(key).indexOf('welcome:v1:') === 0) wx.__welcomeReads.push({ key, value });
    return value;
  };
  wx.cloud.callFunction = function (params) {
    wx.__newUserCalls.push(params.data.action);
    const action = params.data.action;
    if (action === 'status') return Promise.resolve({ result: status });
    if (action === 'getRecordPage') return Promise.resolve({ result: {
      ok: true, status, records: [], urls: {}, expiresAt: {}, hasMore: false,
      nextSkip: params.data.skip || 0
    } });
    if (action === 'countRecords') return Promise.resolve({ result: { ok: true, total: 0 } });
    return Promise.resolve({ result: { ok: false, error: '专项测试未覆盖：' + action } });
  };
};

async function resetEntry(mp, clearWelcome = false) {
  await mp.evaluate(function (scope, clearSeen) {
    const app = getApp();
    const options = { scene: 1001, path: 'pages/index/index', query: {} };
    app.onHide();
    app.globalData.accessStatus = null;
    app.globalData.accessStatusTime = 0;
    app.onLaunch(options);
    app.onShow(options);
    if (clearSeen) {
      wx.removeStorageSync('welcome:v1:' + encodeURIComponent(app.globalData.envId) + ':' + scope);
    }
  }, SCOPE, clearWelcome);
}

async function main() {
  const mp = await automator.connect({ wsEndpoint: 'ws://127.0.0.1:9420' });
  const exceptions = [];
  mp.on('exception', error => exceptions.push(error && error.message || String(error)));
  await mp.evaluate(MOCK, SCOPE);
  await resetEntry(mp, true);
  let page = await mp.reLaunch('/pages/index/index');
  await sleep(1800);
  let data = await page.data();
  console.log('FIRST_LOAD', JSON.stringify({
    path: page.path, error: data.error, initialized: data.initialized,
    loading: data.loading, checking: data.checking, allowed: data.allowed,
    calls: await mp.evaluate(() => wx.__newUserCalls)
  }));
  assert.strictEqual(data.error, '', '首次加载不应要求手动重试');
  assert.strictEqual(data.initialized, true, '首次空状态应完成初始化');
  assert.strictEqual(data.allowed, false);
  console.log('NOTICE_STATE', JSON.stringify(await mp.evaluate(function (scope) {
    const app = getApp();
    const current = getCurrentPages()[getCurrentPages().length - 1];
    const component = current && current.selectComponent('#welcome-guide');
    const key = 'welcome:v1:' + encodeURIComponent(app.globalData.envId) + ':' + scope;
    return {
      status: app.globalData.accessStatus,
      seen: wx.getStorageSync(key),
      reads: wx.__welcomeReads,
      route: current && current.route,
      component: component && component.data
    };
  }, SCOPE)));
  let guide = await page.$('welcome-guide');
  let mask = guide && await guide.$('.welcome-mask');
  assert(mask, '首次进入应显示新用户欢迎弹窗');
  const title = await (await guide.$('.welcome-title')).text();
  assert.strictEqual(title, '欢迎来到花艺图库');
  const secondary = await guide.$('.welcome-secondary');
  assert.strictEqual(await secondary.text(), '先看看');
  await secondary.tap();
  await sleep(500);
  guide = await page.$('welcome-guide');
  mask = guide && await guide.$('.welcome-mask');
  assert(!mask, '先看看应关闭弹窗');
  const emptyAction = await page.$('.empty-action');
  assert(emptyAction, '关闭弹窗后应可看到去开通入口');

  await resetEntry(mp);
  // 同一设备已看过欢迎时，新的普通进入显示待开通提醒。
  page = await mp.reLaunch('/pages/index/index');
  await sleep(1500);
  guide = await page.$('welcome-guide');
  const pendingTitle = guide && await guide.$('.welcome-title');
  assert(pendingTitle, '第二次普通进入应显示待开通提醒');
  assert.strictEqual(await pendingTitle.text(), '开通花艺师身份');
  await (await guide.$('.welcome-primary')).tap();
  await sleep(1500);
  page = await mp.currentPage();
  data = await page.data();
  console.log('ACTIVATE', JSON.stringify({
    path: page.path, accessError: data.accessError, accessLoading: data.accessLoading,
    activated: data.activated
  }));
  assert.strictEqual(page.path, 'pages/my/my', '去开通应真实切换到我的页面');
  assert.strictEqual(data.accessError, '', '我的页面账号状态应加载成功');
  assert.strictEqual(data.accessLoading, false);
  assert(await page.$('#activation-area'), '开通表单应可见');
  assert.deepStrictEqual(exceptions, [], '运行时不应有异常');
  console.log('NEW_USER_PROBE PASS');
  process.exit(0);
}

main().catch(error => { console.error('NEW_USER_PROBE FAIL', error && error.stack || error); process.exit(1); });
