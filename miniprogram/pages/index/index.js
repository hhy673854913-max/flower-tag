const api = require('../../utils/api');
const onboarding = require('../../utils/onboarding');
const DATA_TTL = 10 * 60 * 1000;
const URL_TTL = 8 * 60 * 1000;

Page({
  data: {
    list: [], loading: true, refreshing: false, checking: false, error: '',
    noMore: false, total: 0, countReady: false, countLoading: false, countError: '',
    initialized: false, allowed: false, skeleton: [0, 1, 2, 3],
    selecting: false, selectedCount: 0, allSelected: false, deleting: false, deleteProgress: ''
  },
  _lastLoadTime: 0,
  current(epoch) { return this._visible && epoch === this._epoch; },
  validCache() {
    return this._lastLoadTime && Date.now() - this._lastLoadTime < DATA_TTL
      && this._dirty === (getApp().globalData.dbUpdateTime || 0);
  },
  applyStatus(status) {
    const identity = [getApp().globalData.envId, status.uploadScope, status.role, status.cleanupPending].join(':');
    const allowed = !!(status.activated || status.isAdmin) && !status.cleanupPending;
    if (identity !== this._identity || !allowed) this.clearContent();
    this._identity = identity;
    this._allowed = allowed;
    this.setData({ allowed });
    return allowed;
  },
  clearContent() {
    this._lastLoadTime = 0;
    this._nextSkip = 0;
    this._countSeq = (this._countSeq || 0) + 1;
    this._selected = new Set();
    this.setData({ list: [], total: 0, countReady: false, countLoading: false, countError: '', noMore: false,
      selecting: false, selectedCount: 0, allSelected: false, deleting: false, deleteProgress: '' });
  },
  async onShow() {
    onboarding.pageShow(this);
    this._visible = true;
    const epoch = this._epoch = (this._epoch || 0) + 1;
    this._allowed = false;
    this.setData({ allowed: false, checking: true, error: '' });
    if (this.getTabBar && this.getTabBar()) this.getTabBar().setData({ selected: 0 });
    if (!this.validCache()) return this.reload();
    const ticket = onboarding.capture(this);
    try {
      const status = await api.getAccessStatus();
      if (!this.current(epoch)) return;
      const allowed = this.applyStatus(status);
      onboarding.present(this, status, ticket);
      if (!allowed) return;
      if (!this.validCache()) return this.reload();
      if (Date.now() - (this._urlTime || 0) >= URL_TTL) await this.refreshImages(epoch);
    } catch (error) {
      if (!this.current(epoch)) return;
      this.failIdentity(error);
    } finally {
      if (this.current(epoch)) this.setData({ checking: false, loading: false });
    }
  },
  failIdentity(error) {
    this._allowed = false;
    this.clearContent();
    this.setData({ allowed: false, initialized: false, error: error.message || '账号检查失败' });
  },
  onHide() {
    onboarding.pageHide(this);
    this._visible = false;
    this._allowed = false;
    this._epoch = (this._epoch || 0) + 1;
    this._countSeq = (this._countSeq || 0) + 1;
    this._selected = new Set();
    this.setData({ allowed: false, loading: false, refreshing: false, checking: false, countLoading: false,
      selecting: false, selectedCount: 0, allSelected: false, deleting: false, deleteProgress: '' });
  },
  onUnload() { this.onHide(); this.clearContent(); },
  onWelcomeActivate() {},
  async onPullDownRefresh() {
    api.invalidate();
    try { await this.reload(); } finally { wx.stopPullDownRefresh(); }
  },
  async reload() {
    if (!this._visible) return;
    const epoch = this._epoch = (this._epoch || 0) + 1;
    this._allowed = false;
    this._lastLoadTime = 0;
    this._countSeq = (this._countSeq || 0) + 1;
    const ticket = onboarding.capture(this);
    this.setData({ allowed: false, loading: !this.data.list.length, refreshing: !!this.data.list.length,
      checking: true, error: '', countReady: false, countError: '', countLoading: false });
    try {
      const page = await api.getRecordPage({ skip: 0, limit: 20 });
      if (!this.current(epoch)) return;
      const allowed = this.applyStatus(page.status);
      onboarding.present(this, page.status, ticket);
      if (!allowed) {
        this.setData({ initialized: true, noMore: true });
        return;
      }
      this._nextSkip = page.nextSkip;
      this._dirty = getApp().globalData.dbUpdateTime || 0;
      this._lastLoadTime = Date.now();
      this._urlTime = Date.now();
      this.setData({ list: this.rows(page), noMore: !page.hasMore, initialized: true });
      this.retryCount();
    } catch (error) {
      if (this.current(epoch)) this.failIdentity(error);
    } finally {
      if (this.current(epoch)) this.setData({ loading: false, refreshing: false, checking: false });
    }
  },
  rows(page) {
    const seen = new Set();
    return page.records.filter(r => r._id && !seen.has(r._id) && seen.add(r._id)).map(r => {
      const fileID = r.thumbFileID || r.fileID || '';
      const url = page.urls[fileID] || '';
      return { _id: r._id, fileID, url, desc: this.buildDesc(r), imageLoading: !!url, imageFailed: !url,
        selected: this._selected && this._selected.has(r._id) };
    });
  },
  async retryCount() {
    if (!this._visible || !this._allowed || this.data.countLoading) return;
    const epoch = this._epoch;
    const seq = this._countSeq = (this._countSeq || 0) + 1;
    this.setData({ countLoading: true, countError: '' });
    try {
      const total = await api.countRecords();
      if (this.current(epoch) && seq === this._countSeq) this.setData({ total, countReady: true });
    } catch (error) {
      if (this.current(epoch) && seq === this._countSeq) this.setData({ countError: '总数获取失败，点击重试' });
    } finally {
      if (this.current(epoch) && seq === this._countSeq) this.setData({ countLoading: false });
    }
  },
  onReachBottom() { if (!this.data.error) return this.loadMore(); },
  async loadMore() {
    if (!this._allowed || !this._visible || this.data.loading || this.data.checking
      || this.data.refreshing || this.data.noMore) return;
    if (!this.validCache()) { api.invalidate(); return this.reload(); }
    const epoch = this._epoch;
    const identity = this._identity;
    const ticket = onboarding.capture(this);
    this.setData({ loading: true, error: '' });
    try {
      const page = await api.getRecordPage({ skip: this._nextSkip, limit: 20 });
      if (!this.current(epoch)) return;
      if (!this.applyStatus(page.status) || identity !== this._identity) {
        this._allowed = false;
        this.setData({ allowed: false, error: '账号状态已变化，请刷新' });
        return;
      }
      onboarding.present(this, page.status, ticket);
      const seen = new Set(this.data.list.map(r => r._id));
      this.setData({ list: this.data.list.concat(this.rows(page).filter(r => !seen.has(r._id))),
        noMore: !page.hasMore });
      this._nextSkip = page.nextSkip;
      this._dirty = getApp().globalData.dbUpdateTime || 0;
    } catch (error) {
      if (!this.current(epoch)) return;
      if (error.staleSession) this.failIdentity(error);
      else {
        // A failed read also invalidates API caches, but retry must keep this server cursor.
        this._dirty = getApp().globalData.dbUpdateTime || 0;
        this.setData({ error: '加载失败，点击重试' });
      }
    } finally {
      if (this.current(epoch)) this.setData({ loading: false });
    }
  },
  retryLoad() { return this.data.list.length && this._allowed ? this.loadMore() : this.onPullDownRefresh(); },
  async refreshImages(epoch = this._epoch, force = false, id = '') {
    const rows = this.data.list.filter(r => r.fileID && (!id || r._id === id));
    if (!this._allowed || !this.current(epoch) || !rows.length) return;
    const seq = this._imageSeq = (this._imageSeq || 0) + 1;
    this.setData({ list: this.data.list.map(r => rows.some(v => v._id === r._id)
      ? Object.assign({}, r, { imageLoading: true, imageFailed: false }) : r) });
    try {
      const urls = await api.getTempUrls(rows.map(r => r.fileID),
        { force, recordIDs: rows.map(r => r._id) });
      if (!this.current(epoch) || seq !== this._imageSeq) return;
      if (!id) this._urlTime = Date.now();
      this.setData({ list: this.data.list.map(r => rows.some(v => v._id === r._id)
        ? Object.assign({}, r, { url: urls[r.fileID] || '', imageLoading: !!urls[r.fileID], imageFailed: !urls[r.fileID] }) : r) });
    } catch (error) {
      if (!this.current(epoch) || seq !== this._imageSeq) return;
      if (error.staleSession) this.failIdentity(error);
      else this.setData({ list: this.data.list.map(r => rows.some(v => v._id === r._id)
        ? Object.assign({}, r, { imageLoading: false, imageFailed: true }) : r) });
    }
  },
  imageLoad(e) { this.imageState(e, false); },
  imageError(e) { this.imageState(e, true); },
  imageState(e, failed) {
    if (!this._visible) return;
    const { id, url } = e.currentTarget.dataset;
    const index = this.data.list.findIndex(r => r._id === id && r.url === url);
    if (index < 0) return;
    // 定向更新单张图片状态；整表 setData 会让每次图片回调的开销随列表长度线性放大。
    this.setData({ ['list[' + index + '].imageLoading']: false, ['list[' + index + '].imageFailed']: failed });
  },
  retryImage(e) { return this.refreshImages(this._epoch, true, e.currentTarget.dataset.id); },
  buildDesc(r) {
    return [r.category, (r.flowersMain || [])[0], r.style].filter(Boolean).join(' · ');
  },
  goDetail(e) {
    if (!this._visible || !this._allowed || this.data.checking || this.data.refreshing || this.data.deleting) return;
    const id = e.currentTarget.dataset.id;
    if (!this.data.list.some(r => r._id === id)) return;
    // 多选态点击为勾选/取消，非多选态点击进入详情。
    if (this.data.selecting) return this.toggleSelect(id);
    wx.navigateTo({ url: '/pages/detail/detail?id=' + encodeURIComponent(id) });
  },
  startSelecting() {
    if (!this._visible || !this._allowed || this.data.checking || this.data.refreshing || this.data.deleting
      || !this.data.list.length) return;
    this._selected = new Set();
    this.setData({ selecting: true, selectedCount: 0, allSelected: false });
    this.updateSelection();
  },
  cancelSelecting() {
    if (this.data.deleting) return;
    this._selected = new Set();
    this.setData({ selecting: false, selectedCount: 0, allSelected: false });
    this.updateSelection();
  },
  // 选择状态以 JS 预计算为准，不在 WXML 调用方法；全选只覆盖已加载卡片。
  updateSelection() {
    const list = this.data.list.map(r => Object.assign({}, r, { selected: this._selected.has(r._id) }));
    this.setData({ list, selectedCount: this._selected.size,
      allSelected: list.length > 0 && this._selected.size === list.length });
  },
  toggleSelect(id) {
    if (!this.data.selecting || this.data.deleting) return;
    if (this._selected.has(id)) this._selected.delete(id);
    else this._selected.add(id);
    this.updateSelection();
  },
  toggleSelectAll() {
    if (!this.data.selecting || this.data.deleting) return;
    this._selected = this.data.allSelected ? new Set() : new Set(this.data.list.map(r => r._id));
    this.updateSelection();
  },
  async removeSelected() {
    if (!this.data.selecting || this.data.deleting || !this._selected.size) return;
    const ids = Array.from(this._selected);
    const accepted = await new Promise((resolve, reject) => wx.showModal({
      title: '删除 ' + ids.length + ' 件作品',
      content: '将同时删除云端图片与标签，不可恢复，确定删除吗？',
      confirmText: '删除', confirmColor: '#c0392b',
      success: r => resolve(r.confirm), fail: () => reject(new Error('确认窗口打开失败，请重试'))
    })).catch(error => { wx.showToast({ title: error.message, icon: 'none' }); return false; });
    if (!accepted) return;
    const epoch = this._epoch;
    this.setData({ deleting: true, deleteProgress: '正在删除 0/' + ids.length });
    const deleted = [];
    const failed = [];
    // 分批调用，失败项保留在选中集中可重试，已成功项不再重复删除。
    for (let i = 0; i < ids.length; i += 20) {
      if (!this.current(epoch)) return;
      const batch = ids.slice(i, i + 20);
      try {
        const result = await api.batchRemoveRecords(batch);
        if (!this.current(epoch)) return;
        (result.deleted || []).forEach(id => deleted.push(id));
        (result.failed || []).forEach(item => failed.push(item));
      } catch (error) {
        if (!this.current(epoch)) return;
        batch.forEach(id => failed.push({ id, error: error.message || '删除失败' }));
      }
      this.setData({ deleteProgress: '正在删除 ' + (deleted.length + failed.length) + '/' + ids.length });
    }
    if (!this.current(epoch)) return;
    this.setData({ deleting: false, deleteProgress: '' });
    if (deleted.length) {
      // 删除是写操作，使会话缓存失效并刷新列表与总数。
      api.invalidate();
      await this.reload();
    }
    if (!this.current(epoch)) return;
    if (failed.length) {
      this._selected = new Set(failed.map(item => item.id));
      this.setData({ selecting: true });
      this.updateSelection();
      wx.showModal({
        title: failed.length + ' 件删除失败',
        content: '已成功删除 ' + deleted.length + ' 件；失败 ' + failed.length + ' 件已保留选中，可重试。',
        confirmText: '知道了', showCancel: false
      });
    } else {
      this._selected = new Set();
      this.setData({ selecting: false, selectedCount: 0, allSelected: false });
      this.updateSelection();
      wx.showToast({ title: '已删除 ' + deleted.length + ' 件', icon: 'success' });
    }
  }
});
