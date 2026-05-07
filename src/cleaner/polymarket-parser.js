const { Match, calcReverse } = require('./match-model');

class PolymarketParser {
  constructor() {
    this._eventSlugMap = {};
  }

  parseSSRData(ssrJson) {
    if (!ssrJson) return [];
    const matches = [];
    try {
      const data = typeof ssrJson === 'string' ? JSON.parse(ssrJson) : ssrJson;
      const pp = data.props?.pageProps || {};
      const queries = pp.dehydratedState?.queries || [];

      const popularCounts = queries.find(q => q.queryKey?.[0] === 'sportsPopularCounts')?.state?.data || {};
      const volumes = queries.find(q => q.queryKey?.[0] === 'sportsVolumes')?.state?.data || {};
      const leagueNames = this._buildLeagueNameMap(pp.footerData || [], popularCounts, volumes);

      const seenIds = new Set();

      // 1) 从 JSON-LD Schema 提取完整赛事数据（队名、价格、日期最完整）
      const schemaData = pp.collectionPageSchemaData || {};
      const schemaBlocks = Array.isArray(schemaData) ? schemaData : (schemaData.events || []);
      for (const block of schemaBlocks) {
        const items = block.itemListElement || (Array.isArray(block) ? block : []);
        if (!Array.isArray(items)) continue;
        for (const entry of items) {
          const evt = entry.item || entry;
          const name = evt.name || '';
          if (!name) continue;

          const url = evt.url || '';
          const leagueCode = this._extractLeagueFromUrl(url);
          const league = leagueNames[leagueCode] || leagueCode || '';

          const teams = this._parseTeamsFromName(name);
          const id = url.split('/').pop() || name;
          if (seenIds.has(id)) continue;
          seenIds.add(id);

          if (teams.team1 && teams.team2) {
            const match = new Match({
              id,
              league,
              team1: teams.team1,
              team2: teams.team2,
              team1Icon: evt.image || '',
              oddsTeam1: this._parseOfferPrice(evt.offers),
              oddsTeam2: null,
              matchTime: evt.startDate || evt.endDate || '',
              source: 'polymarket',
              updatedAt: Date.now(),
            });
            matches.push(match);
            this._eventSlugMap[id] = match;
            this._eventSlugMap[teams.team1 + '_' + teams.team2] = match;
          }
        }
      }

      // 2) 从 parentToChildEventIds 补充更多赛事（slug → {team codes}）
      const parentChild = queries.find(q => q.queryKey?.[0] === 'parentToChildEventIds');
      const slugMap = parentChild?.state?.data;
      if (slugMap && typeof slugMap === 'object' && !Array.isArray(slugMap)) {
        for (const slug of Object.keys(slugMap)) {
          if (seenIds.has(slug)) continue;
          seenIds.add(slug);

          const parts = slug.split('-');
          if (parts.length < 4) continue;
          const lc = parts[0];
          const t1c = parts[1];
          const t2c = parts[2];
          const dateStr = parts.slice(3).join('-');

          const match = new Match({
            id: slug,
            league: leagueNames[lc] || lc,
            team1: this._decodeTeamCode(t1c),
            team2: this._decodeTeamCode(t2c),
            matchTime: dateStr,
            source: 'polymarket',
            updatedAt: Date.now(),
          });
          matches.push(match);
          this._eventSlugMap[slug] = match;
        }
      }

      // 3) 从联赛列表补充联赛名
      for (const q of queries) {
        const key = Array.isArray(q.queryKey) ? q.queryKey[0] : null;
        if (key === 'leaguesWithUpcomingGames' && Array.isArray(q.state?.data)) {
          for (const lc of q.state.data) {
            const name = leagueNames[lc] || lc;
            if (typeof name === 'string' && !seenIds.has('_league_' + lc)) {
              seenIds.add('_league_' + lc);
            }
          }
        }
      }
    } catch (e) {}
    return matches;
  }

  _extractLeagueFromUrl(url) {
    if (!url) return '';
    const m = url.match(/\/sports\/([^/]+)\//);
    return m ? m[1] : '';
  }

  _parseTeamsFromName(name) {
    if (!name) return { team1: '', team2: '' };

    let m;

    // "Team A vs Team B" (各种分隔符)
    m = name.match(/^(.+?)\s+(?:vs\.?|VS|@)\s+(.+?)$/);
    if (m) return { team1: this._cleanTeamName(m[1]), team2: this._cleanTeamName(m[2]) };

    // 中文分隔: "TeamA与TeamB", "TeamA对TeamB", "TeamA×TeamB"
    m = name.match(/^(.+?)\s*(?:与|对|\u00d7|X|x)\s*(.+?)$/);
    if (m) return { team1: this._cleanTeamName(m[1]), team2: this._cleanTeamName(m[2]) };

    // "Team A contre Team B"
    m = name.match(/^(.+?)\s+(?:contre|against|and)\s+(.+?)$/i);
    if (m) return { team1: this._cleanTeamName(m[1]), team2: this._cleanTeamName(m[2]) };

    // "Team A - Team B"
    m = name.match(/^(.+?)\s+[-–—]\s+(.+?)$/);
    if (m) return { team1: this._cleanTeamName(m[1]), team2: this._cleanTeamName(m[2]) };

    // "Team A . Team B" (中文间隔号)
    m = name.match(/^(.+?)\s*[.Â·\u00b7]\s*(.+?)$/);
    if (m) return { team1: this._cleanTeamName(m[1]), team2: this._cleanTeamName(m[2]) };

    return { team1: name.substring(0, 40), team2: '' };
  }

  _cleanTeamName(name) {
    return name.replace(/足球俱乐部/g, ' FC').replace(/CF\s*/g, 'CF ').replace(/\s*\([^)]*\)\s*/g, '').trim();
  }

  _parseOfferPrice(offers) {
    if (!offers) return null;
    const arr = Array.isArray(offers) ? offers : [offers];
    for (const o of arr) {
      if (o.price) {
        const p = parseFloat(o.price);
        if (!isNaN(p) && p > 0) return p;
      }
    }
    return null;
  }

  _decodeTeamCode(code) {
    const map = {
      ars: 'Arsenal', bur: 'Burnley', mun: 'Bayern Munich', mix: 'Mix', com: 'Com',
      gtm: 'Getafe', xel: 'Xelaju', enl: 'Envigado', bor: 'Boro', roc: 'Rocheda',
      nwsl: 'NWSL', kcc: 'Kansas City', bos: 'Boston', tho: 'Thorns', roy: 'Royals',
      spi: 'Spirit', rei: 'Reign', chi: 'Chicago', wav: 'Wave',
      atl: 'Atletico', atm: 'Atletico Madrid', ful: 'Fulham', cry: 'Crystal Palace',
      bre: 'Brentford', wol: 'Wolves', new: 'Newcastle', wes: 'West Ham',
      eve: 'Everton', lei: 'Leicester', sou: 'Southampton', tot: 'Tottenham',
      mun: 'Manchester Utd', mci: 'Manchester City', liv: 'Liverpool', che: 'Chelsea',
      avl: 'Aston Villa', bha: 'Brighton', bou: 'Bournemouth', nfo: 'Nottingham',
      ips: 'Ipswich', sun: 'Sunderland', mid: 'Middlesbrough', nor: 'Norwich',
      wat: 'Watford', stk: 'Stoke', swa: 'Swansea', car: 'Cardiff',
      brm: 'Birmingham', der: 'Derby', hut: 'Huddersfield', bla: 'Blackburn',
      pre: 'Preston', qpr: 'QPR', mil: 'Millwall', lut: 'Luton',
      bar: 'Barcelona', rma: 'Real Madrid', ama: 'Atletico Madrid', atm1: 'Atletico Madrid',
      sei: 'Sevilla', soc: 'Real Sociedad', bil: 'Athletic Bilbao', bet: 'Real Betis',
      vil: 'Villarreal', val: 'Valencia', get: 'Getafe', cel: 'Celta Vigo',
      osa: 'Osasuna', ray: 'Rayo Vallecano', pal: 'Palmas', esp: 'Espanyol',
      lev: 'Levante', gra: 'Granada', cad: 'Cadiz', alg: 'Almeria',
      huel: 'Huelva', elc: 'Elche', mall: 'Mallorca', vall: 'Valladolid',
      girona: 'Girona',
      bri: 'Brighton', mac: 'Macclesfield', 'not': 'Nottingham', lee: 'Leeds',
      ast: 'Aston Villa', got: 'Gothenburg', das: 'Darmstadt', ang: 'Angers',
      cou: 'Courtrai', rea: 'Real Madrid', mad: 'Madrid', rso: 'Real Sociedad',
      mal: 'Malaga', ovi: 'Oviedo', sev: 'Sevilla', ala: 'Alaves',
      gir: 'Girona',
    };
    return map[code] || code;
  }

  _buildLeagueNameMap(footerData, popularCounts, volumes) {
    const names = {};
    const allKeys = new Set([
      ...Object.keys(popularCounts),
      ...Object.keys(volumes),
    ]);
    for (const k of allKeys) {
      names[k] = k;
    }

    const known = {
      epl: '英超', ucl: '欧冠', laliga: '西甲', lal: '西甲', seriea: '意甲', bundesliga: '德甲',
      ligue1: '法甲', mls: '美职联', ahl: 'AHL', atp: 'ATP', aus: '澳超',
      csl: '中超', jleague: 'J联赛', kleague: 'K联赛',
      cs2: 'CS2', 'league-of-legends': '英雄联盟', dota2: 'Dota2',
      nba: 'NBA', nfl: 'NFL', nhl: 'NHL', mlb: 'MLB',
      ufc: 'UFC', boxing: '拳击',
      gtm: '危地马拉甲', enl: '哥伦甲', nwsl: 'NWSL',
      spl: '沙特联', lol: '英雄联盟',
      sud: 'Sud', lib: 'Lib', ja2: 'J2联赛', challenger: 'ATP挑战赛',
    };
    for (const [k, v] of Object.entries(known)) {
      names[k] = v;
    }
    return names;
  }

  parseWSSportsEvent(wsPayload) {
    if (!wsPayload || !wsPayload.homeTeam || !wsPayload.awayTeam) return null;
    const league = wsPayload.leagueAbbreviation || wsPayload.league || '';
    const match = new Match({
      id: wsPayload.gameId ? `game_${wsPayload.gameId}` : `${league}_${wsPayload.homeTeam}_${wsPayload.awayTeam}`,
      league,
      team1: wsPayload.homeTeam,
      team2: wsPayload.awayTeam,
      score: wsPayload.score || '',
      matchTime: wsPayload.date || wsPayload.startDate || '',
      source: 'polymarket',
      updatedAt: Date.now(),
    });
    match._wsLive = wsPayload.live;
    match._wsEnded = wsPayload.ended;
    match._wsPeriod = wsPayload.period;
    match._wsStatus = wsPayload.status;
    return match;
  }

  parseWSTrade(wsPayload) {
    if (!wsPayload || !wsPayload.asset) return null;
    const payload = wsPayload.payload || wsPayload;
    return {
      assetId: payload.asset || '',
      eventSlug: payload.eventSlug || '',
      conditionId: payload.conditionId || '',
      outcome: payload.outcome || '',
      outcomeIndex: payload.outcomeIndex ?? null,
      price: payload.price ?? null,
      trader: payload.name || payload.proxyWallet || '',
      timestamp: Date.now(),
    };
  }

  parseCLOBOrderBook(wsPayload) {
    if (!wsPayload) return null;
    return {
      market: wsPayload.market || '',
      assetId: wsPayload.asset_id || '',
      bids: wsPayload.bids || [],
      asks: wsPayload.asks || [],
      priceChanges: wsPayload.price_changes || [],
      timestamp: Date.now(),
    };
  }

  updateMatchFromTrade(match, trade) {
    if (!match || !trade) return false;
    const price = typeof trade.price === 'number' ? trade.price : parseFloat(trade.price);
    if (isNaN(price) || price <= 0) return false;
    const odds = parseFloat((1 / price).toFixed(2));
    if (trade.outcomeIndex === 0) {
      match.oddsTeam1 = odds;
    } else if (trade.outcomeIndex === 1) {
      match.oddsTeam2 = odds;
    }
    match.updatedAt = Date.now();
    return true;
  }

  updateMatchFromOrderBook(match, orderBook) {
    if (!match || !orderBook) return false;
    if (orderBook.bids && orderBook.bids.length > 0) {
      const bestBid = orderBook.bids.reduce((max, b) => {
        const p = parseFloat(b.price);
        return p > max ? p : max;
      }, 0);
      if (bestBid > 0) {
        match.oddsTeam1 = parseFloat((1 / bestBid).toFixed(2));
      }
    }
    if (orderBook.asks && orderBook.asks.length > 0) {
      const bestAsk = orderBook.asks.reduce((min, a) => {
        const p = parseFloat(a.price);
        return p < min ? p : min;
      }, Infinity);
      if (bestAsk < Infinity) {
        match.oddsTeam2 = parseFloat((1 / bestAsk).toFixed(2));
      }
    }
    match.updatedAt = Date.now();
    return true;
  }

  updateMatchFromSportsEvent(match, wsEvent) {
    if (!match || !wsEvent) return false;
    if (wsEvent.score) match.score = wsEvent.score;
    if (wsEvent.status) match._wsStatus = wsEvent.status;
    match.updatedAt = Date.now();
    return true;
  }

  searchByEventSlug(slug) {
    return this._eventSlugMap[slug] || null;
  }

  searchByTeam(teamName) {
    const lower = teamName.toLowerCase();
    return Object.values(this._eventSlugMap).find(m =>
      m && m.team1 && m.team2 && (m.team1.toLowerCase().includes(lower) || m.team2.toLowerCase().includes(lower))
    ) || null;
  }

  toStructuredJSON(matches, options = {}) {
    const data = {
      source: 'polymarket',
      generatedAt: new Date().toISOString(),
      matchCount: matches.length,
      matches: matches.map(m => ({
        id: m.id,
        league: m.league,
        team1: m.team1,
        team2: m.team2,
        team1Icon: m.team1Icon,
        team2Icon: m.team2Icon,
        oddsTeam1: m.oddsTeam1,
        oddsDraw: m.oddsDraw,
        oddsTeam2: m.oddsTeam2,
        reverseOddsTeam1: m.reverseOddsTeam1,
        reverseOddsTeam2: m.reverseOddsTeam2,
        score: m.score,
        matchTime: m.matchTime,
        source: m.source,
        updatedAt: m.updatedAt,
      })),
      summary: {
        byLeague: this._groupBy(matches, 'league'),
        liveCount: matches.filter(m => m.score).length,
        totalLeagues: new Set(matches.map(m => m.league)).size,
      },
      ...options,
    };
    return data;
  }

  _groupBy(arr, key) {
    const groups = {};
    for (const item of arr) {
      const val = item[key] || 'unknown';
      if (!groups[val]) groups[val] = 0;
      groups[val]++;
    }
    return groups;
  }

  parseEventsFromNextJS(jsonData) {
    const matches = [];
    try {
      const data = typeof jsonData === 'string' ? JSON.parse(jsonData) : jsonData;
      const queries = data.pageProps?.dehydratedState?.queries || [];

      for (const q of queries) {
        const stateData = q.state?.data;
        if (!Array.isArray(stateData)) continue;

        for (const item of stateData) {
          if (item.question && item.outcomePrices) {
            const m = this._marketToMatch(item);
            if (m) matches.push(m);
          }
        }
      }
    } catch {}
    return matches;
  }

  parseMarkets(marketsArray) {
    if (!Array.isArray(marketsArray)) return [];
    return marketsArray.map(m => this._marketToMatch(m)).filter(Boolean);
  }

  _marketToMatch(market) {
    try {
      const question = market.question || '';
      const outcomes = market.outcomes || ['Yes', 'No'];
      const prices = market.outcomePrices || [];

      const teams = this._parseTeams(question);
      const league = this._parseLeague(market.tags || []);

      const yesPrice = prices[0] !== undefined ? parseFloat(prices[0]) : null;
      const noPrice = prices[1] !== undefined ? parseFloat(prices[1]) : null;

      if (teams.team1 && teams.team2) {
        return new Match({
          league: league || 'Polymarket',
          team1: teams.team1,
          team2: teams.team2,
          team1Icon: market.icon || market.image || '',
          team2Icon: '',
          oddsTeam1: yesPrice ? parseFloat((1 / yesPrice).toFixed(2)) : null,
          oddsTeam2: noPrice ? parseFloat((1 / noPrice).toFixed(2)) : null,
          oddsDraw: null,
          matchTime: market.endDateIso || market.endDate || '',
          source: 'polymarket',
        });
      }

      if (outcomes.length === 3) {
        return new Match({
          league: league || 'Polymarket',
          team1: outcomes[0],
          team2: outcomes[2],
          oddsTeam1: prices[0] ? parseFloat((1 / parseFloat(prices[0])).toFixed(2)) : null,
          oddsDraw: prices[1] ? parseFloat((1 / parseFloat(prices[1])).toFixed(2)) : null,
          oddsTeam2: prices[2] ? parseFloat((1 / parseFloat(prices[2])).toFixed(2)) : null,
          matchTime: market.endDateIso || market.endDate || '',
          source: 'polymarket',
        });
      }
    } catch {}
    return null;
  }

  _parseTeams(question) {
    if (!question) return { team1: '', team2: '' };

    let m = question.match(/Will\s+(.+?)\s+(?:beat|win|defeat|vs\.?)\s+(.+?)\s*\??$/i);
    if (m) return { team1: m[1].trim(), team2: m[2].trim() };

    m = question.match(/^(.+?)\s+(?:vs\.?|@)\s+(.+?)$/i);
    if (m) return { team1: m[1].trim(), team2: m[2].trim() };

    return { team1: question.substring(0, 40), team2: '' };
  }

  _parseLeague(tags) {
    if (!Array.isArray(tags)) return '';
    const sportTags = tags.filter(t =>
      typeof t === 'object' && t.label
    );
    if (sportTags.length > 0) {
      return sportTags.map(t => t.label).join('/');
    }
    const stringTags = tags.filter(t => typeof t === 'string');
    return stringTags[0] || '';
  }

  parseGammaEvents(events) {
    if (!Array.isArray(events)) return [];
    const matches = [];

    for (const event of events) {
      const title = event.title || '';
      const teams = this._parseTeams(title);
      const markets = event.markets || [];

      if (teams.team1 && teams.team2 && markets.length > 0) {
        const match = new Match({
          league: title.substring(0, 30),
          team1: teams.team1,
          team2: teams.team2,
          team1Icon: event.icon || '',
          matchTime: event.startDate || event.endDate || '',
          source: 'polymarket',
        });

        for (const mkt of markets) {
          const prices = mkt.outcomePrices || [];
          if (prices.length >= 2) {
            const p1 = parseFloat(prices[0]);
            const p2 = parseFloat(prices[prices.length - 1]);
            match.oddsTeam1 = p1 > 0 ? parseFloat((1 / p1).toFixed(2)) : null;
            match.oddsTeam2 = p2 > 0 ? parseFloat((1 / p2).toFixed(2)) : null;
          }
        }

        matches.push(match);
      }
    }

    return matches;
  }
}

module.exports = { PolymarketParser };
