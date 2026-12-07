const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const dir = __dirname;

const bank = JSON.parse(fs.readFileSync(path.join(dir, 'bank.json'), 'utf8'));
const norm = (s) => s.replace(/[  ]/g, ' ');
const byQ = new Map(bank.map((r) => [norm(r[1]), r]));
const N = bank.length, num = (s) => Number(String(s).replace(/\D/g, ''));
const hash = (s) => { let h = 5381; for (let n = 0; n < s.length; n++) h = ((h << 5) + h + s.charCodeAt(n)) | 0; return (h >>> 0).toString(36); };
const MULT = { 1: 1, 2: 1.5, 3: 2 };
const gain = (left, lvl) => Math.round((10 + Math.round(10 * left / 20000)) * MULT[lvl]);

const content = fs.readFileSync(path.join(dir, 'culture-g2.html'), 'utf8');
const wrapped = '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
  '<style>:root{color-scheme:light;padding-block:env(safe-area-inset-top,0px) env(safe-area-inset-bottom,0px)}body{margin:0;font:14px system-ui}img{max-width:100%}[hidden]{display:none!important}</style></head><body>' + content + '</body></html>';
fs.writeFileSync(path.join(dir, 'page2.html'), wrapped);

let failed = 0;
const check = (c, m) => { console.log(c ? 'ok   :' : 'ÉCHEC :', m); if (!c) failed++; };

// db et user factices, en mémoire
const fake = (preload) => `
  window.__writes = []; window.__doc = ${JSON.stringify(preload || null)}; window.__ls = [];
  window.claude = { use: async (n) => {
    if (n === 'user') return { id: async () => 'u_test' };
    if (n === 'db') return { doc: (p) => ({ path: p,
      set: async (d) => { window.__writes.push({ p, d: JSON.parse(JSON.stringify(d)) }); window.__doc = JSON.parse(JSON.stringify(d)); window.__ls.forEach((f) => f()); },
      onSnapshot: (next) => { const f = () => next({ exists: !!window.__doc, data: () => window.__doc, metadata: { fromCache: false, hasPendingWrites: false } }); window.__ls.push(f); setTimeout(f, 0); return () => {}; } }) };
    return null; } };`;

(async () => {
  const browser = await chromium.launch();
  const mk = async (opts = {}) => {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, colorScheme: opts.dark ? 'dark' : 'light' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !/ERR_FAILED|Failed to load resource/.test(m.text())) errors.push(m.text()); });
    await page.route('**/*', (r) => (r.request().url().startsWith('file:') ? r.continue() : r.abort()));
    if (opts.init) await page.addInitScript(opts.init);
    await page.addInitScript(fake(opts.preload));
    await page.clock.install();
    await page.goto('file://' + path.join(dir, 'page2.html'));
    await page.clock.runFor(50);
    return { page, errors, ctx };
  };
  const cur = async (page) => { const q = (await page.textContent('#q')).trim(); return byQ.get(norm(q)); };
  const click = async (page, value) => {
    const i = await page.$$eval('.choice', (bs, v) => bs.findIndex((b) => b.dataset.v === v), value);
    await page.locator('.choice').nth(i).click();
  };
  const wrongOf = (r) => [r[3], r[4], r[5]][0];
  const ST = require('./stats.js');
  const CATS = ['Histoire', 'Géographie', 'Sciences', 'Nature', 'Arts & lettres', 'Cinéma & musique', 'Sport', 'Langue', 'Mythologie & religions', 'Gastronomie', 'Technologie', 'Société'];
  const fmt = (n) => norm(Number(n).toLocaleString('fr-FR'));
  const fr1 = (x) => (Math.round(x * 10) / 10).toFixed(1).replace('.', ',');
  const T = async (page, sel) => norm((await page.textContent(sel)).trim());
  const overflow = async (page) => (await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0;
  const idOf = (r) => hash(r[1]);
  const seenInit = (seen, sessions) => `localStorage.setItem('cultureg.v2', JSON.stringify(${JSON.stringify({ seen, sessions: sessions || [] })}));`;
  const ses = (i, t, p, r, extra) => Object.assign({ i, t, m: 'new', c: '', n: 10, r, p, a: 133, e: 6.7, g: 50 }, extra || {});
  const verdictOf = (pct) => pct < 25 ? 'Sous la moyenne' : pct < 45 ? 'Un peu sous la moyenne' : pct < 55 ? 'Dans la moyenne' : pct < 75 ? 'Au-dessus de la moyenne' : pct < 90 ? 'Très au-dessus de la moyenne' : pct < 97 ? 'Excellent niveau' : 'Niveau exceptionnel';
  // joue une série : plan = tableau de booléens (true = bonne réponse), renvoie niveaux, thèmes et points affichés
  const play = async (page, plan) => {
    const info = { levels: [], cats: [], pts: [], rows: [] };
    for (let n = 0; n < plan.length; n++) {
      const r = await cur(page);
      info.levels.push(r[7]); info.cats.push(r[0]); info.rows.push(r);
      await page.clock.runFor(1500);
      await click(page, plan[n] ? r[2] : r[3]);
      info.pts.push(num(await page.textContent('#pt')));
      await page.click('#next');
    }
    return info;
  };

  // ---------- 1. Première série : accueil vide, résultat, comparaison, historique ----------
  const A = await mk(); const p = A.page;
  check((await T(p, '#hlvl')) === 'Niveau 1 · Curieux', 'accueil : niveau 1 au départ');
  check((await T(p, '#hist-n')) === 'Aucune série', 'accueil : aucune série au départ');
  check((await p.$$('#cats .row')).length === CATS.length, `accueil : ${CATS.length} catégories`);
  check(JSON.stringify(await p.$$eval('#cats .r-name', (e) => e.map((x) => x.textContent))) === JSON.stringify(CATS), 'catégories : ordre attendu');
  check((await p.$$eval('#cats .r-pct', (e) => e.every((x) => x.textContent === '–'))), 'catégories : « – » tant qu’il n’y a pas de réponse');
  check(!(await p.isVisible('#cu-body')) && (await p.isVisible('#cu-empty')), 'statistiques : message d’attente au départ');
  check((await T(p, '#av10')) === '–' && (await T(p, '#avp')) === '–', 'statistiques : moyenne par série vide au départ');
  check(await overflow(p), 'accueil : pas de défilement horizontal');
  await p.click('#m-new');
  check(!/ [?!:;»]/.test(await p.textContent('#q')) && !/\d [%€]/.test(await p.textContent('#q')), 'typographie : pas d’espace ordinaire avant ? ! : ; » ni entre un nombre et % / €');
  const plan1 = [true, true, true, true, true, true, false, false, false, false];
  const i1 = await play(p, plan1);
  check(await p.isVisible('#end'), 'série 1 : écran de résultat');
  const gain1 = i1.pts.reduce((a, b) => a + b, 0);
  check(num(await p.textContent('#egain')) === gain1 && gain1 > 0, `série 1 : points de la série = somme des questions (${gain1})`);
  check((await T(p, '#es1')) === '6 / 10', 'série 1 : score 6 / 10');
  const exp1 = ST.expected(i1.levels);
  check((await T(p, '#es2')) === `${fr1(exp1.right)} / 10`, `série 1 : moyenne estimée des gens ${fr1(exp1.right)} / 10`);
  check((await T(p, '#ep2')) === fmt(Math.round(exp1.pts)) && (await T(p, '#ep1')) === fmt(gain1), `série 1 : points ${gain1} contre ${Math.round(exp1.pts)} (moyenne estimée)`);
  const ratio1 = gain1 / Math.max(1, Math.round(exp1.pts));
  check((await T(p, '#ever')).startsWith(ratio1 >= 1.1 ? 'Au-dessus de la moyenne des gens' : ratio1 <= 0.9 ? 'Sous la moyenne des gens' : 'Dans la moyenne des gens'), 'série 1 : verdict face à la moyenne des gens : ' + (await T(p, '#ever')));
  check((await T(p, '#ecmp')).includes('Moyenne des gens') && (await T(p, '#ecmp')).includes('Estimée d’après la difficulté des questions.'), 'série 1 : en-tête « Moyenne des gens » et mention de l’estimation');
  check((await T(p, '#elv')) === `Niveau ${ST.level(gain1).n} · ${ST.level(gain1).title}`, 'série 1 : niveau affiché');
  check((await T(p, '#etotal')) === `Total : ${gain1} points`.replace(/(\d)(?=(\d{3})+ )/, '$1'), 'série 1 : total');
  check(await overflow(p), 'résultat : pas de défilement horizontal');
  await p.screenshot({ path: path.join(dir, 'shot3-resultat.png') });
  await p.click('#home2');
  check((await T(p, '#hist-n')) === '1 série', 'accueil : 1 série après la première');
  check((await T(p, '#av10')) === '6,0' && (await T(p, '#avp')) === fmt(gain1), 'statistiques : score moyen 6,0 / 10 et points moyens = ceux de la série');
  check((await T(p, '#avn')).startsWith('Sur 1 série · moyenne estimée des gens : ' + fr1(Math.round(exp1.right * 10) / 10)), 'statistiques : moyenne estimée des gens : ' + (await T(p, '#avn')));
  check(await p.isVisible('#cu-body'), 'statistiques : niveau de culture affiché après dix réponses');
  await p.click('#hist-open');
  check((await T(p, '#hs-n')) === '1' && (await T(p, '#hs-avg')) === fmt(gain1) && (await T(p, '#hs-max')) === fmt(gain1), 'historique : résumé');
  const rows1 = await p.$$eval('#hlist .hrow', (e) => e.map((x) => x.textContent));
  check(rows1.length === 1 && rows1[0].includes('Série 1') && norm(rows1[0]).includes(fmt(gain1) + ' pts') && rows1[0].includes('6 / 10') && rows1[0].includes('Inédites'), 'historique : ligne de la série 1 : ' + rows1[0]);
  await p.click('#tab-chart');
  check(await p.isVisible('#chart svg') && !(await p.isVisible('#hlist')), 'historique : graphique affiché à la place de la liste');
  check((await p.$$('#chart svg circle.dot')).length === 2, 'graphique : un repère de série (+ le repère de survol)');
  const box = await p.evaluate(() => { const b = document.querySelector('#chart svg').getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; });
  await p.mouse.move(box.x + box.width / 2, box.y + 80);
  check(await p.isVisible('#tip'), 'graphique : info-bulle au survol');
  const tip1 = await T(p, '#tip');
  check(tip1.includes('Série 1') && tip1.includes(fmt(gain1)) && tip1.includes('moyenne estimée') && tip1.includes(fmt(Math.round(exp1.pts))), 'graphique : contenu de l’info-bulle : ' + tip1);
  await p.screenshot({ path: path.join(dir, 'shot3-graph1.png') });
  check(A.errors.length === 0, 'série 1 : aucune erreur : ' + A.errors.join(' | '));

  // ---------- 2. Graphique avec plusieurs séries : repères, clavier, largeur ----------
  const many = []; for (let n = 0; n < 12; n++) many.push(ses('s' + n, 1700000000000 + n * 86400000, 60 + ((n * 37) % 150), 4 + (n % 5), { a: 120 + (n % 4) * 8 }));
  const B = await mk({ init: seenInit({}, many) });
  await B.page.click('#hist-open'); await B.page.click('#tab-chart');
  check((await B.page.$$('#chart svg circle.dot')).length === 13, 'graphique : 12 séries = 12 repères (+ survol)');
  check((await B.page.$$('#chart svg path.ln')).length === 3 && (await B.page.$$('#chart svg path.ln.me')).length === 1 && (await B.page.$$('#chart svg path.ln.avg')).length === 1 && (await B.page.$$('#chart svg path.ln.reg')).length === 1, 'graphique : courbe des points, courbe de la moyenne estimée et droite de tendance (dès 3 séries)');
  check((await T(B.page, '#hs-n')) === '12', 'historique : 12 séries');
  const lastRow = await T(B.page, '#hlist');
  await B.page.click('#tab-list');
  const listTxt = await B.page.$$eval('#hlist .hrow > div:first-child > b', (e) => e.map((x) => x.textContent));
  check(listTxt.length === 12 && listTxt[0] === 'Série 12' && listTxt[11] === 'Série 1', 'historique : liste de la plus récente à la plus ancienne : ' + listTxt.join(', '));
  await B.page.click('#tab-chart');
  await B.page.focus('#chart');
  await B.page.keyboard.press('ArrowLeft');
  check((await T(B.page, '#tip')).includes('Série 12') && (await T(B.page, '#live')).startsWith('Série 12'), 'graphique : flèche gauche = dernière série (info-bulle et annonce)');
  await B.page.keyboard.press('Home');
  check((await T(B.page, '#tip')).includes('Série 1 '), 'graphique : Début = première série');
  await B.page.keyboard.press('ArrowRight');
  check((await T(B.page, '#tip')).includes('Série 2'), 'graphique : flèche droite = série suivante');
  await B.page.keyboard.press('Escape');
  check(!(await B.page.isVisible('#tip')), 'graphique : Échap referme l’info-bulle');
  // beaucoup de séries : pas de repères qui se touchent (seul le dernier reste, plus le repère de survol)
  const lots = []; for (let n = 0; n < 30; n++) lots.push(ses('m' + n, 1700000000000 + n * 86400000, 80 + ((n * 53) % 120), 3 + (n % 7)));
  const B2 = await mk({ init: seenInit({}, lots) });
  await B2.page.click('#hist-open'); await B2.page.click('#tab-chart');
  check((await B2.page.$$('#chart svg circle.dot')).length === 2, 'graphique : 30 séries = un seul repère (le dernier) + le repère de survol');
  check((await B2.page.$$eval('#chart svg text.vl', (e) => e.map((x) => x.textContent))).join() === fmt(lots[29].p), 'graphique : valeur de la dernière série affichée');
  check(B2.errors.length === 0, 'graphique de 30 séries : aucune erreur : ' + B2.errors.join(' | '));
  check(await overflow(B.page), 'graphique : pas de défilement horizontal (390 px)');
  await B.page.setViewportSize({ width: 320, height: 640 }); await B.page.clock.runFor(300);
  check(await overflow(B.page) && (await B.page.$$('#chart svg')).length === 1, 'graphique : tient dans 320 px de large');
  await B.page.setViewportSize({ width: 390, height: 844 }); await B.page.clock.runFor(300);
  await B.page.screenshot({ path: path.join(dir, 'shot3-graph12.png') });
  check(B.errors.length === 0, 'historique : aucune erreur : ' + B.errors.join(' | '));

  // ---------- 3. Catégories : pourcentage, écran de catégorie, série limitée au thème ----------
  const sport = bank.filter((r) => r[0] === 'Sport'), cine = bank.filter((r) => r[0] === 'Cinéma & musique');
  const pre3 = {}; pre3[idOf(sport[0])] = [2, 1, 40, 1]; pre3[idOf(sport[1])] = [1, 0, 20, 1]; pre3[idOf(sport[2])] = [0, 2, 0, 0];
  const C = await mk({ init: seenInit(pre3) }); const c = C.page;
  const rowSport = norm(await c.$$eval('#cats .row', (e) => e.find((x) => x.dataset.cat === 'Sport').textContent));
  check(rowSport.includes('50 %') && rowSport.includes(`3 / ${sport.length}`), 'catégorie Sport : 50 % et 3 questions vues : ' + rowSport);
  check((await c.$$eval('#cats .row', (e) => e.find((x) => x.dataset.cat === 'Société').textContent)).includes('–'), 'catégorie sans réponse : « – »');
  await c.click('#cats .row[data-cat="Sport"]');
  check(await c.isVisible('#catv') && (await T(c, '#cv-t')) === 'Sport', 'écran de catégorie : titre');
  check((await T(c, '#cv-p')) === '50 % de bonnes réponses', 'écran de catégorie : 50 % de bonnes réponses');
  check((await T(c, '#cv-d')) === `3 questions vues sur ${sport.length} · 3 bonnes réponses sur 6 réponses`, 'écran de catégorie : détail : ' + (await T(c, '#cv-d')));
  check((await T(c, '#c-new-d')) === `${sport.length - 3} questions jamais répondues`, 'écran de catégorie : inédites restantes');
  check(await overflow(c), 'catégorie : pas de défilement horizontal');
  await c.click('#c-new');
  const seenIds = new Set(Object.keys(pre3));
  const iC = await play(c, [true, true, true, true, true, true, true, true, true, true]);
  check(iC.cats.every((x) => x === 'Sport'), 'série Inédites de catégorie : dix questions de Sport');
  check(iC.rows.every((r) => !seenIds.has(idOf(r))), 'série Inédites de catégorie : aucune question déjà vue');
  check((await T(c, '#ecat')) === 'Résultat · Sport' && (await T(c, '#again')) === 'Rejouer en Inédites · Sport', 'résultat de catégorie : intitulés');
  await c.click('#home2');
  const rowSport2 = norm(await c.$$eval('#cats .row', (e) => e.find((x) => x.dataset.cat === 'Sport').textContent));
  check(rowSport2.includes('81 %') && rowSport2.includes(`13 / ${sport.length}`), 'catégorie Sport après la série : 13 bonnes sur 16 = 81 % : ' + rowSport2);
  check((await c.$$eval('#cats .row', (e) => e.find((x) => x.dataset.cat === 'Histoire').textContent)).includes('–'), 'autres catégories inchangées');
  await c.click('#cats .row[data-cat="Cinéma & musique"]'); await c.click('#c-rand');
  const iR = await play(c, [true, false, true, false, true, false, true, false, true, false]);
  check(iR.cats.every((x) => x === 'Cinéma & musique'), 'série Aléatoire de catégorie : dix questions de cinéma et musique');
  check((await T(c, '#again')) === 'Rejouer en Aléatoire · Cinéma & musique', 'résultat Aléatoire de catégorie : bouton');
  await c.click('#home2');
  const rowC = norm(await c.$$eval('#cats .row', (e) => e.find((x) => x.dataset.cat === 'Cinéma & musique').textContent));
  check(rowC.includes('50 %'), 'catégorie Cinéma & musique : 50 % : ' + rowC);
  check(C.errors.length === 0, 'catégories : aucune erreur : ' + C.errors.join(' | '));

  // ---------- 4. Moyenne générale face à la moyenne nationale estimée ----------
  const first40 = bank.slice(0, 40);
  const init2 = (o) => `localStorage.setItem('cultureg.v2', JSON.stringify(${JSON.stringify(o)}));`;
  const stat = async (mkEntry) => {
    const pre = {}; first40.forEach((r) => { pre[idOf(r)] = mkEntry(r); });
    const D = await mk({ init: seenInit(pre) });
    return D;
  };
  const expectFor = (f) => { const R = { 1: 0, 2: 0, 3: 0 }, W = { 1: 0, 2: 0, 3: 0 }; first40.forEach((r) => { R[r[7]] += f; W[r[7]] += 1 - f; }); return ST.assess(R, W); };
  for (const f of [1, 0]) {
    const D = await stat(() => [f ? 1 : 0, f ? 0 : 1, f ? 20 : 0, f]);
    const a = expectFor(f), pc = Math.min(99, Math.max(1, Math.round(a.pct)));
    check((await T(D.page, '#cu-verd')) === verdictOf(a.pct), `moyenne (${f ? 'tout juste' : 'tout faux'}) : verdict « ${verdictOf(a.pct)} » : ` + (await T(D.page, '#cu-verd')));
    check((await T(D.page, '#cu-sub')).startsWith(`Mieux que ${pc} % des gens`), `moyenne : rang ${pc} % : ` + (await T(D.page, '#cu-sub')));
    check((await T(D.page, '#cu-pct')) === (f ? '100,0' : '0,0') + ' %', 'moyenne : pourcentage de bonnes réponses : ' + (await T(D.page, '#cu-pct')));
    const exp40 = first40.reduce((s, r) => s + ST.SUC[r[7]], 0) / 40, cmp = await T(D.page, '#cu-cmp');
    check(cmp.startsWith(`Moyenne nationale estimée sur tes 40 questions : ${Math.round(100 * exp40)} % (estimation `) && /\)\.$/.test(cmp), 'moyenne : moyenne nationale estimée : ' + cmp);
    check((await D.page.textContent('#cu-cmp')).includes(`: ${Math.round(100 * exp40)} %`) && (await D.page.textContent('#cu-sub')).includes('Mieux que ' + pc + ' %') && (await D.page.textContent('#cu-pct')).includes(' %'), 'typographie : « % » collé au nombre dans le bloc moyenne');
    if (f) { await D.page.screenshot({ path: path.join(dir, 'shot3-accueil-bas.png'), fullPage: true }); }
    check(D.errors.length === 0, 'moyenne : aucune erreur : ' + D.errors.join(' | '));
  }
  // la dernière réponse à chaque question prime : déduite quand c'est certain, sinon enregistrée, sinon le ratio
  const mkLast = async (entry, last) => { const s = {}, l = {}; first40.forEach((r) => { s[idOf(r)] = entry; if (last) l[idOf(r)] = last; }); return mk({ init: init2({ seen: s, sessions: [], last: l }) }); };
  for (const [what, entry, last, want] of [
    ['une seule erreur, la première : corrigée depuis', [3, 1, 50, 0], null, '100,0'],
    ['première réponse inconnue : le ratio', [3, 1, 50], null, '75,0'],
    ['dernière réponse fausse enregistrée', [3, 1, 50, 1], [0, 1700000000000], '0,0'],
    ['dernière réponse juste enregistrée', [1, 3, 10, 0], [1, 1700000000000], '100,0'],
  ]) {
    const DX = await mkLast(entry, last);
    check((await T(DX.page, '#cu-pct')) === want + ' %', `moyenne : ${what} → ${want} % : ` + (await T(DX.page, '#cu-pct')));
  }
  // évolution du rang depuis la série précédente
  for (const [q0, q1, txt] of [[50, 53, '▲ +3 points'], [60, 59, '▼ −1 point'], [58, 58, '= stable']]) {
    const pD = {}; first40.forEach((r) => { pD[idOf(r)] = [1, 0, 20, 1]; });
    const DD = await mk({ init: seenInit(pD, [ses('d0', 1700000000000, 130, 6, { g: q0 }), ses('d1', 1700100000000, 140, 7, { g: q1 })]) });
    check((await T(DD.page, '#cu-sub')).endsWith(`· ${txt} depuis la série précédente`), `moyenne : évolution « ${txt} » : ` + (await T(DD.page, '#cu-sub')));
  }
  const lowN = {}; first40.slice(0, 4).forEach((r) => { lowN[idOf(r)] = [1, 0, 20, 1]; });
  const DL = await mk({ init: seenInit(lowN) });
  check(!(await DL.page.isVisible('#cu-body')) && (await DL.page.isVisible('#cu-empty')), 'moyenne : pas d’estimation avec moins de cinq réponses');

  // ---------- 5. Niveaux : cumul des points ----------
  const lv = {}; lv[idOf(bank[0])] = [10, 0, 1650, 1];
  const E = await mk({ init: seenInit(lv) });
  check((await T(E.page, '#hlvl')) === 'Niveau 10 · Initié' && (await T(E.page, '#lv-t')) === 'Niveau 10 · Initié', 'niveau : 1 650 points = niveau 10, Initié');
  check((await T(E.page, '#lv-d')) === `${fmt(1650)} points cumulés · plus que 250 pour le niveau 11.`, 'niveau : points restants : ' + (await T(E.page, '#lv-d')));
  check(await E.page.$eval('#lv-bar', (e) => e.style.width) === Math.round(100 * 30 / 280) + '%', 'niveau : barre de progression');
  const up = {}; up[idOf(bank[0])] = [5, 0, 95, 1];
  const F = await mk({ init: seenInit(up) });
  await F.page.click('#m-rand'); await play(F.page, [true, true, true, true, true, true, true, true, true, true]);
  const gF = num(await F.page.textContent('#egain')), lF = ST.level(95 + gF);
  check(gF > 200 && lF.n >= 3, `niveau : dix bonnes réponses depuis 95 points rapportent ${gF} points (niveau ${lF.n})`);
  check(await F.page.isVisible('#eup') && (await T(F.page, '#eup')) === `Niveau ${lF.n} atteint !`, 'niveau : passage au niveau supérieur annoncé : ' + (await T(F.page, '#eup')));
  check((await T(F.page, '#elv')) === `Niveau ${lF.n} · ${lF.title}` && (await T(F.page, '#eld')) === `Plus que ${fmt(lF.to - 95 - gF)} points pour le niveau ${lF.n + 1}.`, 'niveau : résultat : ' + (await T(F.page, '#elv')) + ' / ' + (await T(F.page, '#eld')));
  check(await F.page.$eval('#elbar', (e) => e.style.width) === Math.round(100 * lF.cur / lF.span) + '%', 'niveau : barre du résultat');
  await F.page.click('#home2');
  check((await T(F.page, '#hlvl')) === `Niveau ${lF.n} · ${lF.title}`, 'niveau : accueil mis à jour');
  // pas de bannière quand le niveau ne change pas
  const nl = {}; nl[idOf(bank[0])] = [5, 0, 100, 1];
  const F2 = await mk({ init: seenInit(nl) });
  await F2.page.click('#m-rand'); await play(F2.page, [false, false, false, false, false, false, false, false, false, false]);
  check(!(await F2.page.isVisible('#eup')) && (await T(F2.page, '#elv')) === 'Niveau 2 · Curieux' && (await T(F2.page, '#egain')) === '+0 point', 'niveau : aucune bannière sans changement : ' + (await T(F2.page, '#egain')));
  check([F, F2].every((g) => g.errors.length === 0), 'niveaux : aucune erreur : ' + F.errors.concat(F2.errors).join(' | '));

  // ---------- 6. Synchronisation de l’historique ----------
  const s1 = ses('r1', 1700000000000, 130, 6), s2 = ses('r2', 1700100000000, 150, 7);
  const G1 = await mk({ preload: { v: 2, seen: {}, sessions: [s1, s2] } });
  check((await T(G1.page, '#hist-n')) === '2 séries', 'synchronisation : l’historique distant apparaît (2 séries)');
  check((await G1.page.textContent('#hist-n')) === '2\u00a0séries', 'typographie : espace insécable entre le nombre et « séries »');
  const G2 = await mk({ init: seenInit({}, [ses('l0', 1699900000000, 90, 5)]), preload: { v: 2, seen: {}, sessions: [s1] } });
  check((await T(G2.page, '#hist-n')) === '2 séries', 'synchronisation : historique local et distant fusionnés (2 séries)');
  const w2 = await G2.page.evaluate(() => window.__writes.length ? window.__writes[window.__writes.length - 1].d.sessions.map((s) => s.i) : null);
  await G2.page.clock.runFor(1000);
  const w2b = await G2.page.evaluate(() => window.__writes.length ? window.__writes[window.__writes.length - 1].d.sessions.map((s) => s.i) : null);
  check(JSON.stringify(w2b) === JSON.stringify(['l0', 'r1']), 'synchronisation : la fusion est réécrite dans l’ordre chronologique : ' + JSON.stringify(w2b));
  const G3 = await mk({ preload: { v: 2, seen: {}, sessions: [s1] } });
  await G3.page.click('#m-rand'); await play(G3.page, [true, false, true, false, true, false, true, false, true, false]); await G3.page.click('#home2'); await G3.page.clock.runFor(1500);
  const w3 = await G3.page.evaluate(() => window.__writes[window.__writes.length - 1].d);
  check(w3.sessions.length === 2 && w3.sessions[0].i === 'r1' && w3.sessions[1].r === 5 && w3.sessions[1].n === 10 && Object.keys(w3.seen).length === 10, 'synchronisation : la nouvelle série est écrite avec l’historique existant');
  check([G1, G2, G3].every((g) => g.errors.length === 0), 'synchronisation : aucune erreur');

  await browser.close();
  console.log(failed ? `\n${failed} échec(s)` : '\nTout est bon.');
  process.exitCode = failed ? 1 : 0;
})();
