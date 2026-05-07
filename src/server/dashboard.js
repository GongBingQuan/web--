const http = require('http');
const fs = require('fs');
const path = require('path');
const { WebSocketServer } = require('ws');
const { DataCleaner } = require('../cleaner/index');
const { ScraperServer } = require('../core/scraper-server');

class DashboardServer {
  constructor(options = {}) {
    this._port = options.port || 3000;
    this._clients = new Set();
    this._cleaner = new DataCleaner();
    this._running = false;
    this._server = null;
    this._wss = null;
    this._scraperRunner = null;

    this._scraperServer = new ScraperServer({
      headless: options.headless !== undefined ? options.headless : false,
      scriptsDir: path.resolve(__dirname, '../scripts'),
      proxy: options.proxy || null,
    });

    this._scraperServer.onScriptChange((scriptName, state) => {
      this._broadcast({
        type: 'scriptStatus',
        scriptName,
        ...state,
      });

      const allStates = this._scraperServer.getScriptStates();
      const anyRunning = Object.values(allStates).some(s => s.status === 'running');
      if (this._running !== anyRunning) {
        this._running = anyRunning;
        this._broadcast({ type: 'status', running: this._running });
      }
    });

    this._cleaner.onChange((matches) => {
      this._broadcast({
        type: 'matches',
        data: this._cleaner.toJSON(),
        arbitrage: this._detectArbitrage(matches),
        timestamp: Date.now(),
      });
    });
  }

  setScraperRunner(runnerFn) {
    this._scraperRunner = runnerFn;
  }

  _detectArbitrage(matches) {
    const results = [];
    for (const m of matches) {
      const r1 = m.reverseOddsTeam1;
      const rd = m.oddsDraw ? 1 / m.oddsDraw : null;
      const r2 = m.reverseOddsTeam2;
      if (r1 && r2) {
        const sum = r1 + r2 + (rd || 0);
        if (sum < 1) {
          results.push({
            id: m.id,
            league: m.league,
            team1: m.team1,
            team2: m.team2,
            oddsTeam1: m.oddsTeam1,
            oddsDraw: m.oddsDraw,
            oddsTeam2: m.oddsTeam2,
            profit: ((1 / sum) * 100 - 100).toFixed(2),
          });
        }
      }
    }
    return results;
  }

  _broadcast(data) {
    const msg = JSON.stringify(data);
    for (const ws of this._clients) {
      try { ws.send(msg); } catch {}
    }
  }

  start() {
    const htmlPath = path.resolve(__dirname, 'dashboard.html');
    let cachedHtml = '';
    try {
      cachedHtml = fs.readFileSync(htmlPath, 'utf-8');
    } catch {
      cachedHtml = '<h1>dashboard.html 未找到</h1>';
    }

    const server = http.createServer((req, res) => {
      const url = new URL(req.url, 'http://localhost');
      const pathParts = url.pathname.split('/').filter(Boolean);

      try {
        if (req.url === '/' || req.url === '/index.html') {
          res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(cachedHtml);
          return;
        }

        if (req.url === '/api/matches') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            matches: this._cleaner.toJSON(),
            arbitrage: this._detectArbitrage(this._cleaner.getMatches()),
            running: this._running,
          }));
          return;
        }

        if (req.url === '/api/scripts') {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({
            scripts: this._scraperServer.getScriptStates(),
            running: this._running,
          }));
          return;
        }

        if (req.url === '/api/start' && req.method === 'POST') {
          this._handleStartAll(res);
          return;
        }

        if (req.url === '/api/stop' && req.method === 'POST') {
          this._handleStopAll(res);
          return;
        }

        if (pathParts.length === 3 && pathParts[0] === 'api' && pathParts[1] === 'start' && req.method === 'POST') {
          const scriptName = decodeURIComponent(pathParts[2]);
          this._handleStartScript(scriptName, res);
          return;
        }

        if (pathParts.length === 3 && pathParts[0] === 'api' && pathParts[1] === 'stop' && req.method === 'POST') {
          const scriptName = decodeURIComponent(pathParts[2]);
          this._handleStopScript(scriptName, res);
          return;
        }

        res.writeHead(404);
        res.end('Not Found');
      } catch (err) {
        res.writeHead(500);
        res.end(JSON.stringify({ error: err.message }));
      }
    });

    const wss = new WebSocketServer({ server });
    wss.on('connection', (ws) => {
      this._clients.add(ws);
      ws.send(JSON.stringify({
        type: 'init',
        matches: this._cleaner.toJSON(),
        arbitrage: this._detectArbitrage(this._cleaner.getMatches()),
        running: this._running,
        scripts: this._scraperServer.getScriptStates(),
      }));
      ws.on('close', () => this._clients.delete(ws));
    });

    this._server = server.listen(this._port, () => {
      const actualPort = this._server.address().port;
      console.log(`\n╔══════════════════════════════════════╗`);
      console.log(`║   Dashboard: http://localhost:${actualPort}  ║`);
      console.log(`╚══════════════════════════════════════╝\n`);
    });

    this._server.on('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        console.log(`  端口 ${this._port} 被占用, 尝试 ${this._port + 1}`);
        this._port++;
        this._server.close();
        this.start();
      } else {
        console.error('  启动失败:', err.message);
      }
    });
  }

  async _handleStartAll(res) {
    this._running = true;
    this._broadcast({ type: 'status', running: true });

    const scripts = this._scraperServer.getScriptStates();
    const enabled = Object.entries(scripts)
      .filter(([, s]) => s.enabled)
      .map(([name]) => name);

    res.writeHead(200);
    res.end(JSON.stringify({ ok: true, count: enabled.length }));

    for (const name of enabled) {
      this._runScriptAndPush(name).catch(() => {});
    }
  }

  async _handleStopAll(res) {
    this._running = false;
    this._broadcast({ type: 'status', running: false });
    await this._scraperServer.stop();
    res.writeHead(200);
    res.end('{"ok":true}');
  }

  async _handleStartScript(scriptName, res) {
    const state = this._scraperServer.getScriptStates();
    if (!state[scriptName]) {
      res.writeHead(404);
      res.end(JSON.stringify({ error: `脚本 ${scriptName} 不存在` }));
      return;
    }

    res.writeHead(200);
    res.end(JSON.stringify({ ok: true, script: scriptName }));

    await this._runScriptAndPush(scriptName);
  }

  async _handleStopScript(scriptName, res) {
    const result = await this._scraperServer.stopScript(scriptName);
    res.writeHead(result.success ? 200 : 404);
    res.end(JSON.stringify(result));
  }

  async _runScriptAndPush(scriptName) {
    try {
      const result = await this._scraperServer.runScript(scriptName, { keepAlive: true });

      if (result && result.success !== false) {
        const label = path.basename(scriptName, '.js');
        const dataDir = path.resolve(__dirname, '../../data', label);
        const matchesPath = path.join(dataDir, 'matches.json');
        try {
          const raw = JSON.parse(fs.readFileSync(matchesPath, 'utf-8'));

          let rawMatches = [];
          if (Array.isArray(raw)) {
            rawMatches = raw;
          } else if (raw && Array.isArray(raw.matches)) {
            rawMatches = raw.matches;
          }

          if (rawMatches.length > 0) {
            const { Match } = require('../cleaner/match-model');
            const hasChineseKeys = rawMatches[0]['队1'] !== undefined;
            const matches = rawMatches.map(m => {
              if (hasChineseKeys) {
                return new Match({
                  id: m['队1'] + '_' + m['队2'],
                  league: m['联赛'] || '',
                  team1: m['队1'] || '',
                  team2: m['队2'] || '',
                  oddsTeam1: m['队1赔率'] ?? null,
                  oddsDraw: m['平赔率'] ?? null,
                  oddsTeam2: m['队2赔率'] ?? null,
                  reverseOddsTeam1: m['队1反'] ?? null,
                  reverseOddsTeam2: m['队2反'] ?? null,
                  matchTime: m['比赛时间'] || '',
                  score: m['比分'] || '',
                  source: m['来源'] || 'polymarket',
                  updatedAt: Date.now(),
                });
              }
              return new Match(m);
            });
            this.pushMatches(matches);
          }
        } catch {}
      }
    } catch (err) {
      console.error(`  [${scriptName}] 推送数据失败:`, err.message);
    }
  }

  pushMatches(matches) {
    this._cleaner.addMatches(matches);
  }

  stop() {
    if (this._server) this._server.close();
    for (const ws of this._clients) {
      try { ws.close(); } catch {}
    }
    this._clients.clear();
    this._scraperServer.stop();
  }
}

module.exports = { DashboardServer };
