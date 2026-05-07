// mos077 体育数据解析器
// 解析 transform.php 返回的 XML 赛事数据

const { Match, calcReverse } = require('./match-model');

class Mos077Parser {
  constructor() {
    this.leagueMap = {};
  }

  parseXML(xmlText) {
    if (!xmlText) return [];
    const matches = [];

    // 检测格式: XML <game> 标签 vs HTML <div> 结构
    if (xmlText.includes('<game ') || xmlText.includes('<game>')) {
      return this._parseXMLGames(xmlText);
    }

    // 提取 pgdata 中的比赛行 (HTML 格式)
    const pgdataMatch = xmlText.match(/<(?:pgdata|pageData)>([\s\S]*?)<\/(?:pgdata|pageData)>/);
    if (!pgdataMatch) return [];

    const html = pgdataMatch[1];

    // 解析 pgcount 行: <pgcount id="108498" date="2026-05-05" ...>
    const pgcountRegex = /<pgcount\s+id="(\d+)"[^>]*>/g;
    let pgMatch;
    while ((pgMatch = pgcountRegex.exec(xmlText)) !== null) {
      const id = pgMatch[1];

      // 提取对应日期的比赛数据
      const dateMatch = xmlText.match(new RegExp(`<pgcount\\s+id="${id}"[^>]*date="([^"]+)"`));
      const date = dateMatch ? dateMatch[1] : '';

      // 用简易 HTML 解析提取 league/team/odds
      // 结构: <div>联赛名</div><div class="game_time">时间</div><div class="away_name">主队</div>...
    }

    // 从 HTML 中提取比赛数据
    // 典型的 HTML 结构：
    // <div class="today_list" id="G_108498_1">
    //   <div class="today_time">22:45</div>
    //   <div class="score">0-0</div>
    //   <div class="team_name"><img src="icon1.svg">AC米兰</div>
    //   <div class="team_name">尤文图斯<img src="icon2.svg"></div>
    //   <div class="odds">2.30</div>
    //   <div class="odds">3.20</div>
    //   <div class="odds">3.80</div>
    //   <div class="rb_odds">0.85</div>
    //   <div class="rb_odds">0.85</div>
    // </div>

    // 提取联赛名
    const leagueRegex = /<div[^>]*class="[^"]*league[^"]*"[^>]*>([^<]+)<\/div>/gi;
    let leagueMatch;
    const leagues = [];
    while ((leagueMatch = leagueRegex.exec(html)) !== null) {
      leagues.push(leagueMatch[1].trim());
    }

    // 提取比赛块
    const gameBlocks = html.split(/<div[^>]*class="[^"]*today_list[^"]*"[^>]*>/g);
    for (let i = 1; i < gameBlocks.length; i++) {
      const block = gameBlocks[i];
      const match = this._parseGameBlock(block, leagues, i);
      if (match) {
        match.source = 'mos077';
        match.id = `mos077_${match.league}_${match.team1}_${match.team2}_${match.matchTime}`;
        matches.push(match);
      }
    }

    return matches;
  }

  _parseGameBlock(html, leagues, index) {
    try {
      // 提取联赛名（根据 block 位置估算）
      const leagueDivs = html.match(/<div[^>]*class="[^"]*league[^"]*"[^>]*>([^<]+)<\/div>/gi) || [];
      const league = leagueDivs.length > 0
        ? leagueDivs[0].replace(/<[^>]+>/g, '').trim()
        : (leagues[leagues.length - 1] || '');

      // 提取比赛时间
      const timeMatch = html.match(/<div[^>]*class="[^"]*today_time[^"]*"[^>]*>([^<]+)<\/div>/i);
      const matchTime = timeMatch ? timeMatch[1].trim() : '';

      // 提取比分
      const scoreMatch = html.match(/<div[^>]*class="[^"]*score[^"]*"[^>]*>([^<]+)<\/div>/i);
      const score = scoreMatch ? scoreMatch[1].trim() : '';

      // 提取队伍名和图标
      const teamDivs = html.match(/<div[^>]*class="[^"]*team_name[^"]*"[^>]*>([\s\S]*?)<\/div>/gi) || [];
      const teams = teamDivs.map(d => {
        const iconMatch = d.match(/<img[^>]*src="([^"]*)"[^>]*>/i);
        const text = d.replace(/<[^>]+>/g, '').trim();
        return {
          name: text,
          icon: iconMatch ? iconMatch[1] : '',
        };
      });

      // 提取赔率
      const oddsDivs = html.match(/<div[^>]*class="[^"]*odds[^"]*"[^>]*>([^<]+)<\/div>/gi) || [];
      const odds = oddsDivs.map(d => parseFloat(d.replace(/<[^>]+>/g, '').trim()));

      // 提取反赔率
      const rbDivs = html.match(/<div[^>]*class="[^"]*rb_odds[^"]*"[^>]*>([^<]+)<\/div>/gi) || [];
      const rbOdds = rbDivs.map(d => parseFloat(d.replace(/<[^>]+>/g, '').trim()));

      if (teams.length >= 2 && odds.length >= 1) {
        return new Match({
          league,
          team1: teams[0]?.name || '',
          team2: teams[1]?.name || '',
          team1Icon: teams[0]?.icon || '',
          team2Icon: teams[1]?.icon || '',
          oddsTeam1: odds[0] || null,
          oddsDraw: odds[1] || null,
          oddsTeam2: odds[2] || null,
          matchTime,
          score,
          reverseOddsTeam1: rbOdds[0] || calcReverse(odds[0]),
          reverseOddsTeam2: rbOdds[1] || calcReverse(odds[2]),
        });
      }
    } catch {}
    return null;
  }

  async extractFromPage(page) {
    return page.evaluate(() => {
      const results = [];
      let currentLeague = '';

      const extractTeam = (el) => ({
        name: el.textContent.trim(),
        icon: el.querySelector('img')?.src || '',
      });

      const collect = (el) => {
        const leagueEl = el.closest('[class*="league"]') || el.parentElement?.querySelector('[class*="league"]');
        if (leagueEl) currentLeague = leagueEl.textContent.trim();

        const timeEl = el.querySelector('.today_time, .game_time');
        const scoreEl = el.querySelector('.score');
        const teamEls = el.querySelectorAll('.team_name');
        const oddsEls = el.querySelectorAll('.odds');
        const rbEls = el.querySelectorAll('.rb_odds');

        if (teamEls.length < 2) return;

        const teams = [];
        teamEls.forEach(t => teams.push(extractTeam(t)));
        const odds = [];
        oddsEls.forEach(o => {
          const v = parseFloat(o.textContent.trim());
          if (!isNaN(v)) odds.push(v);
        });
        const rbOdds = [];
        rbEls.forEach(r => {
          const v = parseFloat(r.textContent.trim());
          if (!isNaN(v)) rbOdds.push(v);
        });

        results.push({
          league: currentLeague,
          team1: teams[0].name, team2: teams[1].name,
          team1Icon: teams[0].icon, team2Icon: teams[1].icon,
          oddsTeam1: odds[0] || null, oddsDraw: odds[1] || null, oddsTeam2: odds[2] || null,
          matchTime: timeEl ? timeEl.textContent.trim() : '',
          score: scoreEl ? scoreEl.textContent.trim() : '',
          reverseOddsTeam1: rbOdds[0] || null, reverseOddsTeam2: rbOdds[1] || null,
          source: 'mos077',
        });
      };

      const gameDivs = document.querySelectorAll('[id^="G_"]');
      if (gameDivs.length > 0) {
        gameDivs.forEach(el => collect(el));
      }

      if (results.length === 0) {
        const todayLists = document.querySelectorAll('.today_list');
        todayLists.forEach(el => collect(el));
      }

      return results;
    });
  }

  // 直接从 XML 文本解析（备用，当无法用 DOM 解析时）
  parseXMLSimple(xmlText) {
    const matches = [];
    const rows = xmlText.match(/<pgcount[\s\S]*?<\/pgcount>/g) || [];

    for (const row of rows) {
      const idMatch = row.match(/id="(\d+)"/);
      const dateMatch = row.match(/date="([^"]+)"/);
      if (!idMatch) continue;

      const id = idMatch[1];
      const date = dateMatch ? dateMatch[1] : '';

      const dataStart = xmlText.indexOf(`id="${id}"`);
      if (dataStart < 0) continue;
    }

    return matches;
  }

  toStructuredJSON(matches, options = {}) {
    const data = {
      source: 'mos077',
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

  _parseXMLGames(xmlText) {
    const matches = [];
    try {
      const gameRegex = /<game[^>]*>([\s\S]*?)<\/game>/gi;
      let gm;
      while ((gm = gameRegex.exec(xmlText)) !== null) {
        const content = gm[1];

        const leagueMatch = content.match(/<LEAGUE[^>]*>([^<]+)<\/LEAGUE>/i);
        const teamHMatch = content.match(/<TEAM_H[^>]*>([^<]+)<\/TEAM_H>/i);
        const teamCMatch = content.match(/<TEAM_C[^>]*>([^<]+)<\/TEAM_C>/i);
        const scoreHMatch = content.match(/<SCORE_H[^>]*>([^<]*)<\/SCORE_H>/i);
        const scoreCMatch = content.match(/<SCORE_C[^>]*>([^<]*)<\/SCORE_C>/i);
        const dateTimeMatch = content.match(/<DATETIME[^>]*>([^<]+)<\/DATETIME>/i);
        const iorMhMatch = content.match(/<IOR_MH[^>]*>([^<]+)<\/IOR_MH>/i);
        const iorMcMatch = content.match(/<IOR_MC[^>]*>([^<]+)<\/IOR_MC>/i);
        const iorMnMatch = content.match(/<IOR_MN[^>]*>([^<]+)<\/IOR_MN>/i);
        const gidMatch = content.match(/<GID[^>]*>([^<]+)<\/GID>/i);

        const team1 = teamHMatch ? teamHMatch[1].trim() : '';
        const team2 = teamCMatch ? teamCMatch[1].trim() : '';
        if (!team1 || !team2) continue;

        const league = leagueMatch ? leagueMatch[1].trim() : '';
        const dateTime = dateTimeMatch ? dateTimeMatch[1].trim() : '';
        const scoreH = scoreHMatch ? scoreHMatch[1].trim() : '';
        const scoreC = scoreCMatch ? scoreCMatch[1].trim() : '';
        const score = scoreH || scoreC ? (scoreH || '?') + '-' + (scoreC || '?') : '';

        const odds1 = iorMhMatch ? parseFloat(iorMhMatch[1]) : null;
        const oddsX = iorMnMatch ? parseFloat(iorMnMatch[1]) : null;
        const odds2 = iorMcMatch ? parseFloat(iorMcMatch[1]) : null;

        const match = new Match({
          id: gidMatch ? 'mos077_' + gidMatch[1] : '',
          league,
          team1,
          team2,
          oddsTeam1: odds1 && !isNaN(odds1) ? odds1 : null,
          oddsDraw: oddsX && !isNaN(oddsX) ? oddsX : null,
          oddsTeam2: odds2 && !isNaN(odds2) ? odds2 : null,
          matchTime: dateTime,
          score,
          source: 'mos077',
          updatedAt: Date.now(),
        });
        matches.push(match);
      }
    } catch {}
    return matches;
  }
}

module.exports = { Mos077Parser };
