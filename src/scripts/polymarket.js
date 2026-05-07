const { DataCleaner } = require('../cleaner/index');
const { PolymarketParser } = require('../cleaner/polymarket-parser');

// ============================================================
// 数据来源总览 (Polymarket 体育赛事赔率)
// ============================================================
// HTTP API (静态/轮询):
//   polymarket.com/zh/sports/soccer/games   HTML + __NEXT_DATA__ SSR
//     ├─ dehydratedState.queries[]            React Query 缓存快照
//     │   ├─ leaguesWithUpcomingGames        待开始的联赛列表 (leagueCode[])
//     │   ├─ parentToChildEventIds           "{league}-{team1}-{team2}-{date"[]
//     │   ├─ sportsVolumes                   联赛交易量  {league: volume}
//     │   ├─ sportsPopularCounts             联赛热度    {league: count}
//     │   └─ /api/tags                       体育标签列表
//     ├─ initialState                        赛事详情（Redux 状态/原始数据）
//     └─ collectionPageSchemaData            SEO/LD+JSON 结构化数据
//   polymarket.com/api/tags/filtered          标签过滤
//   clob.polymarket.com/books                 订单簿 (bids/asks)
//   clob.polymarket.com/last-trades-prices    最新成交价
//   gamma-api.polymarket.com/is-logged-in     认证状态
//   gamma-api.polymarket.com/comments         用户评论
//
// WebSocket (实时推送) — 记录在 logs/<name>/network_*.ndjson:
//   sports-api.polymarket.com/ws              赛事实时比分/状态
//     ← {"gameId","leagueAbbreviation","homeTeam","awayTeam","status","score","live","ended"}
//   ws-live-data.polymarket.com/              实时交易记录
//     ← {"connection_id","payload":{"asset","price","outcome","eventSlug","name",...}}
//   ws-subscriptions-frontend-clob.../ws/market  订单簿实时更新
//     ← {"market","asset_id","bids","asks"} / {"market","price_changes":[...]}
//   nexus-websocket-a.intercom.io             客服推送（忽略）
//
// 数据流向:
//   SSR 初始化 → WS 订阅 → WS 实时推送 → 持久化
//   赛事列表来自 SSR; 比分/赔率变化来自 WS
// ============================================================

const WAIT_INITIAL = 5000;
const WAIT_API = 12000;
const BODY_PREVIEW_LEN = 200;
const RESP_PREVIEW_LEN = 300;
const GAMMA_PREVIEW_LEN = 500;
const WS_PREVIEW_LEN = 200;
const URL_PREVIEW_LEN = 150;
const GAMMA_URL_LEN = 100;

module.exports = {
  config: {
    name: 'polymarket-sports',
    url: 'https://polymarket.com/zh/sports/soccer/games',
    waitUntil: 'domcontentloaded',
    collectCookies: true,
    timeout: 60000,
    windowVars: [
      'document.title',
      'location.href',
      'location.hostname',
      'location.pathname',
    ],
    httpFilter: (url) => {
      return url.includes('gamma-api') || url.includes('sports-api') || url.includes('data-api') || url.includes('clob') || url.includes('/api/') || url.includes('graphql') || url.includes('polymarket.com/zh/');
    },
  },

  async execute(ctx) {
    const { page, http, cookies, capture, writer, logger } = ctx;
    const cleaner = new DataCleaner();

    logger.info('页面已加载', { url: page.url() });
    await page.waitForTimeout(WAIT_INITIAL);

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

    if (nextData) {
      const ssrDeepDive = await page.evaluate(() => {
        try {
          const el = document.getElementById('__NEXT_DATA__');
          if (!el) return null;
          const data = JSON.parse(el.textContent || '{}');
          const pp = data.props?.pageProps || {};

          const querySamples = {};
          const queries = pp.dehydratedState?.queries || [];
          for (const q of queries) {
            const key = Array.isArray(q.queryKey) ? JSON.stringify(q.queryKey[0]).substring(0, 50) : String(q.queryKey).substring(0, 50);
            const stateData = q.state?.data;
            if (Array.isArray(stateData)) {
              const first = stateData[0];
              if (first && typeof first === 'object') {
                querySamples[key] = `Array(${stateData.length}) keys:${Object.keys(first).slice(0,6).join(',')}`;
              } else {
                querySamples[key] = `Array(${stateData.length})[${typeof stateData[0]}]`;
              }
            } else if (stateData && typeof stateData === 'object') {
              const keys = Object.keys(stateData).slice(0, 8);
              querySamples[key] = `{${keys.join(',')}}`;
            } else {
              querySamples[key] = typeof stateData;
            }
          }

          const schema = pp.collectionPageSchemaData || {};
          const eventsArr = schema.events || [];
          const schemaEvents = Array.isArray(eventsArr) ? eventsArr : [];

          const schemaSample = schemaEvents.slice(0, 3).map(e => ({
            name: (e.name || e.title || '').substring(0, 50),
            date: e.startDate || e.date || '',
            league: e.league || e.sport || '',
          }));

          const matchCards = document.querySelectorAll('[class*="event"], [class*="match"], [class*="game"], [class*="card"], a[href*="event"]');
          const cardTexts = [];
          matchCards.forEach(el => {
            const text = el.textContent.trim().substring(0, 60);
            if (text.length > 10 && !cardTexts.includes(text)) cardTexts.push(text);
          });

          return {
            pagePropsKeys: Object.keys(pp),
            initType: typeof pp.initialState + (typeof pp.initialState === 'string' ? `(${pp.initialState.substring(0,30)}...)` : ''),
            querySamples,
            schemaTotalEvents: schemaEvents.length,
            schemaSample,
            domCardCount: cardTexts.length,
            domCardSamples: cardTexts.slice(0, 10),
          };
        } catch (e) { return { error: e.message }; }
      });
      capture('SSR 深度探测', ssrDeepDive);
      logger.info('SSR 探测', { data: ssrDeepDive });
    }

    const ssrData = await page.evaluate(() => {
      try {
        const el = document.getElementById('__NEXT_DATA__');
        if (!el) return null;
        return JSON.parse(el.textContent || '{}');
      } catch {
        return null;
      }
    });

    const pageProps = ssrData?.props?.pageProps || {};
    const queries = pageProps.dehydratedState?.queries || [];
    const initialState = pageProps.initialState;

    if (initialState) {
      const keys = Object.keys(initialState).slice(0, 30);
      capture('initialState 键', keys);
      const initEvents = keys.filter(k => k.includes('event') || k.includes('match') || k.includes('game') || k.includes('market'));
      if (initEvents.length > 0) {
        logger.info('initialState 赛事键', { keys: initEvents });
      }
    }

    for (const q of queries) {
      const qkey = Array.isArray(q.queryKey) ? q.queryKey[0] : q.queryKey;
      if (qkey === 'parentToChildEventIds' && Array.isArray(q.state?.data)) {
        const events = q.state.data.filter(Boolean).slice(0, 20);
        capture('赛事事件ID', events);
        logger.info('赛事事件', { count: q.state.data.length, samples: events.slice(0, 5) });
      }
      if (qkey === 'sportsPopularCounts' && typeof q.state?.data === 'object') {
        const sorted = Object.entries(q.state.data).sort((a, b) => b[1] - a[1]).slice(0, 10);
        capture('最热门联赛', Object.fromEntries(sorted));
        logger.info('热门联赛', { data: sorted });
      }
      if (qkey === '/api/tags' && Array.isArray(q.state?.data)) {
        const tagNames = q.state.data.map(t => t.label || t.name || t.slug || t).filter(Boolean).slice(0, 15);
        capture('体育标签', tagNames);
      }
    }

    logger.info('等待 API 数据加载...');
    await page.waitForTimeout(WAIT_API);

    const allReqs = http.getAll();
    capture('API 请求总数', allReqs.length);

    const apiGroups = {};
    for (const r of allReqs) {
      try {
        const host = new URL(r.url).hostname;
        if (!apiGroups[host]) apiGroups[host] = [];
        apiGroups[host].push({
          method: r.method,
          url: r.url,
          status: r.response?.status,
          body: r.body ? r.body.substring(0, BODY_PREVIEW_LEN) : null,
          responseBody: r.response?.body
            ? (r.response.body.length > RESP_PREVIEW_LEN ? r.response.body.substring(0, RESP_PREVIEW_LEN) + '...' : r.response.body)
            : null,
        });
      } catch {}
    }
    capture('API 分组', Object.keys(apiGroups));

    for (const [host, reqs] of Object.entries(apiGroups)) {
      logger.info(`域名: ${host}`, { 请求数: reqs.length });
      for (const r of reqs.slice(0, 5)) {
        logger.info(`  ${r.method} ${r.status} ${r.url.substring(0, URL_PREVIEW_LEN)}`);
      }
    }

    const gammaReqs = allReqs.filter(r => r.url.includes('gamma-api'));
    capture('Gamma API 请求数', gammaReqs.length);

    for (const r of gammaReqs) {
      if (r.response?.body) {
        const bodyPreview = r.response.body.length > GAMMA_PREVIEW_LEN
          ? r.response.body.substring(0, GAMMA_PREVIEW_LEN) + '...'
          : r.response.body;
        logger.info(`Gamma 响应 [${r.url.substring(0, GAMMA_URL_LEN)}]`, { body: bodyPreview });
      }
    }

    const wsUrls = allReqs.filter(r => r.url.startsWith('ws://') || r.url.startsWith('wss://'));
    capture('WebSocket 连接', wsUrls.length);
    if (wsUrls.length > 0) {
      const wsDetail = wsUrls.map(u => ({ url: u.url.substring(0, 100), status: u.response?.status }));
      capture('WS 连接详情', wsDetail);
      logger.info('WS 连接', { connections: wsDetail });
    }

    const allCookies = await cookies.pull();
    capture('Cookie 数', allCookies.length);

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

    logger.info('正在清洗赛事数据...');
    cleaner.processRequests(allReqs, 'polymarket');

    const parser = ctx.engineParser || new PolymarketParser();
    let srMatchCount = 0;
    let gammaEventCount = 0;

    if (ssrData) {
      const srMatches = parser.parseSSRData(ssrData);
      if (srMatches.length > 0) {
        cleaner.addMatches(srMatches);
        srMatchCount = srMatches.length;
        logger.info('从 SSR 数据解析赛事', { count: srMatchCount });
        const structured = parser.toStructuredJSON(cleaner.getMatches());
        const jsonPath = writer.saveJSON('matches.json', structured, 'polymarket');
        logger.info('结构化赛事数据已保存', { path: jsonPath });
      }
    }

    if (queries.length > 0 && ssrData && srMatchCount === 0) {
      const oldMatches = parser.parseEventsFromNextJS(ssrData);
      if (oldMatches.length > 0) {
        cleaner.addMatches(oldMatches);
        logger.info('从 Next.js SSR (旧格式) 解析赛事', { count: oldMatches.length });
      }
    }

    for (const r of allReqs) {
      if (!r.url.includes('gamma-api')) continue;
      const body = r.response?.body || r.responseBody || '';
      if (!body || body.length < 20) continue;
      try {
        const json = JSON.parse(body);
        if (Array.isArray(json) && json.length > 0 && json[0].title && json[0].markets) {
          const parsed = parser.parseGammaEvents(json);
          if (parsed.length > 0) {
            cleaner.addMatches(parsed);
            gammaEventCount += parsed.length;
          }
        }
      } catch {}
    }
    if (gammaEventCount > 0) {
      logger.info('从 Gamma API 解析赛事', { count: gammaEventCount });
    }

    const matches = cleaner.getMatches();
    if (matches.length > 0) {
      console.log(cleaner.render(`Polymarket 体育赛事赔率表`));
      writer.saveJSON('matches.json', cleaner.toJSON(), 'polymarket');
    } else {
      logger.info('暂未解析到赛事数据，原始 API 请求已保存');
    }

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
      : req.url.includes('sports-api') ? 'SportsAPI'
      : req.url.includes('data-api') ? 'DataAPI'
      : req.url.includes('clob') ? 'CLOB'
      : 'Other';

    if (['GammaAPI', 'SportsAPI', 'DataAPI', 'CLOB'].includes(host)) {
      ctx.logger.info(`[${host}] ${req.method} ${req.url.substring(0, 180)}`);
      if (req.body) ctx.logger.info(`  请求体: ${req.body.substring(0, 200)}`);
    }
  },

  onResponse(ctx, req, res) {
    const path = req.url.split('?')[0];
    if (req.url.includes('gamma-api') && res.body) {
      const preview = res.body.length > GAMMA_PREVIEW_LEN ? res.body.substring(0, GAMMA_PREVIEW_LEN) + '...' : res.body;
      ctx.logger.info(`[GammaAPI] ${res.status} ${path}`, { body: preview });
    }
    if (req.url.includes('sports-api') && res.body) {
      const preview = res.body.length > GAMMA_PREVIEW_LEN ? res.body.substring(0, GAMMA_PREVIEW_LEN) + '...' : res.body;
      ctx.logger.info(`[SportsAPI] ${res.status} ${path}`, { body: preview });
    }
    if (req.url.includes('data-api') && res.body) {
      const preview = res.body.length > GAMMA_PREVIEW_LEN ? res.body.substring(0, GAMMA_PREVIEW_LEN) + '...' : res.body;
      ctx.logger.info(`[DataAPI] ${res.status} ${path}`, { body: preview });
    }
    if (req.url.includes('clob') && res.body) {
      const preview = res.body.length > GAMMA_PREVIEW_LEN ? res.body.substring(0, GAMMA_PREVIEW_LEN) + '...' : res.body;
      ctx.logger.info(`[CLOB] ${res.status} ${path}`, { body: preview });
    }
  },
};
