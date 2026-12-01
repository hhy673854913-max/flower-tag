// 云函数入口文件
const cloud = require('wx-server-sdk')
const crypto = require('crypto')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
// fileID 由 accessGate 用 @cloudbase/node-sdk getUploadMetadata 预生成（预约态），
// wx-server-sdk downloadFile 无法解析（报 503003 storage file not exists），下载必须走同体系。
const storage = require('@cloudbase/node-sdk').init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const accounts = db.collection('accessAccounts')

function hash(value) {
  return crypto.createHash('sha256').update(value).digest('hex')
}

function filePrefix(openid) {
  return 'userFiles/' + hash(openid) + '/'
}

async function getAccount(openid) {
  try {
    const result = await accounts.where({ _id: openid }).limit(1).get()
    return result.data[0] || null
  } catch (error) {
    const message = String(error && error.message || error || '')
    if (/collection not exists|COLLECTION_NOT_EXIST|Db or Table not exist/i.test(message)) {
      return null
    }
    throw error
  }
}

async function isAdmin(openid) {
  if (!openid) return false
  const envAdmins = (process.env.ADMIN_OPENIDS || '')
    .split(',')
    .map(item => item.trim())
    .filter(Boolean)
  if (envAdmins.includes(openid)) return true
  try {
    const result = await db.collection('admins').where({ openid }).limit(1).get()
    return result.data.length > 0
  } catch (error) {
    const message = String(error && error.message || error || '')
    if (/collection not exists|COLLECTION_NOT_EXIST|Db or Table not exist/i.test(message)) {
      return false
    }
    throw error
  }
}

async function checkUploadAccess(fileID) {
  const openid = cloud.getWXContext().OPENID
  if (!openid) {
    return { ok: false, error: '无法识别当前微信用户' }
  }
  const [admin, account] = await Promise.all([isAdmin(openid), getAccount(openid)])
  const activated = admin || !!(account && account.activated === true && !account.cleanupPending)
  if (!activated) {
    return { ok: false, error: '账号未开通或图片不属于当前账号' }
  }
  const prefix = '/' + filePrefix(openid)
  if (typeof fileID !== 'string' || fileID.indexOf(prefix) < 0) {
    return { ok: false, error: '账号未开通或图片不属于当前账号' }
  }
  return { ok: true }
}

// 云函数入口函数
exports.main = async (event = {}) => {
  const { fileID, jobId } = event;
  const openid = cloud.getWXContext().OPENID;
  try {
    const access = await checkUploadAccess(fileID);
    if (!access.ok) return { ok: false, accessDenied: true, error: access.error };
    if (typeof jobId !== 'string' || !/^[a-f0-9]{64}$/.test(jobId)) throw new Error('请更新小程序并登记上传任务');
    // 主图链路支持分阶段审核：thumb 只审缩略图、original 只审原图；缺省保持双图同审的旧行为（附加图沿用）。
    if (event.phase !== undefined && !['thumb', 'original'].includes(event.phase)) throw new Error('审核阶段参数无效');
    const read = async (source, name, id) => (await source.collection(name).where({ _id: id }).limit(1).get()).data[0];
    const job = await read(db, 'uploadJobs', jobId);
    if (!job || job.ownerOpenid !== openid || job.state !== 'pending') throw new Error('图片任务已失效');
    const session = await read(db, 'uploadJobs', job.sessionId);
    const account = await getAccount(openid);
    if (!session || session.state !== 'open' || session.expiresAt <= Date.now()
      || !account || account.uploadVersion !== session.uploadVersion) throw new Error('图片任务已失效');
    const originalDone = !!(job.audit && job.audit.originalHash);
    const thumbDone = !!(job.audit && job.audit.thumbHash);
    let phase = event.phase;
    if (!phase) {
      if (fileID === job.thumbFileID) phase = originalDone ? 'thumb' : 'auto';
      else if (fileID === job.fileID) phase = thumbDone ? 'original' : 'auto';
      else throw new Error('图片任务已失效');
    } else if (fileID !== (phase === 'thumb' ? job.thumbFileID : job.fileID)) throw new Error('图片任务已失效');
    const targets = phase === 'thumb' ? [job.thumbFileID] : phase === 'original' ? [job.fileID] : [job.fileID, job.thumbFileID];
    const hashes = [];
    const Jimp = require('jimp');
    const sizeOf = require('image-size');
    // 审核必须基于服务端下载的实际字节，不能用客户端提供的良性缩略图替代原图审核。
    for (const id of targets) {
      let buffer;
      try {
        const result = await storage.downloadFile({ fileID: id });
        buffer = result.fileContent;
      } catch (error) {
        const message = String(error && (error.errMsg || error.message) || '');
        if (/not.?exist|not.?found|503003/i.test(message)) {
          throw new Error('图片上传未完成，请重新上传');
        }
        throw new Error('图片下载失败，请重试');
      }
      if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > 20 * 1024 * 1024) throw new Error('图片需小于 20MB');
      const info = sizeOf(buffer);
      if (!['jpg', 'png'].includes(info.type)) throw new Error('仅支持 JPG、PNG 图片');
      if (!info.width || !info.height || info.width * info.height > 20000000) throw new Error('图片像素过大，请使用省流模式重试');
      // 客户端归档原图已压到 ≤1MB/最长边1600（与审核副本同规格），直接送审跳过 Jimp 重编码；
      // 仅对超出规格的旧路径/附加图回退 Jimp 生成审核副本。
      let media = buffer;
      const needsRecode = info.type !== 'jpg' || buffer.length > 1024 * 1024
        || Math.max(info.width, info.height) > 1600;
      if (needsRecode) {
        const image = await Jimp.read(buffer);
        if (Math.max(image.bitmap.width, image.bitmap.height) > 1600) image.scaleToFit(1600, 1600);
        media = await image.quality(75).getBufferAsync(Jimp.MIME_JPEG);
      }
      if (!media.length || media.length > 1024 * 1024) throw new Error('审核副本过大，请使用省流模式重试');
      const result = await cloud.openapi.security.imgSecCheck({ media: { contentType: 'image/jpeg', value: media } });
      if (!result || Number(result.errCode) !== 0) {
        if (result && Number(result.errCode) === 87014) return { ok: false, isViolated: true, error: '图片包含违规内容' };
        throw new Error('安全检测暂不可用，请重试');
      }
      hashes.push(hash(buffer));
    }
    await db.runTransaction(async tx => {
      const current = await read(tx, 'uploadJobs', jobId);
      const s = await read(tx, 'uploadJobs', job.sessionId);
      const a = await read(tx, 'accessAccounts', openid);
      if (!current || current.state !== 'pending' || current.fileID !== job.fileID || current.thumbFileID !== job.thumbFileID
        || !s || s.state !== 'open' || s.expiresAt <= Date.now() || !a || a.uploadVersion !== s.uploadVersion
        || !(await isAdmin(openid) || (a.activated === true && !a.cleanupPending))) throw new Error('图片任务已失效');
      const audit = { version: 1, uploadVersion: s.uploadVersion, checkedAt: Date.now() };
      const previous = current.audit || {};
      if (phase === 'thumb') {
        audit.thumbHash = hashes[0];
        audit.thumbAt = Date.now();
        if (previous.originalHash && previous.uploadVersion === s.uploadVersion) {
          audit.originalHash = previous.originalHash;
          audit.originalAt = previous.originalAt;
        }
      } else if (phase === 'original') {
        if (!previous.thumbHash || previous.uploadVersion !== s.uploadVersion) throw new Error('请先完成缩略图安全审核');
        audit.thumbHash = previous.thumbHash;
        audit.thumbAt = previous.thumbAt;
        audit.originalHash = hashes[0];
        audit.originalAt = Date.now();
      } else {
        audit.originalHash = hashes[0];
        audit.thumbHash = hashes[1];
        audit.originalAt = Date.now();
        audit.thumbAt = audit.originalAt;
      }
      await tx.collection('uploadJobs').doc(jobId).update({ data: { audit } });
      await tx.collection('uploadJobs').doc(s._id).update({ data: { revision: (s.revision || 0) + 1 } });
    });
    return { ok: true };
  } catch (error) {
    if (Number(error.errCode || error.errcode) === 87014) return { ok: false, isViolated: true, error: '图片包含违规内容' };
    return { ok: false, error: '安全检测未完成：' + (error.message || '请稍后重试') };
  }
};
