'use strict';
/* 回归共用桩：SDK 拦截 + 云数据库模拟 + 静态加载器。 */
const path = require('path');
const crypto = require('crypto');
const Module = require('module');

const ROOT = path.resolve(__dirname, '..', '..');
const MP = path.join(ROOT, 'miniprogram');

let srv = null;

/* 最小合法 JPEG（2x2 红色像素，由 jimp 生成并可被 jimp/image-size 桩解析），
   供服务端回归预置 srv.files，确保 imgSecCheck 的 sizeOf/Jimp 处理真实字节。 */
const MINI_JPEG_BASE64 = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wCEAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSgBBwcHCggKEwoKEygaFhooKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKP/AABEIAAIAAgMBEQACEQEDEQH/xAGiAAABBQEBAQEBAQAAAAAAAAAAAQIDBAUGBwgJCgsQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+gEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoLEQACAQIEBAMEBwUEBAABAncAAQIDEQQFITEGEkFRB2FxEyIygQgUQpGhscEJIzNS8BVictEKFiQ04SXxFxgZGiYnKCkqNTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqCg4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2dri4+Tl5ufo6ery8/T19vf4+fr/2gAMAwEAAhEDEQA/APOq+OP6RP8A/9k=';
function miniJpeg() { return Buffer.from(MINI_JPEG_BASE64, 'base64'); }

/* 服务端文件存储：fileID -> Buffer。srv.files 可由测试预置或经 uploadFile 写入。 */
function storedFiles() { return srv && srv.files ? srv.files : {}; }

/* image-size 最小桩：按 JPG/PNG 头解析真实字节宽高，回归环境未安装 image-size。 */
function sizeOfStub(buf) {
  if (buf && buf.length > 4 && buf[0] === 0xFF && buf[1] === 0xD8) {
    let off = 2;
    while (off + 9 < buf.length) {
      if (buf[off] !== 0xFF) { off += 1; continue; }
      const marker = buf[off + 1];
      if (marker >= 0xC0 && marker <= 0xCF && marker !== 0xC4 && marker !== 0xC8 && marker !== 0xCC) {
        return { type: 'jpg', width: buf.readUInt16BE(off + 7), height: buf.readUInt16BE(off + 5) };
      }
      off += 2 + buf.readUInt16BE(off + 2);
    }
    return { type: 'jpg' };
  }
  if (buf && buf.length > 24 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) {
    return { type: 'png', width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  return { type: undefined };
}

const cloudSdkStub = {
  DYNAMIC_CURRENT_ENV: Symbol('DYNAMIC_CURRENT_ENV'),
  init() {},
  database: () => srv.db,
  getWXContext: () => ({ OPENID: srv.openid }),
  getTempFileURL: async function (params) {
    if (srv && srv.log) (srv.log.signs || (srv.log.signs = [])).push(JSON.parse(JSON.stringify(params)));
    return {
      fileList: (params.fileList || []).map(function (id) {
        return { fileID: id, status: 0, tempFileURL: 'https://signed.example/' + encodeURIComponent(id) };
      })
    };
  },
  deleteFile: async function (params) {
    return { fileList: (params.fileList || []).map(function (id) { return { fileID: id, status: 0 }; }) };
  },
  downloadFile: async function (params) {
    const id = params && params.fileID;
    return { fileContent: storedFiles()[id] };
  },
  uploadFile: async function (params) {
    const fileID = 'cloud://env.appid/' + params.cloudPath;
    storedFiles()[fileID] = params.fileContent;
    return { fileID: fileID };
  },
  openapi: {
    security: {
      msgSecCheck: async function () { return { errCode: 0, result: { suggest: 'pass' } }; },
      // 默认通过；测试可将 srv.imgSecCheckResult 覆盖为 { errCode: 87014 } 模拟违规。
      imgSecCheck: async function () {
        return (srv && srv.imgSecCheckResult) || { errCode: 0 };
      }
    }
  }
};

const nodeSdkStub = {
  init: function () {
    return {
      // 回显真实 cloudPath 的 fileId，满足 upload-jobs 对登记返回值的校验。
      getUploadMetadata: async function (params) {
        return { data: { fileId: 'cloud://env.appid/' + (params && params.cloudPath || '') } };
      },
      // 预约态 fileID 的下载已切到 node-sdk（503003 修复），与 cloud stub 读同一存储。
      downloadFile: async function (params) {
        const id = params && params.fileID;
        return { fileContent: storedFiles()[id] };
      }
    };
  }
};

/* https 最小桩：
   - upload-jobs.verifyFiles 的 HEAD 探测：对签名域名返回 200。
   - record-search 的 POST /embeddings：由 srv.embedResponder 决定响应，默认模拟未配置密钥时的失败。 */
const httpsStub = {
  request: function (url, options, callback) {
    // 兼容 (url, cb) 与 (url, options, cb) 两种签名。
    if (typeof options === 'function') { callback = options; options = {}; }
    const method = (options && options.method) || 'GET';
    const req = {
      on: function () { return req; },
      end: function (payload) {
        if (method === 'POST') {
          // record-search 向量请求；测试通过 srv.embedResponder 注入成功/失败响应，默认 500 触发降级。
          const responder = srv && srv.embedResponder;
          const result = responder ? responder({ url: url, options: options, payload: payload }) : null;
          const handlers = {};
          const res = { statusCode: result ? result.statusCode : 500, on: function (event, cb) { handlers[event] = cb; return res; } };
          if (callback) callback(res);
          // 按真实事件顺序触发：data -> end。
          if (result && result.body !== undefined && handlers.data) handlers.data(Buffer.from(result.body));
          if (handlers.end) handlers.end();
          return;
        }
        const res = {
          statusCode: 200,
          resume: function () {},
          on: function () { return res; }
        };
        if (callback) callback(res);
      },
      destroy: function () {}
    };
    return req;
  }
};

const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
  if (request === 'wx-server-sdk') { return cloudSdkStub; }
  if (request === '@cloudbase/node-sdk') { return nodeSdkStub; }
  // 回归环境未安装 image-size，用最小头解析桩替代（jimp 已安装，走真实解码）。
  if (request === 'image-size') { return sizeOfStub; }
  // commit 前 verifyFiles 会对签名 URL 发 HEAD；拦截 https 避免真实外网请求。
  if (request === 'https') { return httpsStub; }
  return origLoad.call(Module, request, parent, isMain);
};

/* 云数据库条件匹配 */
const op = function (name, v) { return { __op: name, v: v }; };
function matchCond(doc, cond) {
  if (cond === null || cond === undefined) { return true; }
  if (cond.__op === 'and') { return cond.arr.every(x => matchCond(doc, x)); }
  if (cond.__op === 'or') { return cond.arr.some(x => matchCond(doc, x)); }
  if (typeof cond !== 'object' || Array.isArray(cond)) { return true; }
  return Object.keys(cond).every(function (key) {
    const v = cond[key];
    if (v && typeof v === 'object' && !Array.isArray(v) && v.__op) {
      if (v.__op === 'in') { return v.v.indexOf(doc[key]) >= 0; }
      if (v.__op === 'gt') { return doc[key] !== undefined && doc[key] > v.v; }
      if (v.__op === 'neq') { return doc[key] !== v.v; }
      if (v.__op === 'exists') { return (doc[key] !== undefined) === v.v; }
    }
    return doc[key] === v;
  });
}

/* 云数据库集合桩 */
function makeDb(fixture) {
  const buckets = fixture.collections;
  function collection(name) {
    const bucket = buckets[name] || (buckets[name] = { rows: [] });
    function query() {
      let cond = null;
      const order = [];
      let lim = Infinity;
      let skipCount = 0;
      const q = {
        where: function (x) { cond = x; return q; },
        field: function () { return q; },
        orderBy: function (key, dir) { order.push([key, dir === 'desc' ? -1 : 1]); return q; },
        skip: function (n) { skipCount = n; return q; },
        limit: function (n) { lim = n; return q; },
        get: async function () {
          fixture.log.queries.push({ collection: name, scan: order.length > 0 });
          let rows = bucket.rows.filter(r => matchCond(r, cond));
          if (order.length) {
            rows = rows.slice().sort(function (a, b) {
              let i;
              for (i = 0; i < order.length; i++) {
                const av = a[order[i][0]];
                const bv = b[order[i][0]];
                if (av !== bv) { return (av < bv ? -1 : 1) * order[i][1]; }
              }
              return 0;
            });
          }
          const capped = lim === Infinity ? rows : rows.slice(skipCount, skipCount + lim);
          return { data: capped.map(r => JSON.parse(JSON.stringify(r))) };
        },
        count: async function () {
          return { total: bucket.rows.filter(r => matchCond(r, cond)).length };
        }
      };
      return q;
    }
    return Object.assign(query(), docApi(bucket, name, fixture));
  }
  return {
    command: {
      or: arr => ({ __op: 'or', arr: arr }),
      and: arr => ({ __op: 'and', arr: arr }),
      in: v => op('in', v),
      gt: v => op('gt', v),
      neq: v => op('neq', v),
      exists: v => op('exists', v),
      serverDate: () => ({ __serverDate: true })
    },
    serverDate: () => ({ __serverDate: true }),
    collection: collection,
    runTransaction: async function (fn) { return fn({ collection: collection }); }
  };
}

/* 集合的文档级 API */
function docApi(bucket, name, fixture) {
  return {
    doc: function (id) {
      return {
        get: async function () {
          const row = bucket.rows.find(r => r._id === id);
          if (!row || (fixture.failDocGets && fixture.failDocGets.has(name + '/' + id))) {
            throw new Error('document.get:fail document not exist');
          }
          return { data: JSON.parse(JSON.stringify(row)) };
        },
        update: async function (params) {
          const row = bucket.rows.find(r => r._id === id);
          if (!row) { throw new Error('document.update:fail document not exist'); }
          Object.assign(row, JSON.parse(JSON.stringify(params.data)));
          return {};
        },
        set: async function (params) {
          const clean = JSON.parse(JSON.stringify(params.data));
          delete clean._id;
          const row = bucket.rows.find(r => r._id === id);
          if (row) { Object.assign(row, clean); } else { bucket.rows.push(Object.assign({ _id: id }, clean)); }
          return {};
        },
        remove: async function () {
          const idx = bucket.rows.findIndex(r => r._id === id);
          if (idx >= 0) { bucket.rows.splice(idx, 1); }
          return {};
        }
      };
    },
    add: async function (params) {
      bucket.rows.push(JSON.parse(JSON.stringify(params.data)));
      return { _id: 'new-' + crypto.randomBytes(8).toString('hex') };
    }
  };
}

/* 服务端夹具 */
function newServerFixture(options) {
  const opts = options || {};
  process.env.ADMIN_OPENIDS = '';
  delete process.env.ACCESS_CODES;
  delete process.env.ACCESS_CODE_HASH;
  // 向量检索默认未配置（降级关键字模式）；用例可按需设置 EMBED_BASE_URL/API_KEY/MODEL。
  delete process.env.EMBED_BASE_URL;
  delete process.env.EMBED_API_KEY;
  delete process.env.EMBED_MODEL;
  delete process.env.EMBED_DIMENSIONS;
  const openid = 'openid-A';
  const hashA = crypto.createHash('sha256').update(openid).digest('hex');
  const prefix = 'userFiles/' + hashA + '/';
  const records = [];
  const count = opts.recordCount || 6;
  let i;
  for (i = 0; i < count; i++) {
    records.push({
      _id: 'r' + ((i * 7 + 3) % count),
      _openid: openid,
      createdAt: new Date(Date.now() - i * 1000),
      fileID: 'cloud://env.appid/' + prefix + 'works/w' + i + '.jpg',
      thumbFileID: 'cloud://env.appid/' + prefix + 'thumbs/t' + i + '.jpg',
      deleting: false
    });
  }
  srv = {
    openid: openid,
    prefix: prefix,
    records: records,
    collections: {
      accessAccounts: { rows: [{ _id: openid, activated: true, name: 'A' }] },
      admins: { rows: [] },
      records: { rows: records },
      tags: { rows: [] },
      shareLinks: { rows: [] },
      uploadJobs: { rows: [] }
    },
    // fileID -> Buffer 的服务端文件存储，测试可预置或经 uploadFile 写入。
    files: {},
    // imgSecCheck openapi 结果覆盖位；为 null 时默认 { errCode: 0 }。
    imgSecCheckResult: null,
    // record-search 向量请求响应注入：({url,options,payload}) => {statusCode, body}；为 null 时 POST 返回 500。
    embedResponder: null,
    log: { queries: [] },
    failDocGets: opts.failDocGets || null
  };
  srv.db = makeDb(srv);
  return srv;
}

/* require 缓存清理 + 静态字面量加载器 */
function purgeAll() {
  const sep = path.sep;
  const sepAG = sep + 'accessGate' + sep;
  const sepMP = sep + 'miniprogram' + sep;
  const sepISC = sep + 'imgSecCheck' + sep;
  const sepAI = sep + 'analyzeImage' + sep;
  Object.keys(require.cache).forEach(function (key) {
    if (key.indexOf(ROOT) === 0 && (key.indexOf(sepAG) >= 0 || key.indexOf(sepMP) >= 0
      || key.indexOf(sepISC) >= 0 || key.indexOf(sepAI) >= 0)) {
      delete require.cache[key];
    }
  });
}
function loadGate() { purgeAll(); return require('../../cloudfunctions/accessGate/index.js'); }
function loadImgSecCheck() { purgeAll(); return require('../../cloudfunctions/imgSecCheck/index.js'); }
function loadApi() { purgeAll(); return require('../../miniprogram/utils/api.js'); }
function loadIndexPage() { purgeAll(); require('../../miniprogram/pages/index/index.js'); return global.__pageConfig; }
function loadFilterPage() { purgeAll(); require('../../miniprogram/pages/filter/filter.js'); return global.__pageConfig; }
function loadImageUtil() { purgeAll(); return require('../../miniprogram/utils/image.js'); }
function loadMyPage() { purgeAll(); require('../../miniprogram/pages/my/my.js'); return global.__pageConfig; }
function loadUploadPage() { purgeAll(); require('../../miniprogram/pages/upload/upload.js'); return global.__pageConfig; }
function loadDetailPage() { purgeAll(); require('../../miniprogram/pages/detail/detail.js'); return global.__pageConfig; }

/* 客户端全局桩与页面实例构造 */
function installClientGlobals() {
  const store = new Map();
  const calls = [];
  const uploadScope = 'a'.repeat(64);
  const app = {
    globalData: {
      envId: 'env1', dbUpdateTime: Date.now(), pendingList: [],
      accessStatus: {
        ok: true, activated: true, isAdmin: false, role: 'florist', name: 'A',
        cleanupPending: false, canUpload: true, canShare: true, uploadScope,
        filePrefix: 'userFiles/x/'
      },
      accessStatusTime: Date.now()
    }
  };
  function respond(name, data) {
    if (data.action === 'getOwnFileUrls') {
      const urls = {};
      (data.fileIDs || []).forEach(function (id) {
        urls[id] = 'https://signed.example/' + encodeURIComponent(id);
      });
      return { result: { ok: true, urls: urls, expiresAt: Date.now() + 3600000 } };
    }
    if (data.action === 'countRecords') { return { result: { ok: true, total: 3 } }; }
    if (data.action === 'status') { return { result: Object.assign({}, app.globalData.accessStatus) }; }
    return { result: { ok: true } };
  }
  global.getApp = function () { return app; };
  global.Page = function (config) { global.__pageConfig = config; return config; };
  global.Component = function (config) { return config; };
  global.getCurrentPages = function () { return []; };
  global.wx = {
    cloud: {
      init() {},
      callFunction: async function (params) { calls.push(params); return respond(params.name, params.data); },
      deleteFile: async function () { return { fileList: [] }; },
      uploadFile: async function () { return { fileID: 'cloud://stub/x' }; }
    },
    getStorageSync: k => (store.has(k) ? store.get(k) : ''),
    setStorageSync: (k, v) => { store.set(k, v); },
    removeStorageSync: k => { store.delete(k); },
    showToast() {}, showLoading() {}, hideLoading() {}, showModal() {}, showActionSheet() {},
    onNetworkStatusChange() {}, getNetworkType() {},
    switchTab() {}, navigateTo() {}, navigateBack() {}, hideShareMenu() {}, showShareMenu() {},
    pageScrollTo() {}, stopPullDownRefresh() {}, previewImage() {}, chooseMedia() {},
    compressImage() {}, getImageInfo() {}
  };
  return { app: app, calls: calls, store: store, uploadScope: uploadScope };
}

/* setData 路径键解析（如 list[150].imageLoading） */
function parseKey(key) {
  const segs = [];
  let buf = '';
  let i;
  for (i = 0; i < key.length; i++) {
    const ch = key.charAt(i);
    if (ch === '.' || ch === '[' || ch === ']') {
      if (buf) { segs.push(buf); buf = ''; }
    } else {
      buf += ch;
    }
  }
  if (buf) { segs.push(buf); }
  return segs;
}
function applyPath(root, key, value) {
  const segs = parseKey(key);
  let cur = root;
  let i;
  for (i = 0; i < segs.length; i++) {
    const raw = segs[i];
    const isLast = i === segs.length - 1;
    if (/^\d+$/.test(raw)) {
      const idx = Number(raw);
      if (isLast) { cur[idx] = value; return; }
      if (cur[idx] === undefined) { cur[idx] = {}; }
      cur = cur[idx];
    } else {
      if (isLast) { cur[raw] = value; return; }
      if (cur[raw] === undefined) { cur[raw] = {}; }
      cur = cur[raw];
    }
  }
}

/* 页面实例：setData 记录载荷并按路径键更新 data */
function makePageInstance(config, data) {
  const inst = Object.create(config);
  inst.data = data;
  const payloads = [];
  inst.setData = function (p) {
    payloads.push(p);
    Object.keys(p).forEach(function (key) {
      if (key.indexOf('.') >= 0 || key.indexOf('[') >= 0) { applyPath(inst.data, key, p[key]); }
      else { inst.data[key] = p[key]; }
    });
    return p;
  };
  inst.__payloads = payloads;
  return inst;
}

module.exports = {
  newServerFixture, installClientGlobals, makePageInstance,
  loadGate, loadImgSecCheck, loadApi, loadIndexPage, loadFilterPage, loadImageUtil,
  loadMyPage, loadUploadPage, loadDetailPage, miniJpeg, MP
};
