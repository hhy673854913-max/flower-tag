'use strict';
/* 微信模拟器核心链路专项测试。所有云端写接口均为内存桩，不触碰真实数据。 */
const assert = require('assert');
const automator = require('miniprogram-automator');

const WS = 'ws://127.0.0.1:9420';
const SCOPE = 'c0de0000000000000000000000000000000000000000000000000000000000ab';
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

const MOCK = function (scope) {
  const state = {
    calls: [], uploads: [], toasts: [], modals: [], committed: false, closed: false,
    shareToken: '', updates: [], tags: null
  };
  wx.__core = state;
  const status = {
    ok: true, activated: true, isAdmin: false, role: 'florist', name: '核心流程测试',
    cleanupPending: false, canUpload: true, canShare: true, uploadScope: scope,
    filePrefix: 'userFiles/core-e2e/', onboardingEligible: false,
    notices: { newUser: null, pending: null, everyEntry: null, firstEntry: null }
  };
  const initialTags = {
    colors: ['粉'], colorScheme: '粉色系', flowersMain: ['玫瑰'], flowersSub: [],
    flowersLeaf: [], category: '花束', style: '清新', occasion: ['日常花礼'],
    confidence: { colors: 0.9, colorScheme: 0.9, category: 0.9, style: 0.9, occasion: 0.9, flowers: 0.9 }
  };
  function record() {
    return {
      _id: 'r-core', _openid: 'openid-core-e2e', createdAt: 1700000000000,
      fileID: 'cloud://e2e/works/core.jpg', thumbFileID: 'cloud://e2e/thumbs/core.jpg',
      colors: state.tags ? state.tags.colors : initialTags.colors,
      colorScheme: state.tags ? state.tags.colorScheme : initialTags.colorScheme,
      flowersMain: state.tags ? state.tags.flowersMain : initialTags.flowersMain,
      flowersSub: state.tags ? state.tags.flowersSub : initialTags.flowersSub,
      flowersLeaf: state.tags ? state.tags.flowersLeaf : initialTags.flowersLeaf,
      category: state.tags ? state.tags.category : initialTags.category,
      style: state.tags ? state.tags.style : initialTags.style,
      occasion: state.tags ? state.tags.occasion : initialTags.occasion,
      extraFiles: [], deleting: false, isPublic: !!state.shareToken, shareToken: state.shareToken
    };
  }
  function urls(original) {
    return {
      'cloud://e2e/thumbs/core.jpg': original ? '' : 'https://example.invalid/core-thumb.jpg',
      'cloud://e2e/works/core.jpg': 'https://example.invalid/core-original.jpg'
    };
  }
  function respond(name, data) {
    const action = data.action || '';
    state.calls.push({ name, action });
    if (name === 'imgSecCheck') return { ok: true };
    if (name === 'analyzeImage') return { ok: true, tags: JSON.parse(JSON.stringify(initialTags)) };
    if (action === 'status') return status;
    if (action === 'getRecordPage') {
      const records = state.committed ? [record()] : [];
      return { ok: true, status, records, urls: state.committed ? urls(false) : {}, hasMore: false,
        nextSkip: records.length, expiresAt: Date.now() + 3600000 };
    }
    if (action === 'countRecords') return { ok: true, total: state.committed ? 1 : 0 };
    if (action === 'getRecord') return { ok: true, record: record() };
    if (action === 'getOwnFileUrls') return { ok: true, urls: urls(true), expiresAt: Date.now() + 3600000 };
    if (action === 'beginUploadSession') return { ok: true, sessionId: 'session-core-e2e', expiresAt: Date.now() + 3600000 };
    if (action === 'prepareUploadJob') return {
      ok: true, jobId: 'job-core-e2e', fileID: 'cloud://e2e/works/core.jpg',
      thumbFileID: 'cloud://e2e/thumbs/core.jpg', cloudPath: 'e2e/works/core.jpg',
      thumbCloudPath: 'e2e/thumbs/core.jpg'
    };
    if (action === 'commitUploadRecord') {
      state.committed = true;
      state.tags = JSON.parse(JSON.stringify(data.tags));
      return { ok: true, id: 'r-core', state: 'committed' };
    }
    if (action === 'readUploadSession') return {
      ok: true, state: state.closed ? 'closed' : 'open', expired: false, expiresAt: Date.now() + 3600000,
      jobs: [{ jobId: 'job-core-e2e', state: state.committed ? 'committed' : 'pending' }]
    };
    if (action === 'closeUploadSession') {
      state.closed = true;
      return { ok: true, state: 'closed', jobs: [{ jobId: 'job-core-e2e', state: state.committed ? 'committed' : 'cleaned' }] };
    }
    if (action === 'updateRecord') {
      state.updates.push(JSON.parse(JSON.stringify(data.tags)));
      state.tags = Object.assign({}, state.tags, data.tags);
      return { ok: true };
    }
    if (action === 'shareRecord') {
      state.shareToken = data.enabled ? 'single-core-e2e' : '';
      return { ok: true, shareToken: state.shareToken };
    }
    if (action === 'readShared') return { ok: true, record: record(), name: '核心流程测试', urls: urls(false) };
    if (action === 'readPortfolioShare') return {
      ok: true, name: '核心流程测试', title: '测试作品集', description: '只读访客流程',
      mode: 'all', total: 1, records: [Object.assign(record(), { thumbnailUrl: 'https://example.invalid/core-thumb.jpg' })],
      hasMore: false, nextCursor: ''
    };
    if (action === 'readPortfolioRecord') return { ok: true, record: record(), name: '核心流程测试', urls: urls(false) };
    return { ok: false, error: '核心专项未覆盖：' + name + '/' + action };
  }
  wx.cloud.callFunction = function (params) {
    return Promise.resolve().then(() => ({ result: respond(params.name, params.data || {}) }));
  };
  wx.chooseMedia = function () {
    return Promise.resolve({ tempFiles: [{ tempFilePath: 'https://example.invalid/core.jpg', size: 10240 }] });
  };
  wx.getImageInfo = function (options) {
    setTimeout(() => options.success({ width: 800, height: 600, path: options.src }), 0);
  };
  wx.compressImage = function (options) {
    setTimeout(() => options.success({ tempFilePath: 'https://example.invalid/core-thumb.jpg' }), 0);
  };
  wx.cloud.uploadFile = function (options) {
    let progress;
    const task = { onProgressUpdate(fn) { progress = fn; }, abort() {} };
    state.uploads.push({ cloudPath: options.cloudPath, filePath: options.filePath });
    setTimeout(() => { if (progress) progress({ progress: 50 }); }, 10);
    setTimeout(() => options.success({
      fileID: options.cloudPath.indexOf('/thumbs/') >= 0 ? 'cloud://e2e/thumbs/core.jpg' : 'cloud://e2e/works/core.jpg'
    }), 25);
    return task;
  };
  wx.previewImage = function () { return Promise.resolve({}); };
  wx.pageScrollTo = function () {};
  wx.showToast = function (options) { state.toasts.push(options && options.title || ''); };
  wx.showLoading = function () {};
  wx.hideLoading = function () {};
  wx.showModal = function (options) {
    state.modals.push(options.title || '');
    setTimeout(() => {
      options.success && options.success({ confirm: true, cancel: false, content: '' });
      options.complete && options.complete();
    }, 0);
  };
};

async function resetEntry(mp) {
  await mp.evaluate(function () {
    const app = getApp();
    const options = { scene: 1001, path: 'pages/index/index', query: {} };
    app.onHide();
    app.globalData.accessStatus = null;
    app.globalData.accessStatusTime = 0;
    app.onLaunch(options);
    app.onShow(options);
  });
}

async function waitFor(fn, message, timeout = 8000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    try {
      last = await fn();
      if (last) return last;
    } catch (_) {}
    await sleep(100);
  }
  throw new Error(message + (last === undefined ? '' : '；最后值：' + JSON.stringify(last)));
}

async function tapByText(elements, text) {
  const list = await elements;
  const texts = [];
  for (const element of list) {
    const value = (await element.text()).trim();
    texts.push(value);
    if (value === text) { await element.tap(); return; }
  }
  throw new Error('未找到按钮：' + text + '；可见文本：' + JSON.stringify(texts));
}

async function main() {
  const mp = await automator.connect({ wsEndpoint: WS });
  const exceptions = [];
  mp.on('exception', error => exceptions.push(error && error.message || String(error)));
  // 先卸载上一轮可能遗留的确认页，确保旧上传会话在替换桩之前完成收尾。
  await mp.reLaunch('/pages/index/index');
  await sleep(600);
  await mp.evaluate(MOCK, SCOPE);
  await resetEntry(mp);

  let page = await mp.reLaunch('/pages/upload/upload');
  await waitFor(async () => (await page.data()).accessState === 'active', '上传页应进入已开通状态');
  await (await page.$('.pick-btn')).tap();
  await waitFor(async () => {
    const d = await page.data();
    return !d.running && d.doneCount === 1 && d.failCount === 0 && d;
  }, '选图后应完成原图、缩略图、安检和 AI 打标');
  let data = await page.data();
  assert.strictEqual(data.items[0].status, 'done');
  let state = await mp.evaluate(() => wx.__core);
  assert.strictEqual(state.uploads.length, 2, '应分别上传原图和缩略图');
  assert(state.calls.some(c => c.name === 'imgSecCheck'));
  assert(state.calls.some(c => c.name === 'analyzeImage'));
  console.log('CORE 1 PASS 选图 → 双图上传 → 安全检测 → AI 打标');

  await (await page.$('#goConfirmBtn')).tap();
  page = await waitFor(async () => {
    const current = await mp.currentPage();
    return current.path === 'pages/confirm/confirm' && current;
  }, '应进入标签确认页');
  await waitFor(async () => (await page.data()).cur, '确认页应载入当前作品');
  await waitFor(async () => (await page.$$('.chip')).length > 0, '确认页标签应完成渲染');
  await tapByText(page.$$('.chip'), '韩式');
  data = await page.data();
  assert.strictEqual(data.cur.tags.style, '韩式', '标签点选应更新编辑副本');
  await page.callMethod('saveAll');
  page = await waitFor(async () => {
    const current = await mp.currentPage();
    return current.path === 'pages/index/index' && current;
  }, '保存后应返回作品墙', 20000);
  state = await mp.evaluate(() => wx.__core);
  assert(state.committed && state.closed, '保存应提交记录并关闭上传会话');
  assert.strictEqual(state.tags.style, '韩式', '确认页修改应进入提交参数');
  console.log('CORE 2 PASS 标签编辑 → 全部保存 → 会话关闭 → 返回作品墙');

  await waitFor(async () => (await page.data()).list.length === 1, '作品墙应显示新保存作品');
  page = await mp.reLaunch('/pages/detail/detail?id=r-core');
  await waitFor(async () => (await page.data()).record, '详情应加载新作品');
  await tapByText(page.$$('.act'), '编辑标签');
  await tapByText(page.$$('.chip'), '欧式古典');
  await tapByText(page.$$('.act'), '保存修改');
  await waitFor(async () => (await mp.evaluate(() => wx.__core.updates)).length === 1, '详情编辑应提交修改');
  state = await mp.evaluate(() => wx.__core);
  assert.strictEqual(state.updates[0].style, '欧式古典');
  assert.strictEqual((await page.data()).editing, false);
  console.log('CORE 3 PASS 作品墙 → 详情编辑 → 保存修改');

  await tapByText(page.$$('.share-panel .btn-ghost'), '开启单件分享');
  await waitFor(async () => !!(await page.data()).shareToken, '开启分享后应显示分享入口');
  const card = await page.callMethod('onShareAppMessage');
  assert(card.path.indexOf('shareToken=single-core-e2e') >= 0);
  console.log('CORE 4 PASS 开启单件分享 → 分享卡片路径');

  page = await mp.reLaunch('/pages/detail/detail?id=r-core&shareToken=single-core-e2e');
  await waitFor(async () => (await page.data()).record, '单件访客页应加载');
  data = await page.data();
  assert(data.shared && !data.canManage && !data.loadError, '单件访客必须只读且无加载错误');
  assert(!(await page.$('.share-panel')), '访客不应看到管理分享面板');
  const guestCard = await page.callMethod('onShareAppMessage');
  assert.strictEqual(guestCard.path, '/pages/index/index', '访客不能继续转发管理分享');
  console.log('CORE 5 PASS 单件访客只读与权限隔离');

  page = await mp.reLaunch('/pages/portfolio-share/portfolio-share?portfolioToken=portfolio-core-e2e');
  await waitFor(async () => (await page.data()).valid, '作品集访客页应加载');
  data = await page.data();
  assert.strictEqual(data.records.length, 1);
  assert.strictEqual(data.title, '测试作品集');
  await (await page.$('.work-card')).tap();
  page = await waitFor(async () => {
    const current = await mp.currentPage();
    return current.path === 'pages/detail/detail' && current;
  }, '作品集作品应可进入只读详情');
  await waitFor(async () => (await page.data()).record, '作品集详情应加载');
  data = await page.data();
  assert(data.shared && data.portfolio && !data.canManage && !data.loadError);
  console.log('CORE 6 PASS 作品集访客 → 作品只读详情');

  assert.deepStrictEqual(exceptions, [], '核心链路不应产生运行时异常');
  console.log('CORE_FLOW_PROBE PASS（全部为模拟器内存桩，未写真实云端）');
  process.exit(0);
}

main().catch(error => {
  console.error('CORE_FLOW_PROBE FAIL', error && error.stack || error);
  process.exit(1);
});
