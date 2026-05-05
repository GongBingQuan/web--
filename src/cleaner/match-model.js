// 体育赛事通用数据模型

class Match {
  constructor(data = {}) {
    this.id = data.id || '';
    this.league = data.league || '';
    this.team1 = data.team1 || '';
    this.team2 = data.team2 || '';
    this.team1Icon = data.team1Icon || '';
    this.team2Icon = data.team2Icon || '';
    this.oddsTeam1 = data.oddsTeam1 ?? null;
    this.oddsDraw = data.oddsDraw ?? null;
    this.oddsTeam2 = data.oddsTeam2 ?? null;
    this.matchTime = data.matchTime || '';
    this.score = data.score || '';
    this.reverseOddsTeam1 = data.reverseOddsTeam1 ?? null;
    this.reverseOddsTeam2 = data.reverseOddsTeam2 ?? null;
    this.source = data.source || '';
    this.updatedAt = data.updatedAt || Date.now();
  }

  toTableRow() {
    return {
      联赛: this.league,
      队1: this.team1,
      队2: this.team2,
      队1赔率: this.oddsTeam1,
      平赔率: this.oddsDraw,
      队2赔率: this.oddsTeam2,
      队1反: this.reverseOddsTeam1,
      队2反: this.reverseOddsTeam2,
      比赛时间: this.matchTime,
      比分: this.score,
      来源: this.source,
    };
  }
}

// 反赔率 = 1 / 赔率 (百分比形式)
function calcReverse(odds) {
  if (odds === null || odds === undefined || odds <= 0) return null;
  return parseFloat((1 / odds).toFixed(4));
}

// 赔率格式化
function formatOdds(val) {
  if (val === null || val === undefined) return '-';
  return Number(val).toFixed(2);
}

module.exports = { Match, calcReverse, formatOdds };
