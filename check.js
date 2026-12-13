// Contrôle des lots « -10 » : formats, longueurs, emojis, doublons et quasi-doublons avec la banque.
const fs = require('fs');
const path = require('path');
const dir = __dirname;
const bank = JSON.parse(fs.readFileSync(path.join(dir, 'bank.json'), 'utf8'));
const emojiDir = path.join(dir, 'vis', 'node_modules', '@twemoji', 'svg');
const fold = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[  ]/g, ' ').toLowerCase();
const STOP = new Set('le la les un une des de du d l et en au aux qui que quel quelle quels quelles est ont dans par pour sur avec sans ce cette ces son sa ses leur leurs il elle ils elles se ne pas plus ou comme tout tous toute toutes ete etre avoir fait ete entre apres avant depuis lors elles cest nest dont sont etait ete t y a'.split(' '));
const toks = (s) => fold(s).split(/[^a-z0-9]+/).filter((w) => w.length >= 3 && !STOP.has(w));
const CODE = { h: 'Histoire', g: 'Géographie', s: 'Sciences', n: 'Nature', a: 'Arts & lettres', c: 'Cinéma & musique', p: 'Sport', l: 'Langue', m: 'Mythologie & religions', k: 'Gastronomie', t: 'Technologie', o: 'Société' };

// lignes nouvelles
const news = [];
for (const f of fs.readdirSync(path.join(dir, 'new')).filter((x) => new RegExp('^[a-z]-' + (process.argv[2] || '10') + '\\.txt$').test(x)).sort()) {
  fs.readFileSync(path.join(dir, 'new', f), 'utf8').split('\n').forEach((line, n) => {
    line = line.trim(); if (!line || line[0] === '#') return;
    const p = line.split(' | ').map((s) => s.trim());
    news.push({ tag: `${f}:${n + 1}`, cat: CODE[f[0]], p });
  });
}
const problems = [];
const bad = (tag, m) => problems.push(`${tag} : ${m}`);

// index IDF sur la banque (question + bonne réponse)
const docs = bank.map((r) => ({ r, w: new Set(toks(r[1] + ' ' + r[2])) }));
const df = {}; docs.forEach((d) => d.w.forEach((w) => { df[w] = (df[w] || 0) + 1; }));
const idf = (w) => Math.log((docs.length + 1) / ((df[w] || 0) + 1)) + 1;
const cos = (a, b) => { let s = 0, na = 0, nb = 0; a.forEach((w) => { const x = idf(w); na += x * x; if (b.has(w)) s += x * x; }); b.forEach((w) => { const x = idf(w); nb += x * x; }); return s / Math.sqrt(na * nb || 1); };

// emojis
const emoKey = (e) => { const cps = [...e].map((c) => c.codePointAt(0)); for (const k of [cps.filter((n) => n !== 0xfe0f).map((n) => n.toString(16)).join('-'), cps.map((n) => n.toString(16)).join('-')]) if (fs.existsSync(path.join(emojiDir, k + '.svg'))) return k; return null; };
const used = {}; bank.forEach((r) => { if (r[8] && r[8].t === 'emoji') used[r[8].e] = (used[r[8].e] || 0) + 1; });
const inBatch = {};

const seen = new Set(bank.map((r) => fold(r[1])));
const seenAns = {}; bank.forEach((r) => { (seenAns[fold(r[2])] = seenAns[fold(r[2])] || []).push(r); });
const lv = { 1: 0, 2: 0, 3: 0 }, cats = {};
let longest = 0;

news.forEach(({ tag, cat, p }, i) => {
  if (p.length !== 8) return bad(tag, `${p.length} champs`);
  const [lvl, q, ok, w1, w2, w3, why, vis] = p;
  lv[lvl] = (lv[lvl] || 0) + 1; cats[cat] = (cats[cat] || 0) + 1;
  if (![ '1', '2', '3' ].includes(lvl)) bad(tag, `niveau ${lvl}`);
  if (!/ \?$/.test(q)) bad(tag, 'la question ne finit pas par « ?» avec espace');
  if (q.length > 110) bad(tag, `question ${q.length} car.`);
  if (ok.length > 40) bad(tag, `bonne réponse ${ok.length} car.`);
  [w1, w2, w3].forEach((w) => { if (w.length > 44) bad(tag, `choix long « ${w} »`); });
  if (why.length > 140) bad(tag, `explication ${why.length} car.`);
  if (new Set([ok, w1, w2, w3].map(fold)).size !== 4) bad(tag, 'choix en double');
  if (seen.has(fold(q))) bad(tag, 'question déjà dans la banque'); seen.add(fold(q));
  const fq = fold(q), fo = fold(ok).replace(/^(le |la |les |l'|un |une )/, '');
  if (fo.length > 3 && fq.includes(fo)) bad(tag, `la réponse figure dans la question « ${ok} »`);
  const L = [ok, w1, w2, w3].map((s) => s.length); if (L[0] === Math.max(...L)) longest++;
  const m = vis.match(/^e\s*(\S+)$/u);
  if (m) { const k = emoKey(m[1]); if (!k) bad(tag, `emoji absent ${m[1]}`); else { inBatch[k] = (inBatch[k] || 0) + 1; if ((used[k] || 0) + inBatch[k] > 3) bad(tag, `emoji ${m[1]} déjà utilisé ${used[k] || 0}× dans la banque (+${inBatch[k]} ici)`); if (inBatch[k] > 2) bad(tag, `emoji ${m[1]} 3× dans le lot`); } }
  // doublons de réponse et similarité
  const sameAns = seenAns[fold(ok)] || [];
  sameAns.forEach((r) => console.log(`~ MÊME RÉPONSE  ${tag} « ${q.slice(0, 60)} » ↔ « ${r[1].slice(0, 70)} » → ${r[2]}`));
  const mine = new Set(toks(q + ' ' + ok));
  const best = docs.map((d) => ({ d, s: cos(mine, d.w) })).sort((a, b) => b.s - a.s).slice(0, 2);
  best.forEach(({ d, s }) => { if (s >= 0.34) console.log(`~ PROCHE ${s.toFixed(2)}  ${tag} « ${q.slice(0, 62)} » ↔ « ${d.r[1].slice(0, 72)} » → ${d.r[2]}`); });
  for (let j = 0; j < i; j++) { const o = news[j].p; if (o.length !== 8) continue; const s = cos(mine, new Set(toks(o[1] + ' ' + o[2]))); if (s >= 0.4) console.log(`~ PROCHE (lot) ${s.toFixed(2)}  ${tag} ↔ ${news[j].tag}`); }
});
console.log(`\n${news.length} questions · niveaux ${JSON.stringify(lv)} · thèmes ${JSON.stringify(cats)}`);
console.log(`bonne réponse la plus longue : ${longest}/${news.length} (${Math.round(100 * longest / news.length)} %)`);
console.log(problems.length ? '\nPROBLÈMES :\n' + problems.join('\n') : '\nAucun problème de format.');
