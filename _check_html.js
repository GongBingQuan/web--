const fs = require('fs');
const dir = 'logs/mos077-login';
const files = fs.readdirSync(dir).filter(f => f.startsWith('network_')).sort();
const f = dir + '/' + files[files.length - 1];
const lines = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean);

// find responses with team_name class
const resp = lines.filter(l => {
  try {
    const o = JSON.parse(l);
    return o.type === 'response' && o.status === 200 && (o.body || '').includes('team_name');
  } catch { return false; }
});

console.log('Responses with team_name:', resp.length);
resp.forEach(l => {
  const o = JSON.parse(l);
  const b = o.body || '';
  console.log('size:', b.length, 'url:', o.url.substring(0, 80));
  // extract class names around team/odds/score
  const classMatches = b.match(/class="([^"]*?(?:team|score|odds|league|game|time)[^"]*?)"/gi);
  if (classMatches) {
    const unique = [...new Set(classMatches)].slice(0, 20);
    console.log('  classes:', unique.join(', '));
  }
  // find first game block
  const idx = b.indexOf('team_name');
  if (idx > -1) {
    const snippet = b.substring(Math.max(0, idx - 200), idx + 500).replace(/\n/g, ' ').replace(/\s+/g, ' ');
    console.log('  context:', snippet.substring(0, 600));
  }
});
