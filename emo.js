// Usage : node emo.js "🛡️ 🏛️ ⚔️" -> état de chaque emoji (existe ? combien de fois utilisé dans la banque ?)
const fs = require('fs'), path = require('path');
const dir = __dirname;
const emojiDir = path.join(dir, 'vis', 'node_modules', '@twemoji', 'svg');
const bank = require('./bank.json');
const used = {};
bank.forEach((r) => { if (r[8] && r[8].t === 'emoji') used[r[8].e] = (used[r[8].e] || 0) + 1; });
// lots en cours (fichiers new/*-11.txt) : on compte aussi leurs emojis
const batch = process.argv[3] || '11';
const inB = {};
for (const f of fs.readdirSync(path.join(dir, 'new')).filter((x) => new RegExp('^[a-z]-' + batch + '\\.txt$').test(x))) {
  for (const line of fs.readFileSync(path.join(dir, 'new', f), 'utf8').split('\n')) {
    const m = line.match(/\| e(\S+)\s*$/);
    if (m) { const k = key(m[1]); if (k) inB[k] = (inB[k] || 0) + 1; }
  }
}
function key(e) {
  const cps = [...e].map((c) => c.codePointAt(0));
  for (const k of [cps.filter((n) => n !== 0xfe0f).map((n) => n.toString(16)).join('-'), cps.map((n) => n.toString(16)).join('-')]) if (fs.existsSync(path.join(emojiDir, k + '.svg'))) return k;
  return null;
}
for (const e of process.argv[2].split(/\s+/).filter(Boolean)) {
  const k = key(e);
  console.log(e, k ? `ok ${k} banque=${used[k] || 0} lot=${inB[k] || 0}${(used[k] || 0) + (inB[k] || 0) >= 3 ? '  PLEIN' : ''}` : 'ABSENT');
}
