// Assemble la banque, contrôle les données, prépare les images et produit culture-g.html
const fs = require('fs');
const path = require('path');
const dir = __dirname;
const NM = path.join(dir, 'vis', 'node_modules');
const problems = [];
const warn = (m) => problems.push(m);

// ---------- 1. Banque ----------
const enrich = JSON.parse(fs.readFileSync(path.join(dir, 'enrich.json'), 'utf8'));
const enrichKeys = Object.keys(enrich);
let rows = [];
for (const f of ['bank-1.json', 'bank-2.json', 'bank-3.json']) {
  for (const r of JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'))) {
    const hits = enrichKeys.filter((k) => r[1].startsWith(k));
    if (hits.length !== 1) { warn(`enrich : ${hits.length} correspondance(s) pour « ${r[1]} »`); continue; }
    rows.push([...r, enrich[hits[0]][0], enrich[hits[0]][1]]);
  }
}
const newDir = path.join(dir, 'new');
for (const f of fs.readdirSync(newDir).filter((x) => /^[a-z0-9]+-\d+\.json$/.test(x) && !x.startsWith('enrich')).sort()) {
  try { for (const r of JSON.parse(fs.readFileSync(path.join(newDir, f), 'utf8'))) rows.push(r); }
  catch (e) { warn(`${f} : JSON invalide (${e.message})`); }
}
// Format compact : new/<lettre>-NN.txt, une question par ligne : niveau | question | bonne | faux1 | faux2 | faux3 | explication | image
// image : e🐙 (emoji) · f CA (drapeau) · m lat lon CC[,CC…|-] [zN] [fXX] (carte). Lettre = catégorie.
const CODE = { h: 'Histoire', g: 'Géographie', s: 'Sciences', n: 'Nature', a: 'Arts & lettres', c: 'Cinéma & musique', p: 'Sport', l: 'Langue', m: 'Mythologie & religions', k: 'Gastronomie', t: 'Technologie', o: 'Société' };
for (const f of fs.readdirSync(newDir).filter((x) => /^[a-z]-\d+\.txt$/.test(x)).sort()) {
  const cat = CODE[f[0]];
  if (!cat) { warn(`${f} : lettre de catégorie inconnue`); continue; }
  fs.readFileSync(path.join(newDir, f), 'utf8').split('\n').forEach((line, n) => {
    line = line.trim();
    if (!line || line[0] === '#') return;
    const tag = `${f}:${n + 1}`;
    const p = line.split(' | ').map((s) => s.trim());
    if (p.length !== 8) return warn(`${tag} : 8 champs attendus, ${p.length} trouvés (« ${line.slice(0, 40)} »)`);
    const v = p[7]; let vis, m;
    if ((m = v.match(/^e\s*(\S+)$/u))) vis = { t: 'emoji', e: m[1] };
    else if ((m = v.match(/^f\s+([A-Za-z]{2})$/))) vis = { t: 'flag', cc: m[1] };
    else if (/^m\s/.test(v)) {
      const t = v.split(/\s+/);
      vis = { t: 'map', ll: [Number(t[1]), Number(t[2])], cc: !t[3] || t[3] === '-' ? [] : t[3].split(',') };
      t.slice(4).forEach((x) => { let k; if ((k = x.match(/^z(\d+)$/))) vis.z = Number(k[1]); else if ((k = x.match(/^f([A-Za-z]{2})$/))) vis.f = k[1]; else warn(`${tag} : jeton d’image « ${x} »`); });
    } else return warn(`${tag} : image illisible « ${v} »`);
    rows.push([cat, p[1], p[2], p[3], p[4], p[5], p[6], Number(p[0]), vis]);
  });
}

const CATS = ['Histoire', 'Géographie', 'Sciences', 'Nature', 'Arts & lettres', 'Cinéma & musique', 'Sport', 'Langue', 'Mythologie & religions', 'Gastronomie', 'Technologie', 'Société'];
const hash = (s) => { let h = 5381; for (let n = 0; n < s.length; n++) h = ((h << 5) + h + s.charCodeAt(n)) | 0; return (h >>> 0).toString(36); };

// ---------- 2. Cartes ----------
const topo = JSON.parse(fs.readFileSync(path.join(NM, 'world-atlas', 'countries-110m.json'), 'utf8'));
const { feature } = require(path.join(NM, 'topojson-client'));
const countries = require(path.join(NM, 'world-countries'));
const byN3 = {}; const byA2 = {};
countries.forEach((c) => { byN3[c.ccn3] = c; byA2[c.cca2] = c; });
const W = 1800, H = 900, S = 5;
const px = (lon) => Math.round((lon + 180) * S), py = (lat) => Math.round((90 - lat) * S);
const paths = {}; const geo = {};
feature(topo, topo.objects.countries).features.forEach((f) => {
  const c = byN3[String(f.id).padStart(3, '0')];
  if (!c) return;
  const polys = f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates;
  let d = '';
  polys.forEach((poly) => poly.forEach((ring) => {
    const pts = []; let last = '';
    ring.forEach(([lon, lat]) => { const k = px(lon) + ' ' + py(lat); if (k !== last) { pts.push(k); last = k; } });
    if (pts.length >= 3) d += 'M' + pts.join('L') + 'Z';
  }));
  if (d) { paths[c.cca2] = d; geo[c.cca2] = polys; }
});
const dist = (lat, lon, polys) => {
  let best = 1e9;
  for (const poly of polys) for (const ring of poly) for (const [x, y] of ring) {
    const dx = (x - lon) * Math.cos(lat * Math.PI / 180), dy = y - lat; best = Math.min(best, Math.hypot(dx, dy));
  }
  return best;
};
const inside = (lat, lon, polys) => polys.some((poly) => {
  let ins = false; const ring = poly[0];
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > lat) !== (yj > lat) && lon < (xj - xi) * (lat - yi) / (yj - yi) + xi) ins = !ins;
  }
  return ins;
});

// ---------- 3. Contrôles et ressources ----------
const emojiDir = path.join(NM, '@twemoji', 'svg');
const flagDir = path.join(NM, 'flag-icons', 'flags', '4x3');
const emojiUsed = {}; const flagsUsed = {};
const clean = (svg) => svg.replace(/<\?xml[^>]*\?>/g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/\sxmlns(:\w+)?="[^"]*"/g, '').replace(/>\s+</g, '><').replace(/\s+/g, ' ').trim();
const emojiKey = (e) => {
  const cps = [...e].map((c) => c.codePointAt(0));
  for (const k of [cps.filter((n) => n !== 0xfe0f).map((n) => n.toString(16)).join('-'), cps.map((n) => n.toString(16)).join('-')])
    if (fs.existsSync(path.join(emojiDir, k + '.svg'))) return k;
  return null;
};
const needFlag = (cc, tag) => {
  const k = String(cc).toLowerCase();
  if (!/^[a-z]{2}$/.test(k)) return warn(`${tag} : code drapeau « ${cc} »`);
  if (!fs.existsSync(path.join(flagDir, k + '.svg'))) return warn(`${tag} : drapeau absent « ${cc} »`);
  flagsUsed[k] = 1;
};

const seenQ = new Set(), seenId = new Set(); const stats = { cat: {}, lvl: {}, vis: {} };
const bank = [];
rows.forEach((r, n) => {
  const tag = `#${n + 1} ${String(r[1]).slice(0, 40)}`;
  if (!Array.isArray(r) || r.length !== 9) return warn(`${tag} : 9 champs attendus`);
  const [cat, q, ok, w1, w2, w3, why, lvl, vis0] = r;
  const vis = JSON.parse(JSON.stringify(vis0));
  r.slice(0, 7).forEach((c, k) => { if (typeof c !== 'string' || !c.trim() || c !== c.trim()) warn(`${tag} : champ ${k} vide ou espaces autour`); });
  if (!CATS.includes(cat)) warn(`${tag} : catégorie « ${cat} »`);
  if (![1, 2, 3].includes(lvl)) warn(`${tag} : niveau ${lvl}`);
  if (new Set([ok, w1, w2, w3].map((s) => s.toLowerCase())).size !== 4) warn(`${tag} : choix en double`);
  if (seenQ.has(q)) warn(`${tag} : question en double`); seenQ.add(q);
  const id = hash(q); if (seenId.has(id)) warn(`${tag} : identifiant en double`); seenId.add(id);
  if (q.length > 115) warn(`${tag} : question longue (${q.length})`);
  [ok, w1, w2, w3].forEach((o) => { if (o.length > 44) warn(`${tag} : choix long « ${o} »`); });
  if (why.length > 150) warn(`${tag} : explication longue (${why.length})`);
  if (vis.t === 'emoji') {
    const k = emojiKey(vis.e || '');
    if (!k) warn(`${tag} : emoji introuvable « ${vis.e} »`); else emojiUsed[k] = (emojiUsed[k] || 0) + 1;
    vis.e = k;
  } else if (vis.t === 'flag') { needFlag(vis.cc, tag); vis.cc = String(vis.cc).toUpperCase(); }
  else if (vis.t === 'map') {
    if (!Array.isArray(vis.ll) || vis.ll.length !== 2 || Math.abs(vis.ll[0]) > 90 || Math.abs(vis.ll[1]) > 180) warn(`${tag} : coordonnées invalides`);
    let cc = [];
    (vis.cc || []).forEach((c) => {
      if (c.startsWith('@')) countries.filter((x) => x.region === c.slice(1) && paths[x.cca2]).forEach((x) => cc.push(x.cca2));
      else cc.push(c.toUpperCase());
    });
    vis.cc = [...new Set(cc)].filter((c) => paths[c] || (warn(`${tag} : pays sans tracé « ${c} » (ignoré)`), false));
    const explicit = (r[8].cc || []).filter((c) => !c.startsWith('@') && paths[c]);
    if (explicit.length && vis.ll) {
      const near = explicit.some((c) => inside(vis.ll[0], vis.ll[1], geo[c]) || dist(vis.ll[0], vis.ll[1], geo[c]) <= 5);
      if (!near) warn(`${tag} : le point ${vis.ll} est loin de ${explicit.join(',')}`);
    }
    if (vis.z == null) {
      const a = vis.cc.length === 1 && byA2[vis.cc[0]] ? byA2[vis.cc[0]].area : 0;
      vis.z = a ? Math.min(160, Math.max(14, Math.sqrt(a) / 111 * 4)) : 60;
    }
    vis.z = Math.max(10, Math.min(360, Math.round(vis.z)));
    if (vis.f) { needFlag(vis.f, tag); vis.f = String(vis.f).toLowerCase(); }
  } else warn(`${tag} : type d’image « ${vis.t} »`);
  stats.cat[cat] = (stats.cat[cat] || 0) + 1; stats.lvl[lvl] = (stats.lvl[lvl] || 0) + 1; stats.vis[vis.t] = (stats.vis[vis.t] || 0) + 1;
  bank.push([cat, q, ok, w1, w2, w3, why, lvl, vis]);
});

// ---------- 4. Contrôles croisés ----------
const fold = (s) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const bare = (s) => fold(s).replace(/^(le|la|les|l|un|une|des|du|de|d) /, '');
const STOP = new Set(['quel', 'quelle', 'quels', 'quelles', 'est', 'sont', 'qui', 'que', 'quoi', 'dans', 'par', 'pour', 'les', 'des', 'une', 'aux', 'avec', 'sur', 'comment', 'combien', 'quand', 'ont', 'the']);
const wordSet = (s) => new Set(fold(s).split(' ').filter((w) => w.length > 2 && !STOP.has(w)));
const WS = bank.map((b) => wordSet(b[1]));
for (let i = 0; i < bank.length; i++) for (let j = i + 1; j < bank.length; j++) {
  let inter = 0; WS[i].forEach((w) => { if (WS[j].has(w)) inter++; });
  const sim = inter / ((WS[i].size + WS[j].size - inter) || 1);
  if (inter >= 4 && sim >= 0.8) warn(`questions proches (${sim.toFixed(2)}) : « ${bank[i][1]} » / « ${bank[j][1]} »`);
}
bank.forEach((b) => { const o = bare(b[2]); if (o.length >= 4 && ` ${fold(b[1])} `.includes(` ${o} `)) warn(`« ${b[1].slice(0, 50)} » : la réponse figure dans la question`); });
Object.entries(emojiUsed).filter(([, c]) => c > 3).forEach(([k, c]) => warn(`emoji ${k} utilisé ${c} fois`));
const okMap = {}; bank.forEach((b) => { const o = fold(b[2]); (okMap[o] = okMap[o] || []).push(b[1]); });
const repeated = Object.entries(okMap).filter(([, v]) => v.length > 1).map(([o, v]) => `${o} ×${v.length}`);
const longest = bank.filter((b) => b[2].length > Math.max(b[3].length, b[4].length, b[5].length)).length;
console.log('Réponses répétées :', repeated.join(' ; ') || 'aucune');
console.log('Bonne réponse la plus longue des quatre :', Math.round(100 * longest / bank.length) + ' % (idéal : 25 %)');

// Emojis de l'interface (thèmes, modes de jeu, rubriques) : ajoutés aux illustrations des questions, mêmes fichiers Twemoji.
// Histoire, Géographie, Sciences, Nature, Arts & lettres, Cinéma & musique, Sport, Langue, Mythologie & religions, Gastronomie, Technologie, Société ;
// Inédites, Aléatoire, Révision, Favoris, Toutes les questions, Historique, Banque de questions, En savoir plus, Hors ligne et sauvegarde.
['1f3db', '1f30d', '1f52c', '1f33f', '1f3a8', '1f3ac', '26bd', '1f5e3', '1f531', '1f950', '1f4bb', '1f465',
  '2728', '1f3b2', '1f9e0', '2b50', '1f4cb', '1f4c8', '1f4da', '1f4d6', '1f4be'].forEach((k) => {
  if (!fs.existsSync(path.join(emojiDir, k + '.svg'))) warn(`emoji d'interface absent « ${k} »`); else if (!(k in emojiUsed)) emojiUsed[k] = 0;
});
const EMOJI = {}; Object.keys(emojiUsed).forEach((k) => { EMOJI[k] = clean(fs.readFileSync(path.join(emojiDir, k + '.svg'), 'utf8')); });
const FLAGS = {}; Object.keys(flagsUsed).forEach((k) => { FLAGS[k] = clean(fs.readFileSync(path.join(flagDir, k + '.svg'), 'utf8')); });
bank.forEach((b) => { if (b[8].t === 'flag') b[8].cc = b[8].cc.toLowerCase(); });

// ---------- Fiches « En savoir plus » (learn.json) : une par thème, rédigées et vérifiées à part ----------
let learn = {};
try { learn = JSON.parse(fs.readFileSync(path.join(dir, 'learn.json'), 'utf8')); } catch (e) { warn(`learn.json : ${e.message}`); }
const isStr = (s, a, b) => typeof s === 'string' && s === s.trim() && s.length >= a && s.length <= b;
const learnUrls = new Set();
CATS.forEach((c) => {
  const L = learn[c], t = `fiche ${c}`;
  if (!L) return warn(`${t} : absente`);
  if (!isStr(L.intro, 200, 900)) warn(`${t} : introduction (${(L.intro || '').length} caractères)`);
  if (!Array.isArray(L.dates) || L.dates.length < 5 || L.dates.length > 8) warn(`${t} : 5 à 8 repères attendus`);
  else L.dates.forEach((d, i) => { if (!Array.isArray(d) || d.length !== 2 || !isStr(d[0], 2, 40) || !isStr(d[1], 25, 230)) warn(`${t} : repère ${i + 1} invalide`); });
  if (!Array.isArray(L.terms) || L.terms.length < 3 || L.terms.length > 5) warn(`${t} : 3 à 5 notions attendues`);
  else L.terms.forEach((d, i) => { if (!Array.isArray(d) || d.length !== 2 || !isStr(d[0], 2, 40) || !isStr(d[1], 40, 280)) warn(`${t} : notion ${i + 1} invalide`); });
  if (!Array.isArray(L.sources) || L.sources.length < 3 || L.sources.length > 7) warn(`${t} : 3 à 7 sources attendues`);
  else L.sources.forEach((s, i) => {
    if (!Array.isArray(s) || s.length !== 3 || !isStr(s[0], 2, 60) || !isStr(s[1], 5, 120) || !/^https:\/\/[a-z0-9.-]+\.[a-z]{2,}\//i.test(s[2])) warn(`${t} : source ${i + 1} invalide`);
    else { if (learnUrls.has(s[2])) warn(`${t} : adresse déjà utilisée ${s[2]}`); learnUrls.add(s[2]); }
  });
  if (!isStr(L.checked, 5, 30)) warn(`${t} : date de vérification`);
  if (/TODO|xxxx/i.test(JSON.stringify(L))) warn(`${t} : contenu provisoire`);
});
Object.keys(learn).filter((k) => !CATS.includes(k)).forEach((k) => warn(`fiche « ${k} » : thème inconnu`));
console.log('Fiches :', Object.keys(learn).length, '| sources :', learnUrls.size);

console.log(bank.length, 'questions', JSON.stringify(stats));
console.log('Tailles : carte', JSON.stringify(paths).length, '| drapeaux', JSON.stringify(FLAGS).length, `(${Object.keys(FLAGS).length})`, '| emoji', JSON.stringify(EMOJI).length, `(${Object.keys(EMOJI).length})`);


fs.writeFileSync(path.join(dir, 'bank.json'), JSON.stringify(bank));
const tplFile = path.join(dir, 'template2.html');
if (!fs.existsSync(tplFile)) { console.log('template2.html absent : pas d’assemblage.'); process.exit(0); }
{   // une fonction déclarée deux fois dans le script : la seconde écrase silencieusement la première
  const js = (fs.readFileSync(tplFile, 'utf8').match(/<script>([\s\S]*)<\/script>/) || ['', ''])[1];
  const seen = {};
  js.split('\n').forEach((l, i) => { const m = /^  function ([A-Za-z0-9_$]+)\s*\(/.exec(l); if (m) (seen[m[1]] = seen[m[1]] || []).push(i + 1); });
  Object.keys(seen).filter((k) => seen[k].length > 1).forEach((k) => warn('fonction « ' + k + ' » déclarée deux fois (lignes ' + seen[k].join(' et ') + ' du script)'));
}
const BUILD = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Paris' });   // date de fabrication, affichée dans « Hors ligne et sauvegarde »
const ONLINE_URL = process.env.CULTURE_G_ONLINE_URL || 'https://example.org/culture-g-en-ligne';   // la page en ligne, proposée seulement dans le fichier hors ligne
const statsJs = fs.readFileSync(path.join(dir, 'stats.js'), 'utf8').trim();
const assemble = (offline, pwa) => {
  let out = fs.readFileSync(tplFile, 'utf8');
  const put = (k, v) => { if (out.split(k).length !== 2) throw new Error('marqueur ' + k + ' : ' + (out.split(k).length - 1) + ' occurrence(s)'); out = out.replace(k, () => JSON.stringify(v)); };
  put('__BANK__', bank); put('__WORLD__', paths); put('__FLAGS__', FLAGS); put('__EMOJI__', EMOJI); put('__LEARN__', learn);
  put('__OFFLINE__', offline); put('__PWA__', !!pwa); put('__BUILD__', BUILD); put('__ONLINE_URL__', offline && !pwa ? ONLINE_URL : '');
  out = out.replace('__STATS__', () => statsJs);
  return out;
};
fs.writeFileSync(path.join(dir, 'culture-g2.html'), assemble(false));
console.log('écrit culture-g2.html (en ligne)', fs.statSync(path.join(dir, 'culture-g2.html')).size, 'octets');

// Fichier autonome : un document complet (rien n'est ajouté par un hébergeur), sans aucune ressource externe, avec l'icône en data: URI.
let off = assemble(true)
  .replace(/<title>[^<]*<\/title>\s*/, '')
  .replace(/<meta name="claude:viewport-fit-sides"[^>]*>\s*/, '')
  .replace(/<link [^>]*fonts\.(?:googleapis|gstatic)\.com[^>]*>\s*/g, '');
let fontCss = '';
try { fontCss = fs.readFileSync(path.join(dir, 'off', 'fonts.css'), 'utf8').trim(); } catch (e) { /* pas de police intégrée : la pile système prend le relais */ }
const icon = "data:image/svg+xml," + encodeURIComponent("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 64 64'><rect width='64' height='64' rx='14' fill='#101216'/><text x='32' y='46' font-family='system-ui,sans-serif' font-size='40' font-weight='700' text-anchor='middle' fill='#F6F7F9'>G</text></svg>");
const head = '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
  '<title>Culture G (hors ligne)</title><link rel="icon" href="' + icon + '">' +
  '<style>:root{color-scheme:light;padding-block:env(safe-area-inset-top,0px) env(safe-area-inset-bottom,0px)}body{margin:0;font:14px system-ui}img{max-width:100%}[hidden]{display:none!important}</style>' +
  (fontCss ? '<style>' + fontCss + '</style>' : '') + '</head><body>';
off = head + off + '</body></html>';
if (/<link[^>]+(?:googleapis|gstatic)|@import|src="http/i.test(off)) warn('fichier hors ligne : ressource externe détectée');
fs.writeFileSync(path.join(dir, 'hors-ligne.html'), off);
console.log('écrit hors-ligne.html (autonome)', Buffer.byteLength(off), 'octets');
// ---------- Application installable (PWA) : le dossier pwa/ se publie tel quel (GitHub Pages) ----------
{
  const crypto = require('crypto');
  const out = path.join(dir, 'pwa');
  fs.mkdirSync(out, { recursive: true });
  const BG = '#F6F7F9';
  const ICONS = ['icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'];
  const iconBytes = {};
  ICONS.forEach((f) => { try { iconBytes[f] = fs.readFileSync(path.join(dir, 'icons', f)); } catch (e) { warn('icône absente : icons/' + f + ' (lancer node icons.js)'); } });

  let app = assemble(true, true)
    .replace(/<title>[^<]*<\/title>\s*/, '')
    .replace(/<meta name="claude:viewport-fit-sides"[^>]*>\s*/, '')
    .replace(/<link [^>]*fonts\.(?:googleapis|gstatic)\.com[^>]*>\s*/g, '');
  const pwaHead = '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
    '<title>Culture G</title>' +
    '<link rel="manifest" href="manifest.json"><link rel="icon" type="image/png" sizes="192x192" href="icon-192.png"><link rel="apple-touch-icon" href="icon-180.png">' +
    '<meta name="apple-mobile-web-app-capable" content="yes"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Culture G">' +
    '<meta name="apple-mobile-web-app-status-bar-style" content="default"><meta name="format-detection" content="telephone=no">' +
    '<meta name="theme-color" content="' + BG + '" media="(prefers-color-scheme: light)"><meta name="theme-color" content="#0D0F13" media="(prefers-color-scheme: dark)">' +
    '<style>:root{color-scheme:light;padding-block:env(safe-area-inset-top,0px) env(safe-area-inset-bottom,0px)}body{margin:0;font:14px system-ui}img{max-width:100%}[hidden]{display:none!important}</style>' +
    (fontCss ? '<style>' + fontCss + '</style>' : '') + '</head><body>';
  app = pwaHead + app + '</body></html>';
  if (/<link[^>]+(?:googleapis|gstatic)|@import|src="http/i.test(app)) warn('application : ressource externe détectée');
  if (/claude\.ai|claudeusercontent/i.test(app)) warn('application : une adresse claude.ai figure dans la page publique');
  if (/__[A-Z][A-Z_]{2,}__/.test(app)) warn('application : marqueur non remplacé');

  const manifest = {
    id: './', name: 'Culture G', short_name: 'Culture G', description: 'Quiz de culture générale, jouable sans connexion.', lang: 'fr',
    start_url: './', scope: './', display: 'standalone', background_color: BG, theme_color: BG,
    icons: [
      { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
      { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
      { src: 'icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
    ]
  };
  const manifestJson = JSON.stringify(manifest, null, 2) + '\n';

  const swTpl = fs.readFileSync(path.join(dir, 'sw.tpl.js'), 'utf8');
  const h = crypto.createHash('sha256').update(app).update(manifestJson).update(swTpl);
  Object.keys(iconBytes).sort().forEach((k) => h.update(iconBytes[k]));
  const VERSION = BUILD + '.' + h.digest('hex').slice(0, 10);
  if (swTpl.split('__VERSION__').length !== 2) warn('sw.tpl.js : marqueur __VERSION__ attendu une fois');
  const sw = swTpl.split('__VERSION__').join(VERSION);

  fs.writeFileSync(path.join(out, 'index.html'), app);
  fs.writeFileSync(path.join(out, 'manifest.json'), manifestJson);
  fs.writeFileSync(path.join(out, 'sw.js'), sw);
  fs.writeFileSync(path.join(out, '.nojekyll'), '');
  Object.keys(iconBytes).forEach((k) => fs.writeFileSync(path.join(out, k), iconBytes[k]));
  try { fs.copyFileSync(path.join(dir, 'pwa-readme.md'), path.join(out, 'README.md')); } catch (e) { warn('pwa-readme.md absent'); }
  console.log('écrit pwa/ (application installable) version ' + VERSION + ' : index.html', Buffer.byteLength(app), 'octets');
}
console.log(problems.length ? `PROBLÈMES (${problems.length}) :\n` + problems.join('\n') : 'Aucun problème.');
if (problems.length) process.exitCode = 1;
