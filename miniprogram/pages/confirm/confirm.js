const api = require('../../utils/api');
const flow = require('../../utils/upload-flow');
const onboarding = require('../../utils/onboarding');
const imageUtils = require('../../utils/image');
const { DIMENSIONS, FLOWER_ROLES, normalizeTags } = require('../../utils/tagdict');

Page({
  data: {
    items: [],      // { jobId, job, fileID, thumbFileID, tempPath, tags, saved, skipped, extras }
    current: 0,
    cur: null,      // 当前编辑副本 { fileID, tempPath, tags }
    dimView: [],    // 各维度选项 + 选中态（WXML 不支持 indexOf 等方法调用，选中态必须在 JS 预计算）
    roles: FLOWER_ROLES,
    remaining: 0,
    saving: false,
    saveProgress: 0,
    saveStage: '',
    unknown: false,
    finished: false,
    extrasBusy: false,   // 正在选择/上传附加图
    extrasMessage: '',   // 附加图上传进度文案
    descCount: 0,        // 当前说明码点计数
    descBusy: false      // 正在重新生成说明
  },

  onLoad() {
    this._alive = true;
    const global = getApp().globalData;
    const pending = global.pendingList || [];
    const handoff = global.pendingUpload;
    global.pendingList = [];
    global.pendingUpload = null;
    this._flow = handoff && handoff.controller;
    const list = pending.map(x => ({
      sessionId: x.sessionId,
      jobId: x.jobId,
      job: x.job,
      fileID: x.fileID || '',
      thumbFileID: x.thumbFileID,
      tempPath: x.tempPath,
      tags: normalizeTags(x.tags),
      extras: [],       // 本张已选附加图 { jobId, job, thumbFileID, tempPath, fileID }
      saved: false,
      skipped: false
    }));
    if (!list.length || !this._flow || !this._flow.alive()) {
      wx.showToast({ title: '没有待确认的记录', icon: 'none' });
      setTimeout(() => wx.navigateBack(), 800);
      return;
    }
    this._flow.transfer(this);
    if (handoff.onClaim) handoff.onClaim();
    this.setData({ items: list, remaining: list.length });
    this.loadCur(0);
  },

  onShow() {
    this._visible = true;
    onboarding.pageShow(this);
    onboarding.maybePresent(this);
    if (this._flow) this._flow.show();
    if (this._flow && this._flow.alive() && this.data.items.length) {
      this.setData({ items: this.data.items, remaining: this.data.items.filter(x => !x.saved && !x.skipped).length,
        unknown: this.data.items.some(x => x.unknown) });
    }
  },
  onHide() { this._visible = false; if (this._flow) this._flow.hide(); onboarding.pageHide(this); },
  onUnload() { this._alive = false; if (this._flow) this._flow.unload(); onboarding.pageHide(this); },
  onUploadCancelled() {
    if (this._alive) this.setData({ saving: false, saveProgress: 0, saveStage: '', unknown: false, finished: true });
  },
  editable() {
    const item = this.data.items[this.data.current];
    return this._alive && this._flow && this._flow.alive() && !this.data.saving && !this.data.unknown
      && item && !item.saved && !item.skipped && !item.snapshot;
  },

  /** 由当前标签计算各维度每个选项的选中态 */
  buildDimView(tags) {
    return DIMENSIONS.map(d => ({
      key: d.key,
      name: d.name,
      multi: d.multi,
      options: d.options.map(name => ({
        name,
        on: d.multi ? (tags[d.key] || []).indexOf(name) >= 0 : tags[d.key] === name
      }))
    }));
  },

  /** 把当前编辑内容写回 items，再加载第 i 张 */
  loadCur(i) {
    const { items, current, cur } = this.data;
    if (cur) items[current].tags = cur.tags;
    const it = items[i];
    const tags = JSON.parse(JSON.stringify(it.tags));
    this.setData({
      items,
      current: i,
      cur: { fileID: it.fileID, tempPath: it.tempPath, tags, extras: it.extras || [], extrasCount: (it.extras || []).length },
      dimView: this.buildDimView(tags),
      descCount: [...(tags.description || '')].length
    });
  },

  onSwiperChange(e) {
    if (this.data.saving || this.data.unknown) {
      this.setData({ current: this.data.current });
      return;
    }
    this.loadCur(e.detail.current);
  },

  /** 颜色/种类/风格/用途 点选 */
  toggleTag(e) {
    if (!this.editable()) return;
    const { key, value, multi } = e.currentTarget.dataset;
    const tags = this.data.cur.tags;
    if (multi === true || multi === 'true') {
      const arr = tags[key] || [];
      const idx = arr.indexOf(value);
      if (key === 'colors' && ((idx >= 0 && arr.length === 1) || (idx < 0 && arr.length >= 3))) {
        wx.showToast({ title: '颜色需选择 1～3 个', icon: 'none' }); return;
      }
      if (idx >= 0) arr.splice(idx, 1); else arr.push(value);
      this.setData({ ['cur.tags.' + key]: arr });
    } else {
      this.setData({ ['cur.tags.' + key]: value });
    }
    // 标签变化后重算选中态
    this.setData({ dimView: this.buildDimView(this.data.cur.tags) });
  },

  /** 添加花材（输入名称，可识别行业通用名） */
  addFlower(e) {
    if (!this.editable()) return;
    const index = this.data.current;
    const role = e.currentTarget.dataset.role;
    wx.showModal({
      title: '添加' + this.roleName(role),
      editable: true,
      placeholderText: '如：玫瑰、洋桔梗、尤加利叶',
      success: res => {
        if (!res.confirm || !this.editable() || index !== this.data.current) return;
        const name = (res.content || '').trim();
        if (!name) return;
        const arr = this.data.cur.tags[role] || [];
        if ([...name].length > 30 || arr.length >= 30) {
          wx.showToast({ title: '每类最多30项，每项最多30字', icon: 'none' }); return;
        }
        if (arr.indexOf(name) >= 0) {
          wx.showToast({ title: '已存在', icon: 'none' });
          return;
        }
        arr.push(name);
        this.setData({ ['cur.tags.' + role]: arr });
      }
    });
  },

  removeFlower(e) {
    if (!this.editable()) return;
    const { role, index } = e.currentTarget.dataset;
    const arr = this.data.cur.tags[role] || [];
    arr.splice(Number(index), 1);
    this.setData({ ['cur.tags.' + role]: arr });
  },

  /** 长按花材：调整角色 */
  moveFlower(e) {
    if (!this.editable()) return;
    const current = this.data.current;
    const { role, index } = e.currentTarget.dataset;
    const i = Number(index);
    const others = FLOWER_ROLES.filter(r => r.key !== role);
    wx.showActionSheet({
      itemList: others.map(r => '调整为' + r.name),
      success: res => {
        if (!this.editable() || current !== this.data.current) return;
        const from = this.data.cur.tags[role] || [];
        const name = from[i];
        const target = others[res.tapIndex].key;
        from.splice(i, 1);
        const to = this.data.cur.tags[target] || [];
        if (to.indexOf(name) < 0) to.push(name);
        this.setData({ ['cur.tags.' + role]: from, ['cur.tags.' + target]: to });
      }
    });
  },

  roleName(key) {
    const r = FLOWER_ROLES.find(x => x.key === key);
    return r ? r.name : '';
  },

  /** 说明输入：按码点截 300 字，实时计数 */
  onDescriptionInput(e) {
    if (!this.editable()) return;
    const value = String(e.detail.value || '');
    const chars = [...value];
    const trimmed = chars.length > 300 ? chars.slice(0, 300).join('') : value;
    this.setData({
      ['cur.tags.description']: trimmed,
      descCount: [...trimmed].length
    });
    // 超长时把截断后的值回写输入框，避免显示与数据不一致
    if (trimmed !== value) this.setData({ ['cur.tags.description']: trimmed });
  },

  /** 重新生成说明：按标签调用 AI，styleIndex 循环使用不同风格 */
  async regenerateDescription() {
    if (!this.editable() || this.data.descBusy) return;
    const index = this.data.current;
    const tags = this.data.cur.tags;
    this._descStyleIndex = ((this._descStyleIndex || 0) + 1) % 4;
    this.setData({ descBusy: true });
    wx.showToast({ title: '正在生成说明…', icon: 'none' });
    try {
      const res = await api.regenerateDescription({
        colors: tags.colors, colorScheme: tags.colorScheme,
        flowersMain: tags.flowersMain, flowersSub: tags.flowersSub, flowersLeaf: tags.flowersLeaf,
        category: tags.category, style: tags.style, occasion: tags.occasion
      }, this._descStyleIndex);
      if (!this._alive || index !== this.data.current) return;
      if (!res || !res.ok) {
        wx.showToast({ title: res && res.error || '说明生成失败', icon: 'none' });
        return;
      }
      const desc = [...String(res.description || '')].slice(0, 300).join('');
      this.setData({ ['cur.tags.description']: desc, descCount: [...desc].length });
      wx.showToast({ title: '已生成（' + (res.styleName || '新风格') + '）', icon: 'none' });
    } finally {
      if (this._alive) this.setData({ descBusy: false });
    }
  },

  /** 当前作品附加图数量（确认页阶段按当前已选计算） */
  extrasCount() {
    const it = this.data.items[this.data.current];
    return it && it.extras ? it.extras.length : 0;
  },

  /** 选择附加图：缩略图先行上传并审核，原图留到保存本张时随主图一起上传 */
  async addExtraImages() {
    if (!this.editable() || this.data.extrasBusy) return;
    const index = this.data.current;
    const it = this.data.items[index];
    const remain = 8 - (it.extras ? it.extras.length : 0);
    if (remain <= 0) return;
    this.setData({ extrasBusy: true, extrasMessage: '正在选择附加图' });
    const current = () => this._alive && this._flow && this._flow.alive()
      && this.data.items[index] === it && !it.saved && !it.skipped;
    try {
      const lossless = wx.getStorageSync('upload_lossless') !== false;
      const res = await this._flow.systemCall(() => wx.chooseMedia({
        count: remain,
        mediaType: ['image'],
        sizeType: lossless ? ['original'] : ['compressed']
      }));
      await this._flow.checkpoint();
      if (!current()) return;
      // 选图预检：格式或大小不符的图片不进入上传，只处理通过的图片。
      const picked = imageUtils.checkFiles(res.tempFiles);
      if (picked.skipped.length) wx.showToast(imageUtils.skipToast(picked.skipped));
      if (!picked.accepted.length) return;
      const files = picked.accepted.slice(0, remain);
      for (let i = 0; i < files.length; i++) {
        await this._flow.checkpoint();
        if (!current()) return;
        const f = files[i];
        this.setData({ extrasMessage: '正在上传附加图 ' + (i + 1) + ' / ' + files.length });
        // 与主图同会话登记附加图任务（primary 会话 slot 上限 8，与服务端一致）
        const job = await this._flow.prepare((it.extras ? it.extras.length : 0) + i, f.tempFilePath);
        await this._flow.checkpoint();
        if (!current()) { await this._flow.abandon(job.jobId).catch(() => {}); return; }
        // 1. 先传缩略图并审核（原图留到保存本张时上传，与主图延迟原图上传一致）
        const thumbPath = await imageUtils.compressThumb(f.tempFilePath);
        await this._flow.checkpoint();
        const thumbFileID = await api.uploadThumbImage(thumbPath, null, { job, controller: this._flow });
        await this._flow.checkpoint();
        if (!current()) { await this._flow.abandon(job.jobId).catch(() => {}); return; }
        const secRes = await api.imgSecCheck(thumbFileID, job, 'thumb');
        await this._flow.checkpoint();
        if (!secRes || !secRes.ok) throw new Error(secRes && secRes.error || '安全检测失败，请重试');
        it.extras = it.extras || [];
        it.extras.push({ jobId: job.jobId, job, thumbFileID, tempPath: f.tempFilePath, fileID: '' });
        this.setData({ items: this.data.items, ['cur.extras']: it.extras, ['cur.extrasCount']: it.extras.length });
      }
    } catch (err) {
      if (this._alive && this._visible && !/cancel/.test(err && err.errMsg || '')) {
        wx.showToast({ title: err.message || '附加图上传失败', icon: 'none' });
      }
    } finally {
      if (this._alive && this._visible) this.setData({ extrasBusy: false, extrasMessage: '' });
    }
  },

  /** 删除一张已选附加图：回收其暂存任务，不产生孤儿文件 */
  async removeExtra(e) {
    if (!this.editable() || this.data.extrasBusy) return;
    const index = this.data.current;
    const it = this.data.items[index];
    const i = Number(e.currentTarget.dataset.index);
    const extra = it && it.extras && it.extras[i];
    if (!extra) return;
    try {
      await this._flow.abandon(extra.jobId);
    } catch (_) {
      if (this._alive && this._visible) wx.showToast({ title: '删除未完成，请重试', icon: 'none' });
      return;
    }
    if (!this._alive) return;
    it.extras.splice(i, 1);
    this.setData({ items: this.data.items, ['cur.extras']: it.extras, ['cur.extrasCount']: it.extras.length });
  },

  /** 预览已选附加图缩略图 */
  previewExtra(e) {
    const it = this.data.items[this.data.current];
    const urls = (it && it.extras || []).map(x => x.tempPath).filter(Boolean);
    if (!urls.length) return;
    const current = urls[Number(e.currentTarget.dataset.index)] || urls[0];
    if (this._flow && this._flow.alive()) {
      this._flow.systemCall(() => wx.previewImage({ urls, current }));
    } else wx.previewImage({ urls, current });
  },

  lowConf(dim) {
    const c = this.data.cur && this.data.cur.tags.confidence;
    return c && typeof c[dim] === 'number' && c[dim] < 0.6;
  },

  /** 保存进度反馈：原图上传百分比来自 UploadTask，仅在上传原图阶段展示 */
  setSaveStage(stage, progress) {
    if (!this._alive || !this._visible) return;
    const value = Math.max(0, Math.min(100, Math.floor(Number(progress) || 0)));
    if (this.data.saveStage !== stage || this.data.saveProgress !== value) {
      this.setData({ saveStage: stage, saveProgress: value });
    }
  },

  async saveOne(i) {
    const { items } = this.data;
    const it = items[i];
    if (it.saved || it.skipped) return true;
    if (!this._flow || !this._flow.alive()) return false;
    if (it.unknown) return this.reconcileOne(i);
    it.snapshot = it.snapshot || JSON.parse(JSON.stringify(it.tags));
    try {
      await this._flow.checkpoint();
      // 1. 保存时才上传原图（上传页只传了缩略图）；原图缺失（如重试）时按登记路径重新上传。
      if (!it.fileID) {
        this.setSaveStage('uploading', 0);
        // 归档原图压到 ≤1MB/最长边1600：与审核副本同规格，审核不再 Jimp 重编码，上传与归档 IO 同步减小。
        const originalPath = await imageUtils.compressOriginal(it.tempPath);
        await this._flow.checkpoint();
        if (!this._alive || !this._flow.alive()) return false;
        it.fileID = await api.uploadWorkImage(originalPath,
          progress => { if (this._alive && this._flow.alive() && this.data.items[i] === it) this.setSaveStage('uploading', progress); },
          { job: it.job, controller: this._flow });
        await this._flow.checkpoint();
        if (!this._alive || !this._flow.alive()) return false;
      }
      // 2. 触发服务端原图审核（缩略图已在上传页审核并绑定摘要）。
      this.setSaveStage('auditing', 0);
      const secRes = await api.imgSecCheck(it.fileID, { jobId: it.jobId }, 'original');
      await this._flow.checkpoint();
      if (!this._alive || !this._flow.alive()) return false;
      if (!secRes || !secRes.ok) throw new Error(secRes && secRes.error || '原图审核失败，请重试');
      // 2b. 附加图随本张一同上传原图并补审（缩略图已在上传时审核）；任一失败阻断保存。
      const extras = it.extras || [];
      for (let k = 0; k < extras.length; k++) {
        const ex = extras[k];
        if (!ex.fileID) {
          this.setSaveStage('uploading', 0);
          const originalPath = await imageUtils.compressOriginal(ex.tempPath);
          await this._flow.checkpoint();
          if (!this._alive || !this._flow.alive()) return false;
          ex.fileID = await api.uploadWorkImage(originalPath,
            progress => { if (this._alive && this._flow.alive() && this.data.items[i] === it) this.setSaveStage('uploading', progress); },
            { job: ex.job, controller: this._flow });
          await this._flow.checkpoint();
          if (!this._alive || !this._flow.alive()) return false;
        }
        this.setSaveStage('auditing', 0);
        const exSec = await api.imgSecCheck(ex.fileID, { jobId: ex.jobId }, 'original');
        await this._flow.checkpoint();
        if (!this._alive || !this._flow.alive()) return false;
        if (!exSec || !exSec.ok) throw new Error(exSec && exSec.error || '附加图审核失败，请重试');
      }
      // 3. 提交归档：服务端复核双图摘要后写入作品，附加图随本张一同归档到 extraFiles。
      this.setSaveStage('committing', 0);
      await api.commitUploadRecord(it.sessionId, it.jobId, it.snapshot, extras.map(x => x.jobId));
      this.setSaveStage('', 0);
      this.markSaved(i);
      return true;
    } catch (e) {
      this.setSaveStage('', 0);
      if (e.validationFailed) {
        it.snapshot = null;
        if (this._alive && this._visible) wx.showToast({ title: e.message, icon: 'none' });
        return false;
      }
      // 任何失败都可能是成功响应丢失，不根据本地标志删图或新建。
      it.unknown = true;
      const saved = await this.reconcileOne(i);
      if (!saved && this._alive && this._flow.alive()) wx.showToast({
        title: it.unknown ? '保存结果待确认，请核对' : e.message || '原图保存失败，点重试', icon: 'none'
      });
      return saved;
    }
  },

  markSaved(i) {
    flow.dirty();
    const item = this.data.items[i];
    const wasSaved = item.saved;
    item.saved = true; item.unknown = false;
    if (this._alive && this._visible && this._flow.alive()) this.setData({
      items: this.data.items, remaining: Math.max(0, this.data.remaining - (wasSaved ? 0 : 1)),
      unknown: this.data.items.some(x => x.unknown)
    });
  },

  async reconcileOne(i) {
    const item = this.data.items[i];
    try {
      const state = await api.readUploadSession(item.sessionId);
      const job = state.jobs.find(j => j.jobId === item.jobId);
      if (job && job.state === 'committed') { this.markSaved(i); return true; }
      if (job && job.state === 'pending' && state.state === 'open' && !state.expired && state.expiresAt > Date.now()) item.unknown = false;
      else if (job && ['abandoned', 'cleaning', 'cleaned'].includes(job.state) || state.state !== 'open' || state.expired || state.expiresAt <= Date.now()) {
        item.unknown = false;
        await this._flow.cancel('leave');
      }
    } catch (_) { item.unknown = true; }
    if (this._alive && this._visible && this._flow.alive()) this.setData({ items: this.data.items, unknown: this.data.items.some(x => x.unknown) });
    return false;
  },

  async checkSaveResult() {
    if (this.data.saving || !this._flow || !this._flow.alive()) return;
    this.setData({ saving: true });
    for (let i = 0; i < this.data.items.length; i++) if (this.data.items[i].unknown) await this.reconcileOne(i);
    if (this._alive && this._flow.alive()) {
      this.setData({ saving: false });
      if (!this.data.unknown && this.data.remaining <= 0) this.finish();
    }
  },

  /** 保存本张并跳到下一张未处理的 */
  async saveCurrent() {
    if (this.data.saving || this.data.unknown || this.data.finished) return;
    this.setData({ saving: true });
    const { items, current, cur } = this.data;
    items[current].tags = cur.tags;
    this.setData({ items });
    const saved = await this.saveOne(current);
    if (this._alive && this._flow.alive()) {
      this.setData({ saving: false, saveStage: '', saveProgress: 0 });
      if (saved) this.jumpNext();
    }
  },

  async skipCurrent() {
    if (this.data.saving || this.data.unknown || this.data.finished) return;
    const { items, current } = this.data;
    if (!items[current].saved && !items[current].skipped) {
      this.setData({ saving: true });
      let response;
      try {
        response = await this._flow.abandon(items[current].jobId);
        // 跳过本张时一并与回收已上传的附加图暂存任务，不产生孤儿文件。
        for (const ex of items[current].extras || []) {
          try { await this._flow.abandon(ex.jobId); } catch (_) { /* 云端过期兜底回收 */ }
        }
      }
      catch (error) {
        if (this._alive && this._flow.alive()) {
          this.setData({ saving: false, saveStage: '', saveProgress: 0 });
          wx.showToast({ title: '跳过未完成，请恢复网络后重试', icon: 'none' });
        }
        return;
      }
      if (!this._alive || !this._flow.alive()) return;
      if (response.state === 'committed') {
        this.markSaved(current);
        this.setData({ saving: false, saveStage: '', saveProgress: 0 });
        this.jumpNext();
        return;
      }
      items[current].skipped = true;
      this.setData({ items, remaining: this.data.remaining - 1, saving: false, saveStage: '', saveProgress: 0 });
    }
    this.jumpNext();
  },

  jumpNext() {
    if (!this._alive || !this._flow.alive()) return;
    if (this.data.remaining <= 0) {
      this.finish();
      return;
    }
    const { items, current } = this.data;
    for (let step = 1; step <= items.length; step++) {
      const i = (current + step) % items.length;
      if (!items[i].saved && !items[i].skipped) {
        this.loadCur(i);
        return;
      }
    }
  },

  /** 保存全部未处理记录 */
  async saveAll() {
    if (this.data.saving || this.data.unknown || this.data.finished) return;
    this.setData({ saving: true });
    const { items, current, cur } = this.data;
    items[current].tags = cur.tags;
    this.setData({ items });
    let allSaved = true;
    for (let i = 0; i < items.length; i++) {
      if (!this._alive || !this._flow.alive() || !await this.saveOne(i)) { allSaved = false; break; }
    }
    if (this._alive && this._flow.alive()) {
      this.setData({ saving: false, saveStage: '', saveProgress: 0 });
      if (allSaved) this.finish();
    }
  },

  async finish() {
    if (this._finishing) return;
    this._finishing = true;
    const saved = this.data.items.some(it => it.saved);
    await this._flow.cancel('finish');
    if (!this._alive) return;
    this.setData({ finished: true, saving: false, saveStage: '', saveProgress: 0 });
    wx.showToast({ title: saved ? '已保存' : '已放弃未保存图片', icon: saved ? 'success' : 'none' });
    this.returnToWall();
    this._finishing = false;
  },

  returnToWall() {
    wx.switchTab({
      url: '/pages/index/index',
      fail: () => { if (this._alive) wx.showToast({ title: '返回失败，请点击返回作品墙', icon: 'none' }); }
    });
  },

  abandonRemaining() {
    if (this.data.saving || this._abandonConfirming) return;
    this._abandonConfirming = true;
    wx.showModal({
      title: '放弃未保存', content: '回收本批尚未保存的图片，已经保存的作品会保留。',
      confirmText: '确认放弃',
      success: r => { if (r.confirm) this.finish(); },
      complete: () => { this._abandonConfirming = false; }
    });
  }
});
