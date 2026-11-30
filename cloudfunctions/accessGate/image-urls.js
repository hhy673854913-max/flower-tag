'use strict';

// 客户端展示仍使用平台签发的完整 CDN URL；只统一有效期，不改写主机或公开桶。
const MAX_AGE_SECONDS = 3600;

function urlExpiry(url, fallback) {
  const match = /[?&](q-sign-time|Expires)=([^&#]+)/i.exec(url || '');
  if (!match) return fallback;
  try {
    const raw = decodeURIComponent(match[2]);
    const seconds = Number(match[1].toLowerCase() === 'q-sign-time' ? raw.split(';')[1] : raw);
    if (!Number.isFinite(seconds) || seconds <= 0) return 0;
    return Math.min(fallback, seconds * 1000);
  } catch (_) {
    return 0;
  }
}

module.exports = function createImageUrls(cloud) {
  return {
    async sign(fileIDs) {
      const ids = Array.isArray(fileIDs) ? fileIDs : [];
      const fallback = Date.now() + MAX_AGE_SECONDS * 1000;
      const signed = await cloud.getTempFileURL({ fileList: ids, maxAge: MAX_AGE_SECONDS });
      if (!signed || !Array.isArray(signed.fileList)) throw new Error('图片链接读取失败，请重试');
      const wanted = new Set(ids), urls = {}, expiresAt = {};
      for (const file of signed.fileList) {
        if (!file || !wanted.has(file.fileID) || file.status !== 0
          || typeof file.tempFileURL !== 'string' || !file.tempFileURL) continue;
        urls[file.fileID] = file.tempFileURL;
        expiresAt[file.fileID] = urlExpiry(file.tempFileURL, fallback);
      }
      return { fileList: signed.fileList, urls, expiresAt };
    }
  };
};

module.exports.MAX_AGE_SECONDS = MAX_AGE_SECONDS;
