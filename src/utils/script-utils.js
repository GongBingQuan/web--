/**
 * 脚本通用工具方法
 *
 * @module script-utils
 */

const DEFAULT_PREVIEW_LEN = 200;

/**
 * 按域名分组 HTTP 请求
 *
 * @param {Array} allReqs - http.getAll() 原始请求列表
 * @param {Object} [options] - 配置
 * @param {number} [options.bodyLen=200] - 请求体预览长度
 * @param {number} [options.respLen=300] - 响应体预览长度
 * @returns {Object} hostname → {method, url, status, body, responseBody}[]
 */
function groupRequestsByDomain(allReqs, options = {}) {
  const bodyLen = options.bodyLen || DEFAULT_PREVIEW_LEN;
  const respLen = options.respLen || 300;
  const groups = {};

  for (const r of allReqs) {
    try {
      const host = new URL(r.url).hostname;
      if (!groups[host]) groups[host] = [];
      groups[host].push({
        method: r.method,
        url: r.url,
        status: r.response?.status || null,
        body: r.body ? r.body.substring(0, bodyLen) : null,
        responseBody: r.response?.body
          ? (r.response.body.length > respLen ? r.response.body.substring(0, respLen) + '...' : r.response.body)
          : null,
      });
    } catch {}
  }
  return groups;
}

/**
 * 按域名分组的调试日志输出
 *
 * @param {Object} logger - ctx.logger
 * @param {Array} allReqs - http.getAll() 原始请求列表
 * @param {Object} [options] - 配置
 * @param {number} [options.urlLen=150] - URL 截断长度
 * @param {number} [options.maxPerDomain=5] - 每个域名最多打印的请求数
 */
function logApiRequests(logger, allReqs, options = {}) {
  const urlLen = options.urlLen || 150;
  const maxPerDomain = options.maxPerDomain || 5;
  const groups = groupRequestsByDomain(allReqs, options);

  for (const [host, reqs] of Object.entries(groups)) {
    logger.info(`域名: ${host}`, { 请求数: reqs.length });
    for (const r of reqs.slice(0, maxPerDomain)) {
      logger.info(`  ${r.method} ${r.status} ${r.url.substring(0, urlLen)}`);
    }
  }
}

/**
 * 提取 WebSocket 连接信息
 *
 * @param {Array} allReqs - http.getAll() 原始请求列表
 * @returns {{ urls: Object[], count: number }}
 */
function extractWsUrls(allReqs) {
  const wsUrls = allReqs.filter(r => r.url.startsWith('ws://') || r.url.startsWith('wss://'));
  return {
    count: wsUrls.length,
    urls: wsUrls.map(u => ({ url: u.url.substring(0, 100), status: u.response?.status })),
  };
}

/**
 * 保存标准输出文件
 *
 * @param {Object} writer - ctx.writer
 * @param {string} subdir - data/<subdir> 子目录
 * @param {Object} outputs - 输出项
 * @param {Object} [outputs.result] - 运行结果对象（存为 <name>_result.json）
 * @param {string} [outputs.resultName] - 结果文件名，默认 '<subdir>_result.json'
 * @param {Array} [outputs.cookies] - Cookie 列表
 * @param {Array} [outputs.requests] - 请求列表
 * @returns {string[]} 保存的文件路径列表
 */
function saveStandardOutputs(writer, subdir, outputs) {
  const saved = [];
  if (outputs.result) {
    const name = outputs.resultName || `${subdir}_result.json`;
    const p = writer.saveJSON(name, outputs.result, subdir);
    saved.push(p);
  }
  if (outputs.cookies) {
    const p = writer.saveJSON('cookies.json', outputs.cookies, subdir);
    saved.push(p);
  }
  if (outputs.requests) {
    const p = writer.saveRequests(outputs.requests, `${subdir}/requests`);
    saved.push(p);
  }
  return saved;
}

module.exports = {
  groupRequestsByDomain,
  logApiRequests,
  extractWsUrls,
  saveStandardOutputs,
};
