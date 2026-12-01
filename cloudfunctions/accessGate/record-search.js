// 作品向量检索：embedding 生成与 searchRecords。
// embedding 无云开发内置接口，固定走 DashScope 兼容端点；密钥只存云函数环境变量。
const https = require('https');

const DIMENSIONS = () => {
  const value = Number(process.env.EMBED_DIMENSIONS || 1024);
  return Number.isSafeInteger(value) && value > 0 && value <= 4096 ? value : 1024;
};

function embedConfig() {
  const base = (process.env.EMBED_BASE_URL || '').trim().replace(/\/+$/, '');
  const key = (process.env.EMBED_API_KEY || '').trim();
  const model = (process.env.EMBED_MODEL || '').trim();
  return base && key && model ? { base, key, model } : null;
}

function postJson(url, headers, body, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const payload = JSON.stringify(body);
    const req = https.request(url, {
      method: 'POST',
      headers: Object.assign({
        'Content-Type': 'application/json',
        'Content-Length': Buffer.byteLength(payload)
      }, headers)
    }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        if (res.statusCode < 200 || res.statusCode >= 300) {
          reject(new Error('embedding http ' + res.statusCode));
          return;
        }
        try { resolve(JSON.parse(text)); }
        catch (_) { reject(new Error('embedding 响应无效')); }
      });
    });
    const timer = setTimeout(() => { req.destroy(); reject(new Error('embedding 请求超时')); }, timeoutMs);
    req.on('error', error => { clearTimeout(timer); reject(error); });
    req.on('close', () => clearTimeout(timer));
    req.end(payload);
  });
}

// 文本向量化；未配置或失败返回 null，调用方据此降级。
async function embedText(text) {
  const config = embedConfig();
  const input = typeof text === 'string' ? text.trim() : '';
  if (!config || !input) return null;
  try {
    const result = await postJson(config.base + '/embeddings',
      { Authorization: 'Bearer ' + config.key },
      { model: config.model, input: input.slice(0, 2000), dimensions: DIMENSIONS() });
    const vector = result && result.data && result.data[0] && result.data[0].embedding;
    if (!Array.isArray(vector) || vector.length !== DIMENSIONS()
      || vector.some(v => typeof v !== 'number' || !Number.isFinite(v))) return null;
    return vector;
  } catch (_) {
    return null;
  }
}

function cosine(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || !a.length) return -1;
  let dot = 0, na = 0, nb = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  if (!na || !nb) return -1;
  return dot / (Math.sqrt(na) * Math.sqrt(nb));
}

// 作品检索语料：标签 + 说明，供向量与关键字两种模式共用。
// 维度以自然语言短句展开（如「主花是玫瑰」「风格为韩式」），
// 既丰富向量语义，也让关键字降级能命中「主花」「风格」等维度词。
function recordText(record) {
  const parts = [];
  const flowersMain = (record.flowersMain || []).join(' ');
  const flowersSub = (record.flowersSub || []).join(' ');
  const flowersLeaf = (record.flowersLeaf || []).join(' ');
  if (flowersMain) parts.push('主花是' + flowersMain);
  if (flowersSub) parts.push('辅花是' + flowersSub);
  if (flowersLeaf) parts.push('叶材是' + flowersLeaf);
  if (record.colors && record.colors.length) parts.push('颜色为' + record.colors.join(' '));
  if (record.colorScheme) parts.push('色系为' + record.colorScheme);
  if (record.category) parts.push('种类是' + record.category);
  if (record.style) parts.push('风格为' + record.style);
  if (record.occasion && record.occasion.length) parts.push('用途为' + record.occasion.join(' '));
  if (record.description) parts.push(record.description);
  return parts.join('，').toLowerCase();
}

function keywordMatch(record, query) {
  const text = recordText(record);
  // 按空白与常见分隔拆词，任一关键词命中即算匹配（模糊兜底）。
  return query.toLowerCase().split(/[\s,，、;；]+/).filter(Boolean)
    .some(word => text.includes(word));
}

module.exports = function ({ db, works, ownedWhere, fail }) {
  // 写入/更新说明后生成向量；失败不阻断主流程，留空由后续更新补齐。
  async function refreshEmbedding(recordId, tags) {
    const vector = await embedText(recordText(Object.assign({}, tags)));
    if (!vector) return;
    try { await works.doc(recordId).update({ data: { embedding: vector } }); }
    catch (_) { /* 向量补齐失败不影响已保存的标签 */ }
  }

  async function searchRecords(event, openid) {
    const query = typeof event.query === 'string' ? event.query.trim() : '';
    if (!query || [...query].length > 100) fail('搜索关键字无效');
    const limit = Math.max(1, Math.min(200, Math.floor(Number(event.limit) || 60)));
    const rows = (await works.where(db.command.and([
      ownedWhere(openid), { deleting: db.command.neq(true) }
    ])).orderBy('createdAt', 'desc').limit(1000).get()).data;
    const queryVector = await embedText(query);
    if (queryVector) {
      const scored = rows
        .map(r => ({ id: r._id, score: cosine(queryVector, r.embedding) }))
        .filter(item => item.score >= 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, limit);
      // 向量可用但作品尚未生成向量时，结果可能为空；仍按向量模式返回，由前端提示。
      return { ok: true, recordIds: scored.map(item => item.id), mode: 'vector' };
    }
    return { ok: true, recordIds: rows.filter(r => keywordMatch(r, query)).map(r => r._id).slice(0, limit), mode: 'keyword' };
  }

  return { refreshEmbedding, searchRecords };
};
