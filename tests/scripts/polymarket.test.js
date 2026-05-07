const { describe, it, before } = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');

const SCRIPT_PATH = path.resolve(__dirname, '../../src/scripts/polymarket.js');

let script;

const SAMPLE_NEXT_DATA = {
  page: '/zh/sports/soccer/games',
  query: { slug: ['soccer', 'games'] },
  buildId: 'abc123build',
  isFallback: false,
  propsKeys: ['pageProps', '__N_SSP'],
};

const SAMPLE_PAGE_PROPS = {
  dehydratedState: {
    queries: [
      {
        state: {
          data: {
            events: [
              {
                id: 'evt001',
                title: '曼城 vs 皇马',
                league: { name: '欧冠' },
                team1: '曼城',
                team2: '皇马',
                oddsTeam1: 1.85,
                oddsDraw: 3.50,
                oddsTeam2: 4.00,
                matchTime: '2026-05-06 03:00',
              },
            ],
          },
        },
      },
    ],
  },
  events: ['evt001'],
  topEvents: ['evt001'],
};

function makeMockPage(nextDataResult, sportsDataResult) {
  const evaluateCalls = [];
  const mockPage = {
    _evaluateCalls: evaluateCalls,
    url: () => 'https://polymarket.com/zh/sports/soccer/games',
    waitForTimeout: async () => {},
    waitForLoadState: async () => {},
    title: async () => 'Polymarket 体育 - 足球赛程',
    evaluate: async (fn) => {
      const callIdx = evaluateCalls.length;
      evaluateCalls.push({ callIdx, fn: fn.toString() });
      if (callIdx === 0) return nextDataResult;
      if (callIdx === 1) return sportsDataResult;
      if (callIdx === 2) return undefined;
      return null;
    },
  };
  return mockPage;
}

function makeMockHttp(requests = []) {
  return {
    _requests: requests,
    enable: () => {},
    disable: () => {},
    getAll: () => requests,
    onLiveRequest: () => {},
    onLiveResponse: () => {},
  };
}

function makeMockCookies(cookies = []) {
  return {
    _cookies: cookies,
    enable: () => {},
    disable: () => {},
    getAll: () => cookies,
    pull: async () => cookies,
    getByName: () => null,
    clear: () => {},
  };
}

function makeMockWriter() {
  const saved = {};
  return {
    _saved: saved,
    saveJSON: (filename, data, subdir = '') => {
      saved[filename] = { data, subdir };
      return `data/${subdir}/${filename}`;
    },
    saveRequests: (requests, subdir = '') => {
      saved['__requests__'] = { requests, subdir };
      return `data/${subdir}/requests.json`;
    },
    append: () => {},
    summary: () => ({ dataDir: 'data', logDir: 'log', scriptName: 'polymarket-sports' }),
  };
}

function makeMockLogger() {
  const logs = [];
  const logger = {
    _logs: logs,
    info: (msg, data) => { logs.push({ level: 'INFO', msg, data }); },
    warn: (msg, data) => { logs.push({ level: 'WARN', msg, data }); },
    error: (msg, data) => { logs.push({ level: 'ERROR', msg, data }); },
    debug: (msg, data) => { logs.push({ level: 'DEBUG', msg, data }); },
  };
  return logger;
}

function makeMockWindow() {
  return {
    watch: () => {},
    unwatch: () => {},
    pull: async () => ({ 'document.title': 'Polymarket Sports' }),
    getCaptured: () => ({}),
  };
}

function makeContext(page, http, cookies, writer, logger, windowCollector) {
  const captured = {};
  return {
    page,
    http,
    cookies,
    window: windowCollector,
    writer,
    logger,
    traceId: 'test0002',
    capture: (key, value) => { captured[key] = value; },
    _captured: captured,
  };
}

function makeGammaResponse(body) {
  return {
    url: 'https://gamma-api.polymarket.com/events?tag=soccer&limit=50',
    method: 'GET',
    body: null,
    response: { status: 200, headers: {}, body },
  };
}

const SAMPLE_GAMMA_EVENTS = JSON.stringify([
  {
    id: 'gamma_001',
    title: '巴萨 vs 拜仁',
    markets: [
      { id: 'm1', outcome: '巴萨胜', price: '2.20' },
      { id: 'm2', outcome: '平局', price: '3.40' },
      { id: 'm3', outcome: '拜仁胜', price: '3.10' },
    ],
    startDate: '2026-05-07T02:00:00Z',
  },
]);

before(() => {
  delete require.cache[require.resolve(SCRIPT_PATH)];
  script = require(SCRIPT_PATH);
});

describe('polymarket.js 脚本单元测试', () => {

  describe('config 导出', () => {

    it('应包含完整的配置结构', () => {
      assert.ok(script.config);
      assert.equal(script.config.name, 'polymarket-sports');
      assert.equal(script.config.url, 'https://polymarket.com/zh/sports/soccer/games');
      assert.equal(script.config.waitUntil, 'networkidle');
      assert.equal(script.config.collectCookies, true);
    });

    it('windowVars 应包含基本变量', () => {
      assert.ok(Array.isArray(script.config.windowVars));
      assert.ok(script.config.windowVars.includes('document.title'));
      assert.ok(script.config.windowVars.includes('location.href'));
      assert.ok(script.config.windowVars.includes('location.hostname'));
    });

    it('httpFilter 应过滤 Polymarket 相关 URL', () => {
      const filter = script.config.httpFilter;
      assert.equal(filter('https://gamma-api.polymarket.com/events'), true);
      assert.equal(filter('https://data-api.polymarket.com/odds'), true);
      assert.equal(filter('https://clob.polymarket.com/book'), true);
      assert.equal(filter('https://polymarket.com/zh/sports'), true);
      assert.equal(filter('https://www.google-analytics.com/collect'), false);
      assert.equal(filter('https://some-other-cdn.com/bundle.js'), false);
    });

    it('应导出 execute / onRequest / onResponse 函数', () => {
      assert.equal(typeof script.execute, 'function');
      assert.equal(typeof script.onRequest, 'function');
      assert.equal(typeof script.onResponse, 'function');
    });
  });

  describe('onRequest 钩子', () => {

    it('GammaAPI 请求应标记并输出日志', () => {
      const logs = [];
      const ctx = {
        logger: {
          info: (msg) => { logs.push(msg); },
          warn: () => {},
          error: () => {},
          debug: () => {},
        },
      };
      const req = {
        url: 'https://gamma-api.polymarket.com/events?tag=soccer',
        method: 'GET', body: null,
      };

      script.onRequest(ctx, req);

      assert.equal(logs.length, 1);
      assert.ok(logs[0].includes('[GammaAPI]'));
    });

    it('DataAPI 请求应标记并输出日志', () => {
      const logs = [];
      const ctx = {
        logger: {
          info: (msg) => { logs.push(msg); },
          warn: () => {}, error: () => {}, debug: () => {},
        },
      };
      const req = {
        url: 'https://data-api.polymarket.com/odds/football',
        method: 'GET', body: null,
      };

      script.onRequest(ctx, req);

      assert.equal(logs.length, 1);
      assert.ok(logs[0].includes('[DataAPI]'));
    });

    it('CLOB 请求应标记并输出日志', () => {
      const logs = [];
      const ctx = {
        logger: {
          info: (msg) => { logs.push(msg); },
          warn: () => {}, error: () => {}, debug: () => {},
        },
      };
      const req = {
        url: 'https://clob.polymarket.com/orderbook',
        method: 'GET', body: null,
      };

      script.onRequest(ctx, req);

      assert.equal(logs.length, 1);
      assert.ok(logs[0].includes('[CLOB]'));
    });

    it('WS 请求归类为 WS 但不输出详细日志', () => {
      const logs = [];
      const ctx = {
        logger: {
          info: (msg) => { logs.push(msg); },
          warn: () => {}, error: () => {}, debug: () => {},
        },
      };
      const req = {
        url: 'wss://ws.polymarket.com/ws',
        method: 'GET', body: null,
      };

      script.onRequest(ctx, req);

      assert.equal(logs.length, 0, 'WS 请求不产生日志');
    });

    it('Other 请求归类为 Other 但不输出日志', () => {
      const logs = [];
      const ctx = {
        logger: {
          info: (msg) => { logs.push(msg); },
          warn: () => {}, error: () => {}, debug: () => {},
        },
      };
      const req = {
        url: 'https://other.polymarket.com/some-path',
        method: 'GET', body: null,
      };

      script.onRequest(ctx, req);

      assert.equal(logs.length, 0, 'Other 请求不产生日志');
    });

    it('有 body 的 GammaAPI 请求应额外输出请求体', () => {
      const logs = [];
      const ctx = {
        logger: {
          info: (msg) => { logs.push(msg); },
          warn: () => {}, error: () => {}, debug: () => {},
        },
      };
      const req = {
        url: 'https://gamma-api.polymarket.com/graphql',
        method: 'POST',
        body: '{"query":"{events}"}',
      };

      script.onRequest(ctx, req);

      const bodyLogs = logs.filter(l => l.includes('请求体'));
      assert.equal(bodyLogs.length, 1);
      assert.ok(bodyLogs[0].includes('events'));
    });
  });

  describe('onResponse 钩子', () => {

    it('Gamma API 体育数据响应应输出预览', () => {
      const logs = [];
      const ctx = {
        logger: {
          info: (msg, data) => { logs.push({ msg, data }); },
          warn: () => {}, error: () => {}, debug: () => {},
        },
      };
      const req = { url: 'https://gamma-api.polymarket.com/events?tag=soccer', method: 'GET' };
      const res = { status: 200, body: '{"events":[{"title":"soccer match","markets":[]}]}' };

      script.onResponse(ctx, req, res);

      assert.equal(logs.length, 1);
      assert.ok(logs[0].msg.includes('[体育数据]'));
      assert.ok(logs[0].data.body.includes('soccer match'));
    });

    it('非 Gamma API 请求不应输出日志', () => {
      const logs = [];
      const ctx = {
        logger: {
          info: (msg) => { logs.push(msg); },
          warn: () => {}, error: () => {}, debug: () => {},
        },
      };
      const req = { url: 'https://data-api.polymarket.com/odds', method: 'GET' };
      const res = { status: 200, body: '{"odds":"data"}' };

      script.onResponse(ctx, req, res);

      assert.equal(logs.length, 0);
    });

    it('Gamma API 非体育数据响应不应输出日志', () => {
      const logs = [];
      const ctx = {
        logger: {
          info: (msg) => { logs.push(msg); },
          warn: () => {}, error: () => {}, debug: () => {},
        },
      };
      const req = { url: 'https://gamma-api.polymarket.com/positions', method: 'GET' };
      const res = { status: 200, body: '{"positions":[]}' };

      script.onResponse(ctx, req, res);

      assert.equal(logs.length, 0);
    });
  });

  describe('execute 主流程', () => {

    it('应提取 Next.js 构建信息并记录', async () => {
      const page = makeMockPage(SAMPLE_NEXT_DATA, SAMPLE_PAGE_PROPS);
      const http = makeMockHttp([]);
      const cookies = makeMockCookies([]);
      const writer = makeMockWriter();
      const logger = makeMockLogger();
      const windowCollector = makeMockWindow();
      const ctx = makeContext(page, http, cookies, writer, logger, windowCollector);

      const result = await script.execute(ctx);

      assert.equal(result.nextBuildId, 'abc123build');
      const nextDataLog = logger._logs.find(l => l.msg.includes('Next.js 构建ID'));
      assert.ok(nextDataLog);
      assert.equal(nextDataLog.data.buildId, 'abc123build');
    });

    it('应按域名对 API 请求分组', async () => {
      const page = makeMockPage(SAMPLE_NEXT_DATA, SAMPLE_PAGE_PROPS);
      const http = makeMockHttp([
        { url: 'https://gamma-api.polymarket.com/events', method: 'GET', body: null, response: { status: 200, body: SAMPLE_GAMMA_EVENTS } },
        { url: 'https://data-api.polymarket.com/odds', method: 'GET', body: null, response: { status: 200, body: '{}' } },
        { url: 'https://clob.polymarket.com/book', method: 'GET', body: null, response: { status: 200, body: '{}' } },
      ]);
      const cookies = makeMockCookies([]);
      const writer = makeMockWriter();
      const logger = makeMockLogger();
      const windowCollector = makeMockWindow();
      const ctx = makeContext(page, http, cookies, writer, logger, windowCollector);

      await script.execute(ctx);

      const domainLogs = logger._logs.filter(l => l.msg.startsWith('域名:'));
      const domains = domainLogs.map(l => l.msg);
      assert.ok(domains.some(d => d.includes('gamma-api.polymarket.com')));
      assert.ok(domains.some(d => d.includes('data-api.polymarket.com')));
      assert.ok(domains.some(d => d.includes('clob.polymarket.com')));
    });

    it('应从 Gamma API 响应解析赛事数据', async () => {
      const page = makeMockPage(SAMPLE_NEXT_DATA, SAMPLE_PAGE_PROPS);
      const http = makeMockHttp([
        makeGammaResponse(SAMPLE_GAMMA_EVENTS),
      ]);
      const cookies = makeMockCookies([]);
      const writer = makeMockWriter();
      const logger = makeMockLogger();
      const windowCollector = makeMockWindow();
      const ctx = makeContext(page, http, cookies, writer, logger, windowCollector);

      await script.execute(ctx);

      const gammaLog = logger._logs.find(l => l.msg.includes('从 Gamma API 解析赛事'));
      assert.ok(gammaLog, '应有 Gamma API 赛事解析日志');
      assert.ok(gammaLog.data.count > 0, '应解析到赛事');
      assert.ok(writer._saved['matches.json'], '应保存 matches.json');
    });

    it('应捕获 Cookie 数量并记录', async () => {
      const page = makeMockPage(SAMPLE_NEXT_DATA, SAMPLE_PAGE_PROPS);
      const http = makeMockHttp([]);
      const cookies = makeMockCookies([
        { name: 'session', value: 'abc' },
        { name: 'token', value: 'xyz' },
      ]);
      const writer = makeMockWriter();
      const logger = makeMockLogger();
      const windowCollector = makeMockWindow();
      const ctx = makeContext(page, http, cookies, writer, logger, windowCollector);

      const result = await script.execute(ctx);

      assert.equal(result.cookieCount, 2);
    });

    it('应保存结果、请求记录和 Cookie 文件', async () => {
      const page = makeMockPage(SAMPLE_NEXT_DATA, SAMPLE_PAGE_PROPS);
      const http = makeMockHttp([
        makeGammaResponse(SAMPLE_GAMMA_EVENTS),
      ]);
      const cookies = makeMockCookies([{ name: 'session', value: 'abc' }]);
      const writer = makeMockWriter();
      const logger = makeMockLogger();
      const windowCollector = makeMockWindow();
      const ctx = makeContext(page, http, cookies, writer, logger, windowCollector);

      await script.execute(ctx);

      assert.ok(writer._saved['polymarket_result.json'], '应保存 polymarket_result.json');
      assert.ok(writer._saved['cookies.json'], '应保存 cookies.json');
      assert.ok(writer._saved['__requests__'], '应保存请求记录');
      assert.equal(writer._saved['cookies.json'].subdir, 'polymarket');
      assert.equal(writer._saved['__requests__'].subdir, 'polymarket');
    });

    it('返回结果应包含完整结构', async () => {
      const page = makeMockPage(SAMPLE_NEXT_DATA, SAMPLE_PAGE_PROPS);
      const http = makeMockHttp([]);
      const cookies = makeMockCookies([]);
      const writer = makeMockWriter();
      const logger = makeMockLogger();
      const windowCollector = makeMockWindow();
      const ctx = makeContext(page, http, cookies, writer, logger, windowCollector);

      const result = await script.execute(ctx);

      assert.ok(Object.prototype.hasOwnProperty.call(result, 'url'));
      assert.ok(Object.prototype.hasOwnProperty.call(result, 'title'));
      assert.ok(Object.prototype.hasOwnProperty.call(result, 'nextBuildId'));
      assert.ok(Object.prototype.hasOwnProperty.call(result, 'apiCount'));
      assert.ok(Object.prototype.hasOwnProperty.call(result, 'gammaCount'));
      assert.ok(Object.prototype.hasOwnProperty.call(result, 'wsCount'));
      assert.ok(Object.prototype.hasOwnProperty.call(result, 'cookieCount'));
      assert.ok(Object.prototype.hasOwnProperty.call(result, 'domains'));
      assert.equal(result.url, 'https://polymarket.com/zh/sports/soccer/games');
      assert.equal(result.title, 'Polymarket 体育 - 足球赛程');
      assert.equal(typeof result.apiCount, 'number');
      assert.ok(Array.isArray(result.domains));
    });

    it('无 Gamma API 请求时 gammaCount 应为 0', async () => {
      const page = makeMockPage(SAMPLE_NEXT_DATA, SAMPLE_PAGE_PROPS);
      const http = makeMockHttp([
        { url: 'https://data-api.polymarket.com/odds', method: 'GET', body: null, response: { status: 200, body: '{}' } },
      ]);
      const cookies = makeMockCookies([]);
      const writer = makeMockWriter();
      const logger = makeMockLogger();
      const windowCollector = makeMockWindow();
      const ctx = makeContext(page, http, cookies, writer, logger, windowCollector);

      const result = await script.execute(ctx);

      assert.equal(result.gammaCount, 0);
    });

    it('无 __NEXT_DATA__ 时也应正常执行', async () => {
      const page = makeMockPage(null, null);
      const http = makeMockHttp([]);
      const cookies = makeMockCookies([]);
      const writer = makeMockWriter();
      const logger = makeMockLogger();
      const windowCollector = makeMockWindow();
      const ctx = makeContext(page, http, cookies, writer, logger, windowCollector);

      const result = await script.execute(ctx);

      assert.equal(result.nextBuildId, undefined, '无 __NEXT_DATA__ 时 nextBuildId 应为 undefined');
      assert.equal(result.apiCount, 0);
      assert.equal(result.gammaCount, 0);
    });

    it('WebSocket 注入失败时应输出警告', async () => {
      let evalCount = 0;
      const page = {
        url: () => 'https://polymarket.com/zh/sports/soccer/games',
        waitForTimeout: async () => {},
        waitForLoadState: async () => {},
        title: async () => 'Polymarket',
        evaluate: async (fn) => {
          evalCount++;
          if (evalCount === 3) throw new Error('Cannot find navigator');
          if (evalCount === 1) return SAMPLE_NEXT_DATA;
          if (evalCount === 2) return SAMPLE_PAGE_PROPS;
          return null;
        },
      };
      const http = makeMockHttp([]);
      const cookies = makeMockCookies([]);
      const writer = makeMockWriter();
      const logger = makeMockLogger();
      const windowCollector = makeMockWindow();
      const ctx = makeContext(page, http, cookies, writer, logger, windowCollector);

      await script.execute(ctx);

      const warnLog = logger._logs.find(l => l.level === 'WARN' && l.msg.includes('WebSocket'));
      assert.ok(warnLog, 'WebSocket 注入失败应输出警告');
    });
  });
});
