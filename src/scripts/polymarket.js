// polymarket 体育赛事实时监听脚本
// 监听 https://polymarket.com/zh/sports/live 的所有 API 请求、WebSocket 和页面状态
//
// 注意: 该网站在国内被屏蔽 (ERR_CONNECTION_CLOSED)，需要代理/VPN 才能访问
// 运行: node src/index.js --script src/scripts/polymarket.js --url https://polymarket.com/zh/sports/live --headed

module.exports = {
  config: {
    name: 'polymarket-sports',
    url: 'https://polymarket.com/zh/sports/live',
    waitUntil: 'domcontentloaded',
    collectCookies: true,
    windowVars: [
      'document.title',
      'location.href',
      'location.hostname',
      'location.pathname',
    ],
    httpFilter: (url) => {
      return url.includes('gamma-api') || url.includes('data-api') || url.includes('clob') || url.includes('polymarket');
    },
  },

  async execute(ctx) {
    const { page, window: w, http, cookies, capture, writer, logger } = ctx;

    logger.info('页面已加载', { url: page.url() });
    await page.waitForTimeout(3000);

    // 尝试读取 Next.js 的 SSR 数据
    const nextData = await page.evaluate(() => {
      try {
        const el = document.getElementById('__NEXT_DATA__');
        if (!el) return null;
        const data = JSON.parse(el.textContent || '{}');
        return {
          page: data.page || '',
          query: data.query || {},
          buildId: data.buildId || '',
          isFallback: data.isFallback,
          propsKeys: data.props ? Object.keys(data.props.pageProps || {}) : [],
        };
      } catch {
        return null;
      }
    });
    capture('Next.js 数据', nextData);
    logger.info('Next.js 构建ID', { buildId: nextData?.buildId });

    // 提取 React props 中的体育赛事数据
    const sportsData = await page.evaluate(() => {
      try {
        const el = document.getElementById('__NEXT_DATA__');
        if (!el) return null;
        const data = JSON.parse(el.textContent || '{}');
        const pageProps = data.props?.pageProps || {};
        const keys = Object.keys(pageProps);
        const result = {};
        for (const key of keys) {
          const val = pageProps[key];
          if (Array.isArray(val) && val.length > 0) {
            result[key] = val.slice(0, 3).map(item => {
              if (typeof item === 'object') {
                return Object.keys(item).slice(0, 10).reduce((acc, k) => {
                  const v = item[k];
                  acc[k] = typeof v === 'object' ? (Array.isArray(v) ? `[Array(${v.length})]` : '{...}') : v;
                  return acc;
                }, {});
              }
              return item;
            });
            result[`${key}_count`] = val.length;
          } else if (typeof val === 'object' && val !== null) {
            const subKeys = Object.keys(val).slice(0, 10);
            result[key] = subKeys.reduce((acc, k) => {
              const v = val[k];
              acc[k] = typeof v === 'object' ? (Array.isArray(v) ? `[Array(${v.length})]` : '{...}') : v;
              return acc;
            }, {});
          } else if (val !== undefined && val !== null) {
            result[key] = val;
          }
        }
        return result;
      } catch {
        return null;
      }
    });
    capture('页面数据', sportsData);

    // 等待并捕获 API 请求
    logger.info('等待 API 数据加载...');
    await page.waitForTimeout(5000);

    const allReqs = http.getAll();
    capture('API 请求总数', allReqs.length);

    // 按 API 域名分组
    const apiGroups = {};
    for (const r of allReqs) {
      try {
        const host = new URL(r.url).hostname;
        if (!apiGroups[host]) apiGroups[host] = [];
        apiGroups[host].push({
          method: r.method,
          url: r.url,
          status: r.response?.status,
          body: r.body ? r.body.substring(0, 200) : null,
          responseBody: r.response?.body
            ? (r.response.body.length > 300 ? r.response.body.substring(0, 300) + '...' : r.response.body)
            : null,
        });
      } catch {}
    }
    capture('API 分组', Object.keys(apiGroups));

    for (const [host, reqs] of Object.entries(apiGroups)) {
      logger.info(`域名: ${host}`, { 请求数: reqs.length });
      for (const r of reqs.slice(0, 5)) {
        logger.info(`  ${r.method} ${r.status} ${r.url.substring(0, 150)}`);
      }
    }

    // 提取 gamma-api 的 events/markets 数据
    const gammaReqs = allReqs.filter(r => r.url.includes('gamma-api'));
    capture('Gamma API 请求数', gammaReqs.length);

    for (const r of gammaReqs) {
      if (r.response?.body) {
        const bodyPreview = r.response.body.length > 500
          ? r.response.body.substring(0, 500) + '...'
          : r.response.body;
        logger.info(`Gamma 响应 [${r.url.substring(0, 100)}]`, { body: bodyPreview });
      }
    }

    // 检查 WebSocket 连接
    const wsUrls = allReqs.filter(r => r.url.startsWith('ws://') || r.url.startsWith('wss://'));
    capture('WebSocket 连接', wsUrls.length);

    try {
      await page.evaluate(() => {
        const origSend = WebSocket.prototype.send;
        WebSocket.prototype.send = function(data) {
          console.log('[WS_SEND]', typeof data === 'string' ? data.substring(0, 200) : '[binary]');
          return origSend.call(this, data);
        };
      });
      logger.info('WebSocket 监听已注入');
    } catch (err) {
      logger.warn('WebSocket 注入失败', { error: err.message });
    }

    // 拉取 cookies
    const allCookies = await cookies.pull();
    capture('Cookie 数', allCookies.length);

    // 写入数据文件
    const result = {
      url: page.url(),
      title: await page.title(),
      nextBuildId: nextData?.buildId,
      apiCount: allReqs.length,
      gammaCount: gammaReqs.length,
      wsCount: wsUrls.length,
      cookieCount: allCookies.length,
      domains: Object.keys(apiGroups),
    };

    const resultPath = writer.saveJSON('polymarket_result.json', result, 'polymarket');
    logger.info('结果已写入', { path: resultPath });

    const apiPath = writer.saveRequests(allReqs, 'polymarket');
    logger.info('API 请求已写入', { path: apiPath });

    const cookiesPath = writer.saveJSON('cookies.json', allCookies, 'polymarket');
    logger.info('Cookie 已写入', { path: cookiesPath });

    return result;
  },

  onRequest(ctx, req) {
    const host = req.url.includes('gamma-api') ? 'GammaAPI'
      : req.url.includes('data-api') ? 'DataAPI'
      : req.url.includes('clob') ? 'CLOB'
      : req.url.startsWith('ws') ? 'WS'
      : 'Other';

    if (['GammaAPI', 'DataAPI', 'CLOB'].includes(host)) {
      ctx.logger.info(`[${host}] ${req.method} ${req.url.substring(0, 180)}`);
      if (req.body) ctx.logger.info(`  请求体: ${req.body.substring(0, 200)}`);
    }
  },

  onResponse(ctx, req, res) {
    if (req.url.includes('gamma-api') && res.body) {
      const sportEvents = res.body.includes('"events"') || res.body.includes('"markets"');
      if (sportEvents) {
        const preview = res.body.length > 400 ? res.body.substring(0, 400) + '...' : res.body;
        ctx.logger.info(`[体育数据] ${req.url.split('?')[0]}`, { body: preview });
      }
    }
  },
};
