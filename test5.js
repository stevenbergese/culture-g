/* Régression linéaire et R² : calculs (contre une résolution indépendante) puis affichage dans la page. */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const dir = __dirname;
const ST = require(path.join(dir, 'stats.js'));

let failed = 0, total = 0;
const check = (c, m) => { total++; console.log(c ? 'ok   :' : 'ÉCHEC :', m); if (!c) failed++; };
const near = (a, b, tol) => Math.abs(a - b) <= tol;

/* ---------- 1. Calculs ---------- */
function ref(ys) {   // équations normales + corrélation de Pearson : méthode différente de stats.js
  const n = ys.length; let sx = 0, sy = 0, sxy = 0, sxx = 0, syy = 0;
  ys.forEach((y, i) => { const x = i + 1; sx += x; sy += y; sxy += x * y; sxx += x * x; syy += y * y; });
  const b = (n * sxy - sx * sy) / (n * sxx - sx * sx), a = (sy - b * sx) / n;
  const r = (n * sxy - sx * sy) / Math.sqrt((n * sxx - sx * sx) * (n * syy - sy * sy));
  let ssr = 0, sst = 0; ys.forEach((y, i) => { ssr += (y - (a + b * (i + 1))) ** 2; sst += (y - sy / n) ** 2; });
  return { slope: b, intercept: a, r2: r * r, r2b: 1 - ssr / sst };
}
{
  const g = ST.regress([2, 4, 5, 4, 5]);
  check(near(g.slope, 0.6, 1e-12) && near(g.intercept, 2.2, 1e-12) && near(g.r2, 0.6, 1e-12), 'exemple de manuel [2,4,5,4,5] : pente 0,6, ordonnée 2,2, R² 0,6');
  check(near(g.at(3), 4, 1e-12) && near(g.at(0), 2.2, 1e-12), 'at(x) : la droite passe par (3 ; 4) et (0 ; 2,2)');
  const p = ST.regress([13, 16, 19, 22]);
  check(near(p.slope, 3, 1e-12) && near(p.intercept, 10, 1e-12) && near(p.r2, 1, 1e-12), 'droite parfaite : pente 3, ordonnée 10, R² = 1');
  const c = ST.regress([100, 100, 100, 100]);
  check(c.slope === 0 && c.r2 === null && c.mean === 100, 'valeurs égales : pente 0 et R² non défini (null)');
  check(ST.regress([]) === null && ST.regress([5]) === null, 'moins de 2 valeurs : null');
  const two = ST.regress([40, 100]);
  check(near(two.slope, 60, 1e-12) && near(two.r2, 1, 1e-12), 'deux valeurs : R² = 1');
  const dn = ST.regress([22, 19, 16, 13]), up = ST.regress([13, 16, 19, 22]);
  check(dn.slope === -up.slope && near(dn.r2, up.r2, 1e-12), 'inverser la série change le signe de la pente, pas le R²');
  let seed = 11; const rnd = () => { seed = (seed * 1664525 + 1013904223) % 4294967296; return seed / 4294967296; };
  let worst = 0, bad = 0;
  for (let k = 0; k < 400; k++) {
    const n = 3 + Math.floor(rnd() * 60), tr = (rnd() - 0.5) * 12, noise = rnd() * 150;
    const ys = Array.from({ length: n }, (_, i) => Math.max(0, Math.round(120 + tr * i + (rnd() - 0.5) * noise)));
    const a = ST.regress(ys), b = ref(ys);
    if (a.r2 === null) { if (Math.abs(b.r2b) < 1) { /* série constante : cas traité à part */ } continue; }
    const e = Math.max(Math.abs(a.slope - b.slope), Math.abs(a.intercept - b.intercept), Math.abs(a.r2 - b.r2), Math.abs(a.r2 - b.r2b));
    worst = Math.max(worst, e); if (e > 1e-8 || a.r2 < 0 || a.r2 > 1) bad++;
  }
  check(bad === 0, '400 séries aléatoires : pente, ordonnée et R² identiques à la résolution indépendante (écart max ' + worst.toExponential(1) + ')');
}

/* ---------- 2. Page ---------- */
const content = fs.readFileSync(path.join(dir, 'culture-g2.html'), 'utf8');
fs.writeFileSync(path.join(dir, 'page2.html'), '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
  '<style>:root{color-scheme:light;padding-block:env(safe-area-inset-top,0px) env(safe-area-inset-bottom,0px)}body{margin:0;font:14px system-ui}img{max-width:100%}[hidden]{display:none!important}</style></head><body>' + content + '</body></html>');

const fake = () => `
  window.__doc = null; window.__ls = [];
  window.claude = { use: async (n) => {
    if (n === 'user') return { id: async () => 'u_test' };
    if (n === 'db') return { doc: (p) => ({ path: p,
      set: async (d) => { window.__doc = JSON.parse(JSON.stringify(d)); window.__ls.forEach((f) => f()); },
      onSnapshot: (next) => { const f = () => next({ exists: !!window.__doc, data: () => window.__doc, metadata: { fromCache: false, hasPendingWrites: false } }); window.__ls.push(f); setTimeout(f, 0); return () => {}; } }) };
    return null; } };`;
const fr1 = (x) => (Math.round(x * 10) / 10).toFixed(1).replace('.', ',');
const fr2 = (x) => (Math.round(x * 100) / 100).toFixed(2).replace('.', ',');
const sgn1 = (x) => { const r = Math.round(x * 10) / 10; return r === 0 ? '0' : (r > 0 ? '+' : '−') + fr1(Math.abs(r)); };
const flat = (s) => String(s).replace(/[  ]/g, ' ');
const fromP = (ps) => ps.map((p, n) => ({ i: 's' + n, t: Date.UTC(2026, 10, 1, 17, 30) + n * 31 * 3600000, m: 'new', c: '', n: 10, r: Math.max(0, Math.min(10, Math.round(p / 24))), p, a: 130, e: 6.8, q: 60 }));
let sd = 7; const rn = () => { sd = (sd * 1664525 + 1013904223) % 4294967296; return sd / 4294967296; };
const S24 = (() => {   // mêmes séries que les captures : tendance à la hausse avec du bruit
  const out = []; const t0 = Date.UTC(2026, 10, 1, 17, 30);
  for (let n = 0; n < 24; n++) {
    const r = Math.max(3, Math.min(9, Math.round(5 + n * 0.12 + (rn() - 0.5) * 4))), p = Math.round(r * 24 + (rn() * 20 - 10) * 3);
    out.push({ i: 's' + n, t: t0 + n * 31 * 3600000 + Math.round(rn() * 5e6), m: n % 5 === 4 ? 'rand' : 'new', c: '', n: 10, r, p, a: 125 + Math.round(rn() * 14), e: 6.6 + Math.round(rn() * 6) / 10, q: 55 + Math.round(n * 0.7) });
  }
  return out;
})();

(async () => {
  const browser = await chromium.launch();
  const open = async (sessions, opts = {}) => {
    const ctx = await browser.newContext({ viewport: { width: opts.w || 390, height: 844 }, colorScheme: opts.dark ? 'dark' : 'light' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !/ERR_FAILED|Failed to load resource/.test(m.text())) errors.push(m.text()); });
    await page.route('**/*', (r) => (r.request().url().startsWith('file:') ? r.continue() : r.abort()));
    await page.addInitScript(`localStorage.setItem('cultureg.v2', JSON.stringify(${JSON.stringify({ seen: {}, sessions })}));`);
    await page.addInitScript(fake());
    await page.clock.install();
    await page.goto('file://' + path.join(dir, 'page2.html'));
    await page.clock.runFor(300);
    return { page, ctx, errors };
  };
  const toChart = async (p) => { await p.click('#hist-open'); await p.click('#tab-chart'); await p.clock.runFor(100); };
  const txt = async (p, sel) => flat((await p.textContent(sel)).trim());
  const vis = (p, sel) => p.isVisible(sel);
  const geom = (p) => p.evaluate(() => {
    const svg = document.querySelector('#chart svg'), W = Number(svg.getAttribute('width'));
    const gl = [...svg.querySelectorAll('line.gl')].map((l) => Number(l.getAttribute('y1')));
    const labels = [...svg.querySelectorAll('text.al')].map((t) => ({ y: Number(t.getAttribute('y')), x: Number(t.getAttribute('x')), s: t.textContent }));
    const ticks = gl.map((y) => { const t = labels.find((l) => Math.abs(l.y - (y + 4)) < 0.6 && l.x < 40); return { y, v: t ? Number(t.s.replace(/\D/g, '')) : null }; });
    const reg = svg.querySelector('path.ln.reg'), me = svg.querySelector('path.ln.me'), vl = svg.querySelector('text.vl');
    const g0 = svg.querySelector('line.gl'), bb = vl.getBBox();
    return { W, gx1: Number(g0.getAttribute('x1')), gx2: Number(g0.getAttribute('x2')), ticks, reg: reg ? reg.getAttribute('d') : null, me: me.getAttribute('d'), vlX: Number(vl.getAttribute('x')), vlY: Number(vl.getAttribute('y')), vlAnchor: vl.getAttribute('text-anchor'), vlBox: { x: bb.x, y: bb.y, w: bb.width, h: bb.height }, vlText: vl.textContent, regStroke: reg ? getComputedStyle(reg).stroke : null, meStroke: getComputedStyle(me).stroke };
  });
  const nums = (d) => (d.match(/-?\d+(\.\d+)?/g) || []).map(Number);
  const yOf = (g) => { const t = g.ticks.filter((k) => k.v !== null), y0 = t.reduce((a, k) => (k.y > a.y ? k : a)), y1 = t.reduce((a, k) => (k.y < a.y ? k : a)); return { y0: y0.y, top: y1.v, y1: y1.y, f: (v) => y0.y - v * (y0.y - y1.y) / y1.v }; };
  const allErrors = [];

  /* --- 24 séries : cas général --- */
  {
    const ps = S24.map((s) => s.p), g = ST.regress(ps), rf = ref(ps), N = ps.length;
    check(near(g.slope, rf.slope, 1e-9) && near(g.r2, rf.r2, 1e-9), `séries de test : pente ${rf.slope.toFixed(3)}, R² ${rf.r2.toFixed(3)} (stats.js = résolution indépendante)`);
    const A = await open(S24); const p = A.page; allErrors.push(...A.errors);
    // accueil
    const avt = await txt(p, '#avt');
    check(await vis(p, '#avt') && avt === `Tendance : ▲ ${sgn1(g.slope)} points par série (R² = ${fr2(g.r2)})`, 'accueil : « ' + avt + ' »');
    const raw = (await p.textContent('#avt'));
    check(/Tendance : ▲ \+[\d,]+ points par série \(R² = \d,\d\d\)/.test(raw), 'accueil : espaces insécables avant « : », entre le nombre et « points », dans « par série » et autour de « = »');
    // graphique
    await toChart(p);
    check(await vis(p, '#trend') && !(await vis(p, '#tr-none')) && await vis(p, '#leg-reg'), 'graphique : carte de tendance et légende affichées, pas de message « à partir de 3 séries »');
    check(await txt(p, '#tr-s') === sgn1(g.slope), 'pente affichée : ' + await txt(p, '#tr-s') + ' (attendu ' + sgn1(g.slope) + ')');
    check(await txt(p, '#tr-r2') === fr2(g.r2) && await vis(p, '#tr-r2w'), 'R² affiché : ' + await txt(p, '#tr-r2') + ' (attendu ' + fr2(g.r2) + ')');
    check(await txt(p, '#tr-u') === 'points par série', 'unité : « ' + await txt(p, '#tr-u') + ' »');
    const d = await txt(p, '#tr-d');
    check(d.includes(`Selon la droite, tu passes de ${Math.round(g.at(1))} points (série 1) à ${Math.round(g.at(N))} (série ${N}).`), 'texte : points de départ et d’arrivée de la droite (' + Math.round(g.at(1)) + ' → ' + Math.round(g.at(N)) + ')');
    check(!d.includes('Encore peu de séries'), 'texte : pas d’avertissement « peu de séries » à 24 séries');
    check(/Tes points augmentent, avec des écarts/.test(d) === (rf.r2 >= 0.3 && rf.r2 < 0.6), 'texte de lecture cohérent avec R² = ' + rf.r2.toFixed(2) + ' : « ' + d.split('.')[0] + ' »');
    // géométrie de la droite
    const ge = await p.evaluate(() => 0).then(() => geom(p)), sc = yOf(ge), pt = nums(ge.reg);
    check(pt.length === 4, 'une droite de 2 points (« M x y L x y »)');
    check(near(pt[0], ge.gx1, 0.2) && near(pt[2], ge.gx2, 0.2), `la droite va du bord gauche (${pt[0]} ; attendu ${ge.gx1}) au bord droit (${pt[2]} ; attendu ${ge.gx2}) du tracé`);
    check(near(pt[1], sc.f(g.at(1)), 0.2) && near(pt[3], sc.f(g.at(N)), 0.2), `hauteurs : départ ${pt[1]} (attendu ${sc.f(g.at(1)).toFixed(1)}), arrivée ${pt[3]} (attendu ${sc.f(g.at(N)).toFixed(1)}) d’après les graduations`);
    check(sc.top >= Math.max(g.at(1), g.at(N), ...ps), `l’axe (jusqu’à ${sc.top}) contient la droite et les séries`);
    check(ge.regStroke === ge.meStroke, 'la droite et la courbe des points ont la même couleur d’encre (' + ge.regStroke + ')');
    // étiquette de la dernière valeur : à droite du dernier point, hors de tous les traits, entièrement dans le graphique
    const me = nums(ge.me), lastX = me[me.length - 2], lastY = me[me.length - 1];
    check(ge.vlAnchor === 'start' && near(ge.vlX, lastX + 8, 0.2) && near(ge.vlY, lastY + 4, 0.2), `étiquette « ${ge.vlText} » à droite du dernier point, à sa hauteur (x ${ge.vlX} / point ${lastX}, y ${ge.vlY} / point ${lastY})`);
    check(ge.vlBox.x > ge.gx2 && ge.vlBox.x + ge.vlBox.w <= ge.W, `étiquette hors du tracé (à droite de ${ge.gx2}) et dans l’image (${ge.vlBox.x.toFixed(1)} → ${(ge.vlBox.x + ge.vlBox.w).toFixed(1)} sur ${ge.W})`);
    // survol
    const box = await p.evaluate(() => { const b = document.querySelector('#chart svg').getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; });
    await p.mouse.move(box.x + box.width * 0.62, box.y + 110); await p.clock.runFor(50);
    // une ligne par <div> ; le chiffre est dans un <b> suivi d’un <span> (l’espace entre les deux est une marge CSS)
    const rows = (await p.evaluate(() => [...document.querySelectorAll('#tip > div')].map((d) => d.textContent))).map(flat);
    const mi = (rows[0] || '').match(/Série (\d+)/), i = mi ? Number(mi[1]) : 0;
    check(rows.length === 4 && i > 0 && rows[2] === `${Math.round(g.at(i))}points · tendance`, `infobulle de la série ${i} : 4 lignes, la 3e donne la droite (${Math.round(g.at(i))}) : « ${rows[2]} »`);
    check(rows[1] === `${ps[i - 1]}points · ${S24[i - 1].r} / 10` && rows[3] === `${S24[i - 1].a}points · moyenne estimée`, 'infobulle : les lignes « points » et « moyenne estimée » sont inchangées');
    await p.mouse.move(5, 5); await p.clock.runFor(50);
    // clavier : annonce vocale
    await p.focus('#chart'); await p.keyboard.press('ArrowLeft'); await p.clock.runFor(50);
    const live = flat(await p.textContent('#live'));
    check(live.includes(`Série ${N} : ${ps[N - 1]} points`) && live.includes(`Tendance : ${Math.round(g.at(N))} points.`) && live.includes('Moyenne estimée'), 'annonce vocale : « ' + live + ' »');
    // liste
    await p.click('#tab-list'); await p.clock.runFor(50);
    check(!(await vis(p, '#trend')) && await p.locator('#hlist .hrow').count() === 24, 'onglet Liste : carte de tendance masquée, 24 lignes');
    check(A.errors.length === 0, 'aucune erreur de page'); await A.ctx.close();
  }

  /* --- moins de 3 séries --- */
  for (const n of [1, 2]) {
    const A = await open(fromP([140, 90].slice(0, n))); const p = A.page; allErrors.push(...A.errors);
    check(!(await vis(p, '#avt')), `${n} série(s) : pas de ligne de tendance sur l’accueil`);
    await toChart(p);
    check(!(await vis(p, '#trend')) && !(await vis(p, '#leg-reg')) && await vis(p, '#tr-none') && (await txt(p, '#tr-none')).includes('3 séries'), `${n} série(s) : pas de droite, message « à partir de 3 séries »`);
    check(await p.locator('#chart svg path.ln.reg').count() === 0, `${n} série(s) : aucun tracé de tendance`);
    await A.ctx.close();
  }
  { // aucune série
    const A = await open([]); const p = A.page; allErrors.push(...A.errors);
    check(!(await vis(p, '#avt')) && (await txt(p, '#avn')).includes('Termine une série'), '0 série : accueil inchangé, pas de tendance');
    await p.click('#hist-open'); await p.clock.runFor(50);
    check(!(await vis(p, '#hseg')), '0 série : pas d’onglets dans l’historique'); await A.ctx.close();
  }
  { // exactement 3 séries : tendance affichée, mais « à confirmer »
    const A = await open(fromP([100, 130, 160])); const p = A.page; allErrors.push(...A.errors);
    await toChart(p);
    const d = await txt(p, '#tr-d');
    check(await vis(p, '#trend') && await txt(p, '#tr-s') === '+30,0' && await txt(p, '#tr-r2') === '1,00', '3 séries alignées : +30,0 points par série, R² = 1,00');
    check(d.includes('Tes points augmentent de façon régulière.') && d.includes('Encore peu de séries : la tendance est à confirmer.'), '3 séries : « régulière » + « peu de séries »');
    check(/série 3\)\./.test(d) && d.includes('de 100 points (série 1) à 160 (série 3)'), '3 séries : de 100 à 160');
    await A.ctx.close();
  }
  { // toutes égales
    const A = await open(fromP(Array(12).fill(120))); const p = A.page; allErrors.push(...A.errors);
    check(await txt(p, '#avt') === 'Tendance : = stable', 'séries égales (accueil) : « ' + await txt(p, '#avt') + ' »');
    await toChart(p);
    const ge = await geom(p), pt = nums(ge.reg);
    check(!(await vis(p, '#tr-r2w')) && (await txt(p, '#tr-d')).includes('la tendance est plate') && await txt(p, '#tr-s') === '0', 'séries égales : pas de R², « la tendance est plate », pente 0');
    check(near(pt[1], pt[3], 0.05), 'séries égales : droite horizontale');
    await A.ctx.close();
  }
  { // baisse nette
    const ps = Array.from({ length: 15 }, (_, k) => 240 - 6 * k + (k % 3) * 2), g = ST.regress(ps);
    const A = await open(fromP(ps)); const p = A.page; allErrors.push(...A.errors);
    const avt = await txt(p, '#avt');
    check(avt === `Tendance : ▼ ${sgn1(g.slope)} points par série (R² = ${fr2(g.r2)})` && sgn1(g.slope).startsWith('−'), 'baisse (accueil) : « ' + avt + ' » (vrai signe moins)');
    await toChart(p);
    const d = await txt(p, '#tr-d');
    check(d.includes('Tes points diminuent de façon régulière.') && d.includes(`de ${Math.round(g.at(1))} points (série 1) à ${Math.round(g.at(15))} (série 15)`), 'baisse : « diminuent de façon régulière », de ' + Math.round(g.at(1)) + ' à ' + Math.round(g.at(15)));
    const ge = await geom(p), sc = yOf(ge), pt = nums(ge.reg);
    check(pt[1] < pt[3] && near(pt[1], sc.f(g.at(1)), 0.2) && near(pt[3], sc.f(g.at(15)), 0.2), 'baisse : la droite descend (y croissant) et colle aux valeurs');
    await A.ctx.close();
  }
  { // départ très bas : la droite passerait sous 0, elle est coupée sur l’axe
    const ps = [0, 0, 0, 0, 10, 50, 100, 200], g = ST.regress(ps);
    const A = await open(fromP(ps)); const p = A.page; allErrors.push(...A.errors);
    await toChart(p);
    const ge = await geom(p), sc = yOf(ge), pt = nums(ge.reg);
    check(g.at(1) < 0, 'cas de test : la droite vaut ' + g.at(1).toFixed(1) + ' à la série 1 (sous 0)');
    check(near(pt[1], sc.y0, 0.2) && pt[0] > ge.gx1 + 1 && near(pt[2], ge.gx2, 0.2) && near(pt[3], sc.f(g.at(8)), 0.2), `droite coupée sur l’axe des 0 point (départ x ${pt[0]}, y ${pt[1]} = axe ${sc.y0}) puis jusqu’à la série 8`);
    check(Math.min(pt[1], pt[3]) >= sc.y1 - 0.2 && Math.max(pt[1], pt[3]) <= sc.y0 + 0.2, 'toute la droite reste dans la zone du graphique');
    await A.ctx.close();
  }
  { // arrivée très haute : l’axe monte pour contenir la droite
    const ps = [100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 100, 130], g = ST.regress(ps);
    const A = await open(fromP(ps)); const p = A.page; allErrors.push(...A.errors);
    await toChart(p);
    const ge = await geom(p), sc = yOf(ge);
    check(sc.top >= Math.max(g.at(1), g.at(24), 130), 'axe assez haut pour la droite et les séries (' + sc.top + ')');
    await A.ctx.close();
  }
  { // dernière valeur à 4 chiffres : la marge de droite s’agrandit, l’étiquette reste entière
    const ps = [900, 950, 1000, 1234], g = ST.regress(ps);
    const A = await open(fromP(ps)); const p = A.page; allErrors.push(...A.errors);
    await toChart(p);
    const ge = await geom(p), sc = yOf(ge), pt = nums(ge.reg);
    check(flat(ge.vlText) === '1 234' && ge.vlBox.x > ge.gx2 && ge.vlBox.x + ge.vlBox.w <= ge.W, `4 chiffres : « ${flat(ge.vlText)} » à droite du tracé et entière (${ge.vlBox.x.toFixed(1)} → ${(ge.vlBox.x + ge.vlBox.w).toFixed(1)} sur ${ge.W})`);
    check(sc.top >= 1234 && near(pt[3], sc.f(g.at(4)), 0.2), 'axe et droite corrects avec des valeurs au-delà de 1 000 (axe jusqu’à ' + sc.top + ')');
    await A.ctx.close();
  }
  { // une seule série : l’étiquette reste centrée au-dessus du point
    const A = await open(fromP([150])); const p = A.page; allErrors.push(...A.errors);
    await p.click('#hist-open'); await p.click('#tab-chart'); await p.clock.runFor(100);
    const ge = await geom(p);
    check(ge.vlAnchor === 'middle' && ge.vlBox.x >= 0 && ge.vlBox.x + ge.vlBox.w <= ge.W, '1 série : étiquette centrée dans le graphique');
    await A.ctx.close();
  }
  { // R² = 1 exact
    const ps = Array.from({ length: 10 }, (_, k) => 100 + 10 * k);
    const A = await open(fromP(ps)); const p = A.page; allErrors.push(...A.errors);
    check(await txt(p, '#avt') === 'Tendance : ▲ +10,0 points par série (R² = 1,00)', 'droite parfaite (accueil) : « ' + await txt(p, '#avt') + ' »');
    await toChart(p);
    check(!(await txt(p, '#tr-d')).includes('Encore peu de séries'), '10 séries : plus d’avertissement « peu de séries »');
    await A.ctx.close();
  }

  /* --- les phrases de lecture suivent bien les seuils du R² --- */
  {
    const want = [
      ['plate', null], ['aucune', 'Pas de tendance claire'], ['stable', 'Tes points restent stables'],
      ['reg+', 'Tes points augmentent de façon régulière'], ['ecarts+', 'Tes points augmentent, avec des écarts'], ['legere+', 'Légère hausse, mais'],
      ['reg-', 'Tes points diminuent de façon régulière'], ['ecarts-', 'Tes points diminuent, avec des écarts'], ['legere-', 'Légère baisse, mais']
    ];
    const kindOf = (ps) => {   // seuils attendus : R² < 0,1 aucune ; variation de la droite < 3 % de la moyenne : stable ; ≥ 0,6 ; ≥ 0,3 ; sinon légère
      const g = ref(ps); const mean = ps.reduce((a, b) => a + b, 0) / ps.length;
      if (ps.every((v) => v === ps[0])) return 'plate';
      if (g.r2 < 0.1) return 'aucune';
      if (Math.abs(g.slope) * (ps.length - 1) < 0.03 * mean) return 'stable';
      const s = g.slope > 0 ? '+' : '-';
      return (g.r2 >= 0.6 ? 'reg' : g.r2 >= 0.3 ? 'ecarts' : 'legere') + s;
    };
    const found = {}; let s2 = 5; const r2 = () => { s2 = (s2 * 1664525 + 1013904223) % 4294967296; return s2 / 4294967296; };
    found.plate = Array(12).fill(120);
    found.stable = [300, 300, 300, 300, 300, 300, 300, 301, 301, 301, 301, 301];
    for (let k = 0; k < 4000 && Object.keys(found).length < want.length; k++) {
      const n = 10 + Math.floor(r2() * 20), tr = (r2() < 0.5 ? -1 : 1) * (1 + r2() * 5), noise = 20 + r2() * 260;
      const ps = Array.from({ length: n }, (_, i) => Math.max(0, Math.round(200 + tr * (i - n / 2) + (r2() - 0.5) * noise)));
      const kd = kindOf(ps); if (!found[kd]) found[kd] = ps;
    }
    check(want.every(([k]) => found[k]), 'jeux de séries trouvés pour les 9 familles de phrases (' + Object.keys(found).join(', ') + ')');
    for (const [k, phrase] of want) {
      if (!found[k]) continue;
      const A = await open(fromP(found[k])); const p = A.page; allErrors.push(...A.errors);
      await toChart(p);
      const d = await txt(p, '#tr-d'), g = ref(found[k]);
      check(k === 'plate' ? d.includes('la tendance est plate') : d.includes(phrase), `${k} (R² ${k === 'plate' ? '–' : g.r2.toFixed(2)}, pente ${g.slope.toFixed(1)}) : « ${d.split('. ')[0]} »`);
      const goes = !['plate', 'aucune', 'stable'].includes(k);
      check(goes === d.includes('Selon la droite'), `${k} : ${goes ? 'points de départ et d’arrivée donnés' : 'pas de points de départ et d’arrivée'}`);
      await A.ctx.close();
    }
  }

  /* --- thèmes et petits écrans --- */
  {
    const A = await open(S24, { dark: true }); const p = A.page; allErrors.push(...A.errors);
    await toChart(p);
    const ge = await geom(p), bg = await p.evaluate(() => getComputedStyle(document.body).backgroundColor);
    check(ge.regStroke !== bg && ge.regStroke === ge.meStroke, 'thème sombre : la droite est dans la couleur d’encre (' + ge.regStroke + ') et non dans celle du fond (' + bg + ')');
    await A.ctx.close();
    const B = await open(S24, { w: 320 }); const q = B.page; allErrors.push(...B.errors);
    check(await q.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, '320 px : pas de défilement horizontal (accueil)');
    await toChart(q);
    check(await q.evaluate(() => document.documentElement.scrollWidth - innerWidth) <= 0, '320 px : pas de défilement horizontal (graphique)');
    const r = await q.evaluate(() => { const c = document.querySelector('#trend').getBoundingClientRect(); return { l: c.left, r: c.right, w: innerWidth }; });
    check(r.l >= 0 && r.r <= r.w, `320 px : la carte de tendance tient dans l’écran (${Math.round(r.l)} → ${Math.round(r.r)} sur ${r.w})`);
    await B.ctx.close();
  }

  check(allErrors.length === 0, 'aucune erreur JavaScript sur l’ensemble des scénarios' + (allErrors.length ? ' : ' + allErrors.join(' | ') : ''));
  await browser.close();
  console.log(failed ? `\n${failed} échec(s) sur ${total} vérifications.` : `\nTout est bon : ${total} vérifications.`);
  process.exit(failed ? 1 : 0);
})();
