const { chromium } = require('playwright');
const { PageController } = require('./page-controller');
const { ScriptRunner } = require('./script-runner');
const { BatchScheduler } = require('./batch-scheduler');

class ScraperEngine {
  constructor(options = {}) {
    this._options = {
      headless: options.headless !== undefined ? options.headless : true,
      executablePath: options.executablePath || null,
      proxy: options.proxy || null,
      args: options.args || [
        '--no-sandbox',
        '--disable-setuid-sandbox',
        '--disable-dev-shm-usage',
        '--disable-gpu',
        '--disable-web-security',
        '--disable-features=IsolateOrigins,site-per-process',
        '--allow-running-insecure-content',
      ],
      ...options,
    };
    this._browser = null;
  }

  async launch() {
    const launchOptions = {
      headless: this._options.headless,
      args: [...this._options.args],
    };

    if (this._options.proxy) {
      launchOptions.args.push('--proxy-server=' + this._options.proxy);
    }

    if (this._options.executablePath) {
      launchOptions.executablePath = this._options.executablePath;
    }

    this._browser = await chromium.launch(launchOptions);
    return this._browser;
  }

  async runScript(scriptPath, scriptOptions = {}) {
    if (!this._browser) {
      await this.launch();
    }

    const path = require('path');
    const fs = require('fs');
    const absolutePath = path.resolve(scriptPath);
    const { PolymarketParser } = require('../cleaner/polymarket-parser');
    const { createWriter } = require('./data-writer');
    const parser = new PolymarketParser();

    let preLoaded = null;
    try {
      delete require.cache[require.resolve(absolutePath)];
      const mod = require(absolutePath);
      const exportsConfig = mod.config || {};
      const onReq = typeof mod.onRequest === 'function' ? mod.onRequest : null;
      const onRes = typeof mod.onResponse === 'function' ? mod.onResponse : null;
      const cleanOpts = {};
      for (const [k, v] of Object.entries(scriptOptions)) {
        if (v !== undefined && v !== null && v !== '') cleanOpts[k] = v;
      }
      const merged = { ...exportsConfig, ...cleanOpts };
      preLoaded = { exports: mod, onReq, onRes, config: merged, engineParser: parser };
    } catch {}
    preLoaded = preLoaded || { config: {}, engineParser: parser };

    const pageController = new PageController(this._browser);
    const page = await pageController.createPage({
      httpFilter: scriptOptions.blockFilter || null,
      extraHeaders: scriptOptions.extraHeaders || null,
      timeout: scriptOptions.timeout || 60000,
      userAgent: scriptOptions.userAgent,
      viewport: scriptOptions.viewport,
    });

    const scriptName = (preLoaded && preLoaded.config.name) || path.basename(scriptPath, '.js');
    const dataDir = path.resolve('data', scriptName);
    try { fs.mkdirSync(dataDir, { recursive: true }); } catch {}

    const logDir = path.join('logs', scriptName);
    try { fs.mkdirSync(logDir, { recursive: true }); } catch {}
    const ts = new Date().toISOString().replace(/[:-]/g, '').replace(/[T.]/g, '_');
    const dumpFile = path.join(logDir, `network_${scriptName}_${ts}.ndjson`);
    const tradesFile = path.join(dataDir, 'live', 'ws_trades.ndjson');
    const scoresFile = path.join(dataDir, 'live', 'ws_scores.ndjson');

    if (preLoaded) {
      if (preLoaded.config.httpFilter) {
        pageController.http.enable(page, preLoaded.config.httpFilter);
      }

      pageController.http.onLiveRequest((req) => {
        const entry = JSON.stringify({ type: 'request', ts: Date.now(), method: req.method, url: req.url, headers: req.headers, body: req.body || null });
        try { fs.appendFileSync(dumpFile, entry + '\n', 'utf8'); } catch {}
      });

      pageController.http.onLiveResponse(({ request: req, response: res }) => {
        const entry = JSON.stringify({ type: 'response', ts: Date.now(), method: req.method, url: req.url, status: res.status, headers: res.headers, body: res.body || null });
        try { fs.appendFileSync(dumpFile, entry + '\n', 'utf8'); } catch {}
        const host = (req.url.split('/')[2] || '').substring(0, 40);
        const respPath = (req.url.split('?')[0] || '').substring(0, 80);
        const line = `[RESP] ${res.status || '?'} ${req.method} ${host}${respPath.includes(host) ? respPath.slice(respPath.indexOf(host) + host.length) : respPath}`;
        console.log(JSON.stringify({ level: 'INFO', timestamp: new Date().toISOString(), message: line }));
      });

      page.on('websocket', (ws) => {
        const wsUrl = ws.url();
        const conn = JSON.stringify({ type: 'ws_connect', ts: Date.now(), url: wsUrl });
        try { fs.appendFileSync(dumpFile, conn + '\n', 'utf8'); } catch {}
        console.log(JSON.stringify({ level: 'INFO', timestamp: new Date().toISOString(), message: `[WS] 连接 ${wsUrl.substring(0, 100)}` }));

        ws.on('framesent', (frame) => {
          const payload = typeof frame.payload === 'string' ? frame.payload.substring(0, 5000) : `[binary ${frame.payload.length} bytes]`;
          const entry = JSON.stringify({ type: 'ws_send', ts: Date.now(), url: wsUrl, payload: frame.payload.length > 5000 ? frame.payload.substring(0, 5000) : frame.payload });
          try { fs.appendFileSync(dumpFile, entry + '\n', 'utf8'); } catch {}
          console.log(JSON.stringify({ level: 'INFO', timestamp: new Date().toISOString(), message: `[WS] >> ${payload.substring(0, 200)}` }));
        });

        ws.on('framereceived', (frame) => {
          const raw = typeof frame.payload === 'string' ? frame.payload : null;
          if (!raw || raw === 'PING' || raw === 'PONG') {
            const entry = JSON.stringify({ type: 'ws_recv', ts: Date.now(), url: wsUrl, payload: raw || '' });
            try { fs.appendFileSync(dumpFile, entry + '\n', 'utf8'); } catch {}
            return;
          }

          const payload = raw.substring(0, 5000);
          const entry = JSON.stringify({ type: 'ws_recv', ts: Date.now(), url: wsUrl, payload: raw.length > 5000 ? raw.substring(0, 5000) : raw });
          try { fs.appendFileSync(dumpFile, entry + '\n', 'utf8'); } catch {}
          console.log(JSON.stringify({ level: 'INFO', timestamp: new Date().toISOString(), message: `[WS] << ${payload.substring(0, 200)}` }));

          try {
            const json = JSON.parse(raw);

            if (wsUrl.includes('sports-api')) {
              const match = parser.parseWSSportsEvent(json);
              if (match) {
                const scoreEntry = JSON.stringify({ type: 'score', ts: Date.now(), match: match.toTableRow() });
                try { fs.appendFileSync(scoresFile, scoreEntry + '\n', 'utf8'); } catch {}
                parser._eventSlugMap[match.id] = match;
                console.log(JSON.stringify({ level: 'INFO', timestamp: new Date().toISOString(), message: `[LIVE] 比分 ${match.team1} ${match.score} ${match.team2}` }));
              }
            }

            if (wsUrl.includes('live-data')) {
              const trade = parser.parseWSTrade(json);
              if (trade && trade.price) {
                const tradeEntry = JSON.stringify({ ...trade, ts: Date.now() });
                try { fs.appendFileSync(tradesFile, tradeEntry + '\n', 'utf8'); } catch {}
                if (trade.eventSlug) {
                  const existing = parser.searchByEventSlug(trade.eventSlug);
                  if (existing) {
                    parser.updateMatchFromTrade(existing, trade);
                    console.log(JSON.stringify({ level: 'INFO', timestamp: new Date().toISOString(), message: `[LIVE] 赔率更新 ${existing.team1} ${existing.oddsTeam1} / ${existing.team2} ${existing.oddsTeam2}` }));
                  }
                }
              }
            }

            if (wsUrl.includes('clob-subscriptions') || wsUrl.includes('clob') && json.market) {
              const book = parser.parseCLOBOrderBook(json);
              if (book && (book.bids || book.asks || book.priceChanges)) {
                const existing = parser.searchByEventSlug(book.assetId);
                if (existing) {
                  parser.updateMatchFromOrderBook(existing, book);
                }
              }
            }
          } catch {}
        });

        ws.on('close', () => {
          const entry = JSON.stringify({ type: 'ws_close', ts: Date.now(), url: wsUrl });
          try { fs.appendFileSync(dumpFile, entry + '\n', 'utf8'); } catch {}
          console.log(JSON.stringify({ level: 'INFO', timestamp: new Date().toISOString(), message: `[WS] 关闭 ${wsUrl.substring(0, 80)}` }));
        });
      });

      if (preLoaded.onReq || preLoaded.onRes) {
        const earlyCtx = {
          logger: pageController._makeEarlyLogger(),
        };
        if (preLoaded.onReq) {
          pageController.http.onLiveRequest((req) => preLoaded.onReq(earlyCtx, req));
        }
        if (preLoaded.onRes) {
          pageController.http.onLiveResponse(({ request: req, response: res }) => {
            preLoaded.onRes(earlyCtx, req, res);
          });
        }
      }
    }

    const targetUrl = (preLoaded && preLoaded.config.url) || scriptOptions.url;
    const navWaitUntil = (preLoaded && preLoaded.config.waitUntil) || scriptOptions.waitUntil || 'networkidle';
    const navTimeout = (preLoaded && preLoaded.config.timeout) || scriptOptions.timeout || 60000;
    if (targetUrl) {
      await pageController.navigate(targetUrl, {
        waitUntil: navWaitUntil,
        timeout: navTimeout,
      });
    }

    const runner = new ScriptRunner(pageController);
    if (preLoaded) {
      runner._preLoaded = preLoaded;
    }

    const result = await runner.executeScript(scriptPath, scriptOptions);

    const resultMatches = parser._eventSlugMap;
    const matchValues = Object.values(resultMatches).filter(Boolean);
    if (matchValues.length > 0) {
      const structured = parser.toStructuredJSON(matchValues, { liveData: { tradesFile, scoresFile } });
      const jsonPath = path.join(dataDir, 'matches.json');
      fs.writeFileSync(jsonPath, JSON.stringify(structured, null, 2), 'utf8');
      console.log(JSON.stringify({ level: 'INFO', timestamp: new Date().toISOString(), message: `赛事数据已写入 ${jsonPath}` }));
    }

    const keepAlive = scriptOptions.keepAlive === true;
    if (keepAlive) {
      console.log(JSON.stringify({ level: 'INFO', timestamp: new Date().toISOString(), message: `实时监听中，页面保持打开 (按 Ctrl+C 停止)` }));
      this._keepPageAlive(pageController, parser, dataDir);
    } else {
      await pageController.close();
    }

    return result;
  }

  async _keepPageAlive(pageController, parser, dataDir) {
    const fs = require('fs');
    const path = require('path');
    const matchesFile = path.join(dataDir, 'matches.json');
    let saveTimer = null;

    const flush = () => {
      const matchValues = Object.values(parser._eventSlugMap).filter(Boolean);
      if (matchValues.length > 0) {
        const structured = parser.toStructuredJSON(matchValues);
        try { fs.writeFileSync(matchesFile, JSON.stringify(structured, null, 2), 'utf8'); } catch {}
      }
    };

    setInterval(() => {
      try {
        flush();
      } catch {}
    }, 10000);
  }

  async runBatch(jobs, concurrency = 3) {
    if (!this._browser) {
      await this.launch();
    }

    const scheduler = new BatchScheduler(this._browser, {
      blockFilter: this._options.blockFilter,
      timeout: this._options.timeout,
    });

    return scheduler.run(jobs, concurrency);
  }

  async close() {
    if (this._browser) {
      await this._browser.close();
      this._browser = null;
    }
  }
}

module.exports = { ScraperEngine };
