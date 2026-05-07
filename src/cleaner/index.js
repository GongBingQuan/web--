// 数据清洗管道 - 主入口
// 接收原始 HTTP 数据, 输出结构化 Match 表格

const { Match } = require('./match-model');
const { Mos077Parser } = require('./mos077-parser');
const { PolymarketParser } = require('./polymarket-parser');
const { TableRenderer } = require('./table-renderer');

class DataCleaner {
  constructor() {
    this.mos077Parser = new Mos077Parser();
    this.polymarketParser = new PolymarketParser();
    this.renderer = new TableRenderer();
    this._matchCache = [];
    this._listeners = [];
  }

  // 注册变更监听
  onChange(callback) {
    this._listeners.push(callback);
  }

  // 处理原始 HTTP 请求数据
  processRequests(httpReqs, source) {
    const matches = [];

    for (const r of httpReqs) {
      const body = r.response?.body || r.responseBody || '';
      if (!body || body.length < 10) continue;

      try {
        if (source === 'mos077') {
          if (body.includes('pgcount')) {
            const parsed = this.mos077Parser.parseXML(body);
            matches.push(...parsed);
          }
        } else if (source === 'polymarket') {
          if (body.includes('dehydratedState')) {
            const parsed = this.polymarketParser.parseEventsFromNextJS(body);
            matches.push(...parsed);
          }
          if (r.url?.includes('gamma-api') && body.startsWith('[')) {
            const json = JSON.parse(body);
            if (Array.isArray(json) && json.length > 0 && json[0].title && json[0].markets) {
              const parsed = this.polymarketParser.parseGammaEvents(json);
              matches.push(...parsed);
            } else {
              const parsed = this.polymarketParser.parseMarkets(json);
              matches.push(...parsed);
            }
          }
        }
      } catch {}
    }

    // 去重合并
    if (matches.length > 0) {
      this._merge(matches);
      this._notify();
    }

    return matches;
  }

  // 直接添加外部解析好的 Match 对象
  addMatches(matches) {
    if (matches.length > 0) {
      this._merge(matches);
      this._notify();
    }
    return matches;
  }

  _merge(newMatches) {
    const existing = new Map();
    for (const m of this._matchCache) {
      existing.set(m.id || `${m.team1}_${m.team2}`, m);
    }
    for (const m of newMatches) {
      const key = m.id || `${m.team1}_${m.team2}`;
      if (key) existing.set(key, m);
    }
    this._matchCache = Array.from(existing.values());
  }

  _notify() {
    for (const cb of this._listeners) {
      try { cb(this._matchCache); } catch {}
    }
  }

  // 获取当前全部赛事
  getMatches() {
    return [...this._matchCache];
  }

  // 按联赛过滤
  getByLeague(leagueName) {
    return this._matchCache.filter(m =>
      m.league.toLowerCase().includes(leagueName.toLowerCase())
    );
  }

  // 输出表格字符串
  render(title) {
    return this.renderer.render(this._matchCache, title);
  }

  renderCompact(title) {
    return this.renderer.renderCompact(this._matchCache, title);
  }

  toJSON() {
    return this.renderer.toJSON(this._matchCache);
  }

  clear() {
    this._matchCache = [];
  }
}

module.exports = { DataCleaner };
