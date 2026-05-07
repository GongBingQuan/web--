// 体育赛事表格渲染器

const { Match, formatOdds } = require('./match-model');

class TableRenderer {
  render(matches, title = '体育赛事赔率表') {
    if (!matches || matches.length === 0) {
      return '暂无赛事数据';
    }

    // 按联赛分组
    const groups = {};
    for (const m of matches) {
      const league = m.league || '未分类';
      if (!groups[league]) groups[league] = [];
      groups[league].push(m);
    }

    const lines = [];
    lines.push('');
    lines.push(`╔══════════════════════════════════════════════════════════════════════════════════════════╗`);
    lines.push(`║  ${title.padEnd(88)}║`);
    lines.push(`╠══════════════════════════════════════════════════════════════════════════════════════════╣`);
    lines.push(`║  更新时间: ${new Date().toLocaleString('zh-CN')}  |  赛事: ${matches.length} 场${' '.repeat(40)}║`);
    lines.push(`╚══════════════════════════════════════════════════════════════════════════════════════════╝`);
    lines.push('');

    for (const [league, leagueMatches] of Object.entries(groups)) {
      lines.push(`  ┌─ ${league} ──────────────────────────────────────────────────────────────┐`);

      for (const m of leagueMatches) {
        const t1 = m.team1.padEnd(16);
        const t2 = m.team2.padEnd(16);
        const o1 = formatOdds(m.oddsTeam1).padStart(6);
        const od = formatOdds(m.oddsDraw).padStart(6);
        const o2 = formatOdds(m.oddsTeam2).padStart(6);
        const r1 = formatOdds(m.reverseOddsTeam1).padStart(6);
        const r2 = formatOdds(m.reverseOddsTeam2).padStart(6);
        const time = (m.matchTime || '').padStart(8);
        const score = (m.score || '').padStart(5);

        lines.push(`  │ ${t1} ${o1} (反${r1}) ${score} │`);
        lines.push(`  │ ${t2} ${o2} (反${r2}) ${time} │`);
        if (m.oddsDraw !== null) {
          lines.push(`  │ ${'平局'.padEnd(16)} ${od.padStart(6)}${' '.repeat(28)}│`);
        }
        lines.push(`  │${'─'.repeat(54)}│`);
      }

      lines.push(`  └${'─'.repeat(54)}┘`);
      lines.push('');
    }

    return lines.join('\n');
  }

  renderCompact(matches, title = '体育赛事赔率') {
    if (!matches || matches.length === 0) {
      return '暂无赛事数据';
    }

    const header = `${'联赛'.padEnd(10)} ${'队1'.padEnd(14)} ${'队2'.padEnd(14)} ${'主胜'.padStart(6)} ${'平局'.padStart(6)} ${'客胜'.padStart(6)} ${'主反'.padStart(6)} ${'客反'.padStart(6)} ${'时间'.padStart(8)}`;
    const sep = '─'.repeat(header.length);

    const lines = [title, sep, header, sep];

    for (const m of matches) {
      const league = (m.league || '').substring(0, 10).padEnd(10);
      const t1 = m.team1.substring(0, 14).padEnd(14);
      const t2 = m.team2.substring(0, 14).padEnd(14);
      const o1 = formatOdds(m.oddsTeam1).padStart(6);
      const od = formatOdds(m.oddsDraw).padStart(6);
      const o2 = formatOdds(m.oddsTeam2).padStart(6);
      const r1 = formatOdds(m.reverseOddsTeam1).padStart(6);
      const r2 = formatOdds(m.reverseOddsTeam2).padStart(6);
      const time = (m.matchTime || '').padStart(8);
      lines.push(`${league} ${t1} ${t2} ${o1} ${od} ${o2} ${r1} ${r2} ${time}`);
    }

    lines.push(`${sep}\n共 ${matches.length} 场 | ${new Date().toLocaleString('zh-CN')}`);
    return lines.join('\n');
  }

  toJSON(matches) {
    return matches.map(m => m.toTableRow());
  }
}

module.exports = { TableRenderer };
