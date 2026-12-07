/* V12 : graphique à trois courbes, info-bulle de 2 s, moyenne générale en direct, Banque de questions, fiches « En savoir plus ». */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const dir = __dirname;

const bank = JSON.parse(fs.readFileSync(path.join(dir, 'bank.json'), 'utf8'));
const learn = JSON.parse(fs.readFileSync(path.join(dir, 'learn.json'), 'utf8'));
const ST = require('./stats.js');
const norm = (s) => String(s).replace(/[\u00a0\u202f]/g, ' ');
const flat = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const byQ = new Map(bank.map((r) => [norm(r[1]), r]));
const hash = (s) => { let h = 5381; for (let n = 0; n < s.length; n++) h = ((h << 5) + h + s.charCodeAt(n)) | 0; return (h >>> 0).toString(36); };
const idOf = (r) => hash(r[1]);
const CATS = ['Histoire', 'Géographie', 'Sciences', 'Nature', 'Arts & lettres', 'Cinéma & musique', 'Sport', 'Langue', 'Mythologie & religions', 'Gastronomie', 'Technologie', 'Société'];
const LEVEL = { 1: 'Facile', 2: 'Moyen', 3: 'Difficile' };
const T0 = Date.UTC(2026, 10, 20, 10, 0);
const fr1 = (x) => (Math.round(x * 10) / 10).toFixed(1).replace('.', ',');
const VERD = [[25, 'Sous la moyenne'], [45, 'Un peu sous la moyenne'], [55, 'Dans la moyenne'], [75, 'Au-dessus de la moyenne'], [90, 'Très au-dessus de la moyenne'], [97, 'Excellent niveau'], [101, 'Niveau exceptionnel']];
const verdictOf = (pct) => (VERD.find((v) => pct < v[0]) || VERD[6])[1];
const rankOf = (t) => VERD.findIndex((v) => v[1] === t);

let failed = 0, total = 0;
const check = (c, m) => { total++; console.log(c ? 'ok   :' : 'ÉCHEC :', m); if (!c) failed++; };

const content = fs.readFileSync(path.join(dir, 'culture-g2.html'), 'utf8');
fs.writeFileSync(path.join(dir, 'page2.html'), '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
  '<style>:root{color-scheme:light;padding-block:env(safe-area-inset-top,0px) env(safe-area-inset-bottom,0px)}body{margin:0;font:14px system-ui}img{max-width:100%}[hidden]{display:none!important}</style></head><body>' + content + '</body></html>');

const fake = (preload) => `
  window.__writes = []; window.__doc = ${JSON.stringify(preload || null)}; window.__ls = [];
  window.claude = { use: async (n) => {
    if (n === 'user') return { id: async () => 'u_test' };
    if (n === 'db') return { doc: (p) => ({ path: p,
      set: async (d) => { window.__writes.push({ p, d: JSON.parse(JSON.stringify(d)) }); window.__doc = JSON.parse(JSON.stringify(d)); window.__ls.forEach((f) => f()); },
      onSnapshot: (next) => { const f = () => next({ exists: !!window.__doc, data: () => window.__doc, metadata: { fromCache: false, hasPendingWrites: false } }); window.__ls.push(f); setTimeout(f, 0); return () => {}; } }) };
    return null; } };`;
const init = (o) => `localStorage.setItem('cultureg.v2', JSON.stringify(${JSON.stringify(Object.assign({ seen: {}, sessions: [] }, o))}));`;
const ses = (list) => list.map(([m, p, extra], n) => Object.assign({ i: 's' + n, t: T0 + n * 3 * 3600000, m, c: '', n: 10, r: Math.min(10, Math.round(p / 24)), p, a: 130, e: 6.5, g: 50 }, extra || {}));

(async () => {
  const browser = await chromium.launch();
  const mk = async (opts = {}) => {
    const ctx = await browser.newContext({ viewport: { width: opts.w || 390, height: opts.h || 844 }, colorScheme: opts.dark ? 'dark' : 'light' });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !/ERR_FAILED|Failed to load resource/.test(m.text())) errors.push(m.text()); });
    await page.route('**/*', (r) => (r.request().url().startsWith('file:') ? r.continue() : r.abort()));
    if (opts.init) await page.addInitScript(opts.init);
    await page.addInitScript(fake(opts.preload));
    if (!opts.realClock) await page.clock.install();
    await page.goto('file://' + path.join(dir, 'page2.html'));
    if (!opts.realClock) await page.clock.runFor(300);
    return { page, errors, ctx };
  };
  const T = async (page, sel) => norm((await page.textContent(sel)).trim());
  const store = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('cultureg.v2')));
  const overflow = async (page) => (await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0;
  const curQ = async (page) => byQ.get(norm((await page.textContent('#q')).trim()));
  const clickChoice = async (page, value) => {
    const i = await page.$$eval('.choice', (bs, v) => bs.findIndex((b) => b.dataset.v === v), value);
    await page.locator('.choice').nth(i).click();
  };
  // répond à la question affichée : right = true ou false ; renvoie la rangée du fichier
  const answerOne = async (page, right, wait) => {
    const r = await curQ(page);
    await page.clock.runFor(wait == null ? 1500 : wait);
    await clickChoice(page, right ? r[2] : r[3]);
    return r;
  };
  const openTheme = async (page, c) => { await page.click(`#cats .row[data-cat="${c.replace(/"/g, '\\"')}"]`); };
  const errorsAll = [];

  /* ====== 1. Graphique : Inédites, Aléatoire, Mixte ; la révision et les favoris n’y figurent pas ====== */
  {
    const list = [['new', 120], ['rev', 60, { n: 4, r: 3, a: undefined, e: undefined, g: undefined }], ['rand', 90], ['new', 150], ['fav', 40, { n: 4, r: 2, a: undefined, e: undefined, g: undefined }], ['rand', 100], ['new', 170], ['new', 200], ['rev', 80, { n: 5, r: 4, a: undefined, e: undefined, g: undefined }]];
    const A = await mk({ init: init({ sessions: ses(list) }) });
    const p = A.page;
    check((await T(p, '#hist-n')) === '6 séries', 'graphique : l’accueil compte 6 séries (la révision et les favoris ne comptent pas) : ' + (await T(p, '#hist-n')));
    check((await T(p, '#av10')) === '5,7' && (await T(p, '#avp')) === '138', 'moyennes par série : calculées sur les 6 séries seulement : ' + (await T(p, '#av10')) + ' / ' + (await T(p, '#avp')));
    check((await T(p, '#avn')).startsWith('Sur 6 séries'), 'moyennes par série : « Sur 6 séries » : ' + (await T(p, '#avn')));
    await p.click('#hist-open');
    check((await T(p, '#hs-n')) === '6' && (await T(p, '#hs-avg')) === '138' && (await T(p, '#hs-max')) === '200', 'historique : 6 séries, 138 points en moyenne, meilleure série 200');
    const rows = await p.$$eval('#hlist .hrow', (r) => r.map((x) => x.textContent));
    check(rows.length === 9 && rows.filter((t) => norm(t).includes('hors graphique')).length === 3, 'liste : 9 lignes dont 3 « hors graphique » : ' + rows.length);
    check(rows[0].startsWith('Révision') && rows[1].startsWith('Série 6'), 'liste : la plus récente en premier, numérotation des séries sans la révision : ' + norm(rows[0]).slice(0, 40) + ' | ' + norm(rows[1]).slice(0, 20));
    await p.click('#tab-chart');
    const pressed = async () => p.$$eval('#cseg button', (b) => b.map((x) => x.id + ':' + x.getAttribute('aria-pressed')).join(','));
    check((await pressed()) === 'cm-new:false,cm-rand:false,cm-mix:true' && (await p.$$('#cseg button')).length === 3, 'graphique : trois vues, « Mixte » par défaut : ' + (await pressed()));
    const dots = () => p.$$eval('#chart svg circle.dot[r="4"]', (c) => ({ all: c.length, rand: c.filter((x) => x.classList.contains('rand')).length }));
    const pts = () => p.$eval('#chart svg path.ln.me', (e) => (e.getAttribute('d').match(/[ML]/g) || []).length);
    const lbl = () => p.$$eval('#chart svg text.al', (t) => t.map((x) => x.textContent).filter((x) => /Numéro/.test(x))[0]);
    const last = () => p.$eval('#chart svg text.vl', (t) => t.textContent);
    let d = await dots();
    check(d.all === 6 && d.rand === 2 && (await pts()) === 6 && (await last()) === '200', `mixte : 6 points dont 2 creux (Aléatoire), courbe à 6 points, dernière valeur 200 : ${JSON.stringify(d)} / ${await pts()} / ${await last()}`);
    check(await p.isVisible('#leg-mix') && (await T(p, '#leg-mix')) === 'InéditesAléatoire' && await p.isVisible('#trend'), 'mixte : légende points pleins / creux et tendance affichées');
    check((await lbl()) === 'Numéro de la série', 'mixte : axe « Numéro de la série » : ' + (await lbl()));
    await p.click('#cm-new');
    d = await dots();
    check((await pressed()) === 'cm-new:true,cm-rand:false,cm-mix:false' && d.all === 4 && d.rand === 0 && (await pts()) === 4 && (await last()) === '200', `Inédites : 4 points pleins, courbe à 4 points : ${JSON.stringify(d)} / ${await pts()}`);
    check(!(await p.isVisible('#leg-mix')) && (await lbl()) === 'Numéro de la série (Inédites)' && await p.isVisible('#trend'), 'Inédites : pas de légende pleins/creux, axe « (Inédites) », tendance (4 séries)');
    const xs = await p.$$eval('#chart svg text.al', (t) => t.map((x) => x.textContent).filter((x) => /^\d+$/.test(x) && x.length < 3).join(','));
    check(xs.endsWith('1,2,3,4'), 'Inédites : axe des séries numéroté 1 à 4 : ' + xs);
    await p.click('#cm-rand');
    d = await dots();
    check((await pressed()) === 'cm-new:false,cm-rand:true,cm-mix:false' && d.all === 2 && (await pts()) === 2 && (await last()) === '100', `Aléatoire : 2 points, dernière valeur 100 : ${JSON.stringify(d)}`);
    check(!(await p.isVisible('#trend')) && await p.isVisible('#tr-none') && (await lbl()) === 'Numéro de la série (Aléatoire)', 'Aléatoire : pas de tendance avant 3 séries, axe « (Aléatoire) »');
    // les points de la courbe Mixte sont ceux de Inédites et Aléatoire, dans l’ordre
    await p.click('#cm-mix');
    const yOf = (sel) => p.$$eval(sel, (c) => c.map((x) => +x.getAttribute('cy')));
    const ym = await yOf('#chart svg circle.dot[r="4"]');
    check(ym.length === 6 && ym[0] > ym[2] && ym[1] > ym[0] && ym[5] < ym[4], 'mixte : l’ordre des points suit les séries (120, 90, 150, 100, 170, 200) : ' + ym.map((y) => Math.round(y)).join(','));

    // info-bulle : elle disparaît seule au bout de 2 secondes
    const hit = await p.$eval('#chart svg rect[fill="transparent"]', (r) => { const b = r.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; });
    const tipVis = () => p.isVisible('#tip');
    const crossVis = () => p.$eval('#chart svg line.cross', (l) => l.getAttribute('visibility'));
    await p.mouse.move(hit.x + hit.w * 0.5, hit.y + hit.h * 0.5);
    check(await tipVis() && (await crossVis()) === 'visible', 'info-bulle : elle apparaît au survol');
    const th = await T(p, '#tip .t-h');
    check(/^Série [1-6] · (Inédites|Aléatoire) · /.test(th), 'info-bulle : en vue Mixte, le mode est indiqué : ' + th);
    await p.clock.runFor(1900);
    check(await tipVis(), 'info-bulle : encore là à 1,9 s');
    await p.clock.runFor(200);
    check(!(await tipVis()) && (await crossVis()) === 'hidden', 'info-bulle : disparue à 2,1 s, avec le repère vertical');
    await p.mouse.down(); await p.mouse.up();
    check(await tipVis(), 'info-bulle : un clic la fait revenir');
    await p.clock.runFor(1500);
    await p.mouse.down(); await p.mouse.up();
    await p.clock.runFor(1500);
    check(await tipVis(), 'info-bulle : un nouveau clic relance les 2 secondes (1,5 s après le 2e clic : encore là)');
    await p.clock.runFor(600);
    check(!(await tipVis()), 'info-bulle : disparue 2,1 s après le dernier clic, même sans bouger la souris');
    await p.mouse.move(hit.x + hit.w * 0.9, hit.y + hit.h * 0.5);
    await p.mouse.move(hit.x + hit.w * 0.2, hit.y + hit.h * 0.5);
    check(await tipVis(), 'info-bulle : revient en bougeant');
    await p.mouse.move(5, 5);
    check(!(await tipVis()), 'info-bulle : disparaît dès que la souris quitte le graphique');
    // clavier
    await p.focus('#chart'); await p.keyboard.press('ArrowRight');
    check(await tipVis() && (await T(p, '#tip .t-h')).startsWith('Série 1 · Inédites'), 'clavier : flèche droite → série 1 : ' + (await T(p, '#tip .t-h')));
    await p.clock.runFor(2100);
    check(!(await tipVis()), 'clavier : l’info-bulle disparaît aussi au bout de 2 s');
    await p.keyboard.press('ArrowRight');
    check(await tipVis() && (await T(p, '#tip .t-h')).startsWith('Série 2 · Aléatoire'), 'clavier : la position est conservée, flèche droite → série 2 : ' + (await T(p, '#tip .t-h')));
    await p.keyboard.press('Escape');
    check(!(await tipVis()), 'clavier : Échap la masque tout de suite');
    await p.keyboard.press('End');
    check((await T(p, '#tip .t-h')).startsWith('Série 6 · Inédites'), 'clavier : Fin → série 6');
    await p.click('#cm-new');
    check(!(await tipVis()), 'changer de vue masque l’info-bulle');
    const hit2 = await p.$eval('#chart svg rect[fill="transparent"]', (r) => { const b = r.getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; });
    await p.mouse.move(hit2.x + hit2.w * 0.5, hit2.y + hit2.h * 0.5);
    const th2 = await T(p, '#tip .t-h');
    check(/^Série [1-4] · \d/.test(th2) && !/Inédites|Aléatoire/.test(th2), 'info-bulle : en vue Inédites, pas de mention du mode : ' + th2);
    check(await overflow(p), 'graphique : pas de défilement horizontal');
    errorsAll.push(...A.errors); await A.ctx.close();

    // vues vides
    const B = await mk({ init: init({ sessions: ses([['new', 100], ['new', 130]]) }) });
    await B.page.click('#hist-open'); await B.page.click('#tab-chart'); await B.page.click('#cm-rand');
    check(!(await B.page.isVisible('#chart')) && (await T(B.page, '#hc-none')) === 'Aucune série en Aléatoire pour le moment.', 'Aléatoire sans série : message : ' + (await T(B.page, '#hc-none')));
    await B.page.click('#cm-mix');
    check(await B.page.isVisible('#chart') && !(await B.page.isVisible('#hc-none')) && !(await B.page.isVisible('#leg-mix')), 'Mixte avec une seule sorte de séries : pas de légende pleins/creux');
    errorsAll.push(...B.errors); await B.ctx.close();
    const C = await mk({ init: init({ sessions: ses([['rev', 60, { n: 4, r: 3 }], ['fav', 50, { n: 4, r: 2 }]]) }) });
    await C.page.click('#hist-open');
    check((await T(C.page, '#hs-n')) === '0' && (await C.page.$$('#hlist .hrow')).length === 2 && !(await C.page.isVisible('#hempty')), 'historique de révisions seulement : 0 série, 2 lignes dans la liste');
    await C.page.click('#tab-chart');
    check(!(await C.page.isVisible('#chart')) && (await T(C.page, '#hc-none')).startsWith('Termine une série en Inédites ou en Aléatoire pour la voir ici'), 'graphique : message quand il n’y a que de la révision : ' + (await T(C.page, '#hc-none')));
    errorsAll.push(...C.errors); await C.ctx.close();
  }

  /* ====== 2. Moyenne générale en direct ====== */
  {
    const L20 = bank.slice(200, 220), seen = {}, last = {};
    L20.forEach((r) => { seen[idOf(r)] = [1, 0, 20, 1]; last[idOf(r)] = [1, T0]; });
    const A = await mk({ init: init({ seen, last }) }); const p = A.page;
    check((await T(p, '#cu-pct')) === '100,0 %', 'moyenne en direct : 100,0 % au départ : ' + (await T(p, '#cu-pct')));
    await p.click('#m-new');
    const RW = { R: { 1: 0, 2: 0, 3: 0 }, W: { 1: 0, 2: 0, 3: 0 } };
    L20.forEach((r) => { RW.R[r[7]]++; });
    const verd = async () => (await p.$eval('#pavg .v-t', (e) => e.textContent));
    const exp = () => ST.assess(RW.R, RW.W);
    // 1re réponse fausse
    const r1 = await answerOne(p, false); RW.W[r1[7]]++;
    let t1 = await T(p, '#pavg');
    check(await p.isVisible('#pavg') && t1.startsWith('Moyenne générale 95,2 %') && t1.includes('▼ −4,8 points'), 'en direct : une erreur → 95,2 % et ▼ −4,8 points : ' + t1);
    check((await verd()) === verdictOf(exp().pct) && (await p.$eval('#pavg .v-t', (e) => e.className)).includes('t-' + (verdictOf(exp().pct) === 'Sous la moyenne' ? 'bad' : VERD.findIndex((v) => v[1] === verdictOf(exp().pct)) >= 3 ? 'good' : 'warn')), 'en direct : message de niveau « ' + verdictOf(exp().pct) + ' » : ' + (await verd()));
    check((await p.$eval('#pavg span.t-bad', (e) => e.textContent)).startsWith('▼'), 'en direct : la baisse est en rouge');
    await p.click('#next');
    check(!(await p.isVisible('#pavg')), 'en direct : la ligne disparaît avec la question suivante, avant la réponse');
    const r2 = await answerOne(p, true); RW.R[r2[7]]++;
    let t2 = await T(p, '#pavg');
    check(t2.startsWith('Moyenne générale 95,5 %') && t2.includes('▲ +0,3 point') && !t2.includes('points'), 'en direct : une bonne réponse → 95,5 % et ▲ +0,3 point : ' + t2);
    check((await p.$eval('#pavg span.t-good', (e) => e.textContent)).startsWith('▲') && (await verd()) === verdictOf(exp().pct), 'en direct : la hausse est en vert, le message suit : ' + (await verd()));
    await p.click('#next');
    const r3 = await answerOne(p, true); RW.R[r3[7]]++;
    let t3 = await T(p, '#pavg');
    check(t3.startsWith('Moyenne générale 95,7 %') && t3.includes('▲ +0,2 point'), 'en direct : 22 sur 23 → 95,7 % ▲ +0,2 point : ' + t3);
    check(((await T(p, '#live')).includes('Moyenne générale 95,7 %') && (await T(p, '#live')).includes('en hausse de 0,2 point')), 'lecteurs d’écran : la région vocale annonce aussi la moyenne : ' + (await T(p, '#live')));
    await p.click('#next');
    // fin de série : 7 autres questions, 2 fausses en tout sur les 10, la moyenne finale = celle de l’accueil
    const plan = [true, true, false, true, true, true, true];
    for (let n = 0; n < plan.length; n++) { const r = await answerOne(p, plan[n]); (plan[n] ? RW.R : RW.W)[r[7]]++; await p.click('#next'); }
    check(await p.isVisible('#end') && await p.isVisible('#egen'), 'fin de série : la moyenne générale est rappelée sur le résultat');
    const eg = await T(p, '#egen');
    check(eg.startsWith('Moyenne générale 93,3 %'), 'fin de série : 28 sur 30 = 93,3 % : ' + eg);
    check(eg.includes('▼ −') && eg.endsWith(verdictOf(exp().pct)), 'fin de série : variation sur toute la série et message de niveau : ' + eg);
    await p.click('#home2');
    check((await T(p, '#cu-pct')) === '93,3 %' && (await T(p, '#cu-verd')) === verdictOf(exp().pct), 'accueil : même pourcentage et même message : ' + (await T(p, '#cu-pct')) + ' / ' + (await T(p, '#cu-verd')));
    const sS = await store(p);
    check(sS.sessions[sS.sessions.length - 1].g === Math.round(exp().pct), 'la série enregistre le rang de la moyenne générale : ' + sS.sessions[sS.sessions.length - 1].g);
    errorsAll.push(...A.errors); await A.ctx.close();

    // moins de cinq questions : pas de comparaison tant que l’estimation n’existe pas
    const B = await mk(); await B.page.click('#m-new');
    await answerOne(B.page, true);
    const b1 = await T(B.page, '#pavg');
    check(b1.startsWith('Moyenne générale 100,0 %') && b1.includes('encore quelques questions pour la comparer à la moyenne') && !(await B.page.$('#pavg .v-t')), 'dès la 1re réponse : la moyenne, sans message de niveau : ' + b1);
    for (let n = 1; n < 5; n++) { await B.page.click('#next'); await answerOne(B.page, true); }
    check(await B.page.$('#pavg .v-t') !== null, 'à la 5e réponse : le message de niveau apparaît : ' + (await T(B.page, '#pavg')));
    errorsAll.push(...B.errors); await B.ctx.close();

    // le message suit la moyenne : 40 erreurs corrigées une à une en révision
    const F40 = bank.slice(0, 40), s40 = {}, l40 = {}, r40 = {};
    F40.forEach((r) => { s40[idOf(r)] = [0, 1, 0, 0]; l40[idOf(r)] = [0, T0]; r40[idOf(r)] = [0, 1000, 1000]; });
    const C = await mk({ init: init({ seen: s40, last: l40, rev: r40 }) }); const pc = C.page;
    check((await T(pc, '#cu-verd')) === 'Sous la moyenne' && (await T(pc, '#cu-pct')) === '0,0 %', 'départ : 0 % de bonnes réponses, « Sous la moyenne »');
    await pc.click('#m-rev');
    const seq = [], pcts = [];
    for (let n = 0; n < 40; n++) {
      await answerOne(pc, true);
      seq.push(await pc.$eval('#pavg .v-t', (e) => e.textContent)); pcts.push(await T(pc, '#pavg b'));
      await pc.click('#next');
    }
    const ranks = seq.map(rankOf);
    check(ranks.every((x, i) => i === 0 || x >= ranks[i - 1]) && new Set(seq).size >= 4 && seq[0] === 'Sous la moyenne' && ranks[39] >= 5, 'révision de 40 erreurs : le message monte avec la moyenne : ' + [...new Set(seq)].join(' → '));
    check(pcts[0] === 'Moyenne générale 2,5 %' && pcts[39] === 'Moyenne générale 100,0 %' && pcts[19] === 'Moyenne générale 50,0 %', 'révision : 2,5 % → 50,0 % → 100,0 % : ' + pcts[0] + ' | ' + pcts[19] + ' | ' + pcts[39]);
    check(await pc.isVisible('#bil') && (await T(pc, '#bl-gen')).startsWith('Moyenne générale 100,0 %') && (await T(pc, '#bl-gen')).includes('▲ +100,0 points'), 'bilan : la moyenne passe de 0 à 100 % : ' + (await T(pc, '#bl-gen')));
    await pc.click('#bl-home');
    check((await T(pc, '#cu-pct')) === '100,0 %' && (await T(pc, '#cu-verd')) === 'Niveau exceptionnel', 'accueil après la révision : 100,0 %, « Niveau exceptionnel » : ' + (await T(pc, '#cu-verd')));
    errorsAll.push(...C.errors); await C.ctx.close();

    // le défaut signalé : première réponse fausse, mais réussie depuis → plus jamais « un peu sous la moyenne »
    const s2 = {}; bank.slice(0, 40).forEach((r) => { s2[idOf(r)] = [3, 1, 50, 0]; });
    const D = await mk({ init: init({ seen: s2 }) });
    check((await T(D.page, '#cu-verd')) === 'Niveau exceptionnel' && (await D.page.$eval('#cu-me', (e) => e.className)).includes('good'), 'anciennes données (1re réponse fausse, 3 bonnes depuis) : « ' + (await T(D.page, '#cu-verd')) + ' », en vert');
    errorsAll.push(...D.errors); await D.ctx.close();
  }

  /* ====== 2 bis. Le message ne contredit jamais l’écart à la moyenne nationale estimée ====== */
  {
    const byLvl = (l) => bank.filter((r) => r[7] === l);
    const prof = (spec) => {   // spec : [niveau, nombre de justes, nombre de questions]
      const seen = {}, last = {}; let obs = 0, exp = 0, n = 0;
      spec.forEach(([l, ok, tot]) => byLvl(l).slice(0, tot).forEach((r, i) => { const right = i < ok; seen[idOf(r)] = right ? [1, 0, 20, 1] : [0, 1, 0, 0]; last[idOf(r)] = [right ? 1 : 0, T0]; obs += right ? 1 : 0; exp += ST.SUC[l]; n++; }));
      return { seen, last, obs, exp, n };
    };
    for (const [name, spec, want, sub, pctTxt] of [
      ['au-dessus de la moyenne nationale, mais beaucoup de faciles ratées', [[1, 60, 100], [3, 80, 100]], 'Dans la moyenne', 'Mieux que 45 % des gens', '70,0 %'],
      ['à peine sous la moyenne nationale, mais des questions faciles réussies', [[1, 75, 100], [2, 100, 100], [3, 10, 100]], 'Dans la moyenne', 'Mieux que 55 % des gens', '61,7 %'],
    ]) {
      const P = prof(spec);
      const raw = (() => { const R = { 1: 0, 2: 0, 3: 0 }, W = { 1: 0, 2: 0, 3: 0 }; spec.forEach(([l, ok, tot]) => { R[l] += ok; W[l] += tot - ok; }); return ST.assess(R, W).pct; })();
      const D = await mk({ init: init({ seen: P.seen, last: P.last }) });
      const v = await T(D.page, '#cu-verd'), s = await T(D.page, '#cu-sub'), pc = await T(D.page, '#cu-pct');
      check(pc === pctTxt && v === want && s.startsWith(sub) && verdictOf(raw) !== want, `cohérence (${name}) : ${pc} contre ${Math.round(100 * P.exp / P.n)} % attendus → « ${v} » (le modèle seul donnait « ${verdictOf(raw)} ») : ${s.slice(0, 30)}`);
      errorsAll.push(...D.errors); await D.ctx.close();
    }
  }

  /* ====== 3. Fiches « En savoir plus » ====== */
  {
    const A = await mk(); const p = A.page;
    const urls = new Set();
    for (const c of CATS) {
      await openTheme(p, c);
      check(await p.isVisible('#c-learn') && !(await p.isDisabled('#c-learn')) && (await T(p, '#c-learn .m-t')) === 'En savoir plus', `${c} : carte « En savoir plus » sur la page du thème`);
      await p.click('#c-learn');
      const L = learn[c];
      check(await p.isVisible('#lnv') && !(await p.isVisible('#catv')) && (await T(p, '#ln-t')) === c && (await T(p, '#back')) === '‹ ' + c, `${c} : fiche affichée, retour « ‹ ${c} »`);
      check((await T(p, '#ln-i')) === norm(L.intro) && norm(L.intro).length >= 200, `${c} : introduction (${norm(L.intro).length} caractères)`);
      const dates = await p.$$eval('#ln-dates .tl', (r) => r.map((x) => [x.querySelector('b').textContent, x.querySelector('span').textContent]));
      check(dates.length === L.dates.length && dates.length >= 5 && dates.every((d, i) => norm(d[0]) === norm(L.dates[i][0]) && norm(d[1]) === norm(L.dates[i][1])), `${c} : ${dates.length} repères datés`);
      const terms = await p.$$eval('#ln-terms .nt p', (r) => r.map((x) => [x.querySelector('b').textContent, x.textContent]));
      check(terms.length === L.terms.length && terms.length >= 3 && terms.every((t, i) => norm(t[0]) === norm(L.terms[i][0]) && norm(t[1]).includes(norm(L.terms[i][1]).slice(0, 30))), `${c} : ${terms.length} notions clés`);
      const src = await p.$$eval('#ln-src a.src', (r) => r.map((x) => ({ href: x.href, target: x.target, rel: x.rel, name: x.querySelector('.r-name').textContent, title: x.querySelector('.src-t').textContent, sr: x.querySelector('.sr') ? x.querySelector('.sr').textContent : '' })));
      check(src.length === L.sources.length && src.length >= 3 && src.every((s, i) => s.href === L.sources[i][2] && s.target === '_blank' && /noopener/.test(s.rel) && /^https:\/\//.test(s.href) && norm(s.name) === norm(L.sources[i][0]) && /nouvel onglet/.test(s.sr)), `${c} : ${src.length} sources, liens externes sécurisés`);
      src.forEach((s) => urls.add(s.href));
      check((await T(p, '#ln-note')).startsWith('Fiche vérifiée en décembre 2026 d’après ces sources.'), `${c} : mention de vérification : ` + (await T(p, '#ln-note')).slice(0, 60));
      check(await overflow(p), `${c} : pas de défilement horizontal`);
      await p.click('#back');
      check(await p.isVisible('#catv') && (await T(p, '#cv-t')) === c, `${c} : retour à la page du thème`);
      await p.click('#back');
    }
    check(urls.size === CATS.reduce((n, c) => n + learn[c].sources.length, 0), `fiches : ${urls.size} liens, tous différents`);
    errorsAll.push(...A.errors); await A.ctx.close();
    for (const [dark, w] of [[false, 320], [true, 390], [true, 320]]) {
      const B = await mk({ dark, w }); const pb = B.page;
      let ok = true;
      for (const c of ['Histoire', 'Mythologie & religions', 'Cinéma & musique']) {
        await openTheme(pb, c); await pb.click('#c-learn');
        ok = ok && await overflow(pb) && (await pb.$$eval('#lnv *', (es) => es.every((e) => e.getBoundingClientRect().right <= innerWidth + 1)));
        await pb.click('#back'); await pb.click('#back');
      }
      check(ok, `fiches (${dark ? 'sombre' : 'clair'} ${w} px) : rien ne dépasse de l’écran`);
      errorsAll.push(...B.errors); await B.ctx.close();
    }
  }

  /* ====== 4. Banque de questions ====== */
  {
    const A = await mk(); const p = A.page;
    check(await p.isVisible('#bank-open') && (await T(p, '#bank-open .r-name')) === 'Banque de questions', 'accueil : rubrique « Banque de questions »');
    await p.click('#bank-open');
    check(await p.isVisible('#bkv') && !(await p.isVisible('#home')) && (await T(p, '#back')) === '‹ Accueil' && (await T(p, '#bk-t')) === '1 100 questions', 'banque : écran ouvert, 1 100 questions : ' + (await T(p, '#bk-t')));
    const data = await p.evaluate(() => {
      const out = []; let cat = null;
      [...document.querySelectorAll('#bk-list > *')].forEach((k) => {
        if (k.tagName === 'H2') cat = k.textContent.trim();
        else [...k.children].forEach((d) => out.push({ cat, id: d.dataset.id, q: d.querySelector('.rq').textContent, a: d.querySelector('.sans').textContent, l: d.querySelector('.rl').textContent, text: d.textContent, open: d.open }));
      });
      return out;
    });
    check(data.length === 1100 && new Set(data.map((d) => d.id)).size === 1100, 'banque : 1 100 lignes, toutes différentes');
    const cnt = {}; bank.forEach((r) => { cnt[r[0]] = (cnt[r[0]] || 0) + 1; });
    check(CATS.every((c) => data.filter((d) => d.cat === c).length === cnt[c]) && JSON.stringify([...new Set(data.map((d) => d.cat))]) === JSON.stringify(CATS), 'banque : un groupe par thème, dans l’ordre, avec le bon nombre de questions');
    let sorted = true; CATS.forEach((c) => { const ls = data.filter((d) => d.cat === c).map((d) => d.l); const rk = ls.map((l) => ['Facile', 'Moyen', 'Difficile'].indexOf(l)); sorted = sorted && rk.every((x, i) => i === 0 || x >= rk[i - 1]); });
    check(sorted, 'banque : dans chaque thème, du plus facile au plus difficile');
    let wrongShown = 0, mism = 0;
    data.forEach((d) => {
      const r = byQ.get(norm(d.q)); if (!r) { mism++; return; }
      if (norm(d.a) !== norm(r[2]) + ' (bonne réponse)' || d.cat !== r[0] || d.l !== LEVEL[r[7]]) mism++;
      const vis = norm(d.text);
      if ([r[3], r[4], r[5]].some((w) => vis.includes(norm(w)) && !norm(r[1] + ' ' + r[2] + ' ' + LEVEL[r[7]]).includes(norm(w)))) wrongShown++;
    });
    check(mism === 0, 'banque : chaque ligne = bonne question, bonne réponse, bon thème, bon niveau (' + mism + ' écart)');
    check(wrongShown === 0, 'banque : aucune mauvaise proposition affichée (' + wrongShown + ' ligne)');
    check(data.every((d) => !d.open) && (await p.$$('#bk-list .rbody')).length === 0, 'banque : tout est replié au départ, sans illustration chargée');
    // ouvrir une question
    const target = bank.find((r) => r[0] === 'Géographie' && r[8].t === 'map');
    await p.fill('#bk-q', target[1].slice(0, 40)); await p.clock.runFor(300);
    const row = p.locator('#bk-list details.brow:not([hidden])').first();
    await row.locator('summary').click();
    await p.waitForSelector('#bk-list details[open] .rbody');
    const bd = await p.$eval('#bk-list details[open]', (d) => ({ ans: d.querySelector('.bans').textContent, fig: d.querySelector('figure').innerHTML.length, svg: !!d.querySelector('figure svg'), why: d.querySelector('.rx').textContent, star: !!d.querySelector('.star') }));
    check(norm(bd.ans) === 'Réponse : ' + norm(target[2]) && norm(bd.why) === norm(target[6]) && bd.svg && bd.fig > 300 && bd.star, 'banque : ouvrir une question → réponse, carte, explication et étoile : ' + JSON.stringify({ svg: bd.svg, fig: bd.fig }));
    // une seule ouverte à la fois, la carte se redessine
    await p.fill('#bk-q', ''); await p.clock.runFor(300);
    await p.evaluate(() => document.querySelectorAll('#bk-list details[open]').forEach((d) => { d.open = false; }));
    const maps = bank.filter((r) => r[0] === 'Géographie' && r[8].t === 'map').slice(1, 4);
    const opened = [];
    for (const r of maps) {
      await p.fill('#bk-q', r[1].slice(0, 40)); await p.clock.runFor(300);
      await p.locator('#bk-list details.brow:not([hidden]) summary').first().click();
      await p.waitForSelector('#bk-list details[open] figure svg');
      opened.push(await p.$eval('#bk-list details[open] figure', (f) => f.innerHTML.length));
    }
    check(opened.every((n) => n > 300), 'banque : la carte s’affiche à chaque ouverture (' + opened.join(', ') + ' octets)');
    await p.fill('#bk-q', ''); await p.clock.runFor(300);
    const two = p.locator('#bk-list details.brow:not([hidden])');
    await two.nth(0).locator('summary').click(); await two.nth(1).locator('summary').click();
    await p.waitForTimeout(50);
    check((await p.$$('#bk-list details[open]')).length === 1, 'banque : une seule question ouverte à la fois');
    // favoris depuis la banque
    const starId = await p.$eval('#bk-list details[open]', (d) => d.dataset.id);
    await p.click('#bk-list details[open] .star');
    check((await store(p)).fav[starId][0] === 1, 'banque : l’étoile ajoute la question aux favoris');
    // recherche
    const nmatch = (txt, cat, lv) => bank.filter((r) => { const w = flat(txt).split(/\s+/).filter(Boolean), t = flat(r[1] + ' ' + r[2]); return (!cat || r[0] === cat) && (!lv || r[7] === lv) && w.every((x) => t.includes(x)); }).length;
    const vis = () => p.$$eval('#bk-list details.brow:not([hidden])', (d) => d.length);
    for (const q of ['napoléon', 'napoleon', 'roi france', 'PARIS', 'é']) {
      await p.fill('#bk-q', q); await p.clock.runFor(300);
      const v = await vis();
      check(v === nmatch(q) && v > 0 && (await T(p, '#bk-t')) === norm(v.toLocaleString('fr-FR')) + (v > 1 ? ' questions' : ' question'), `recherche « ${q} » : ${v} résultats, ${nmatch(q)} attendus : ` + (await T(p, '#bk-t')));
    }
    await p.fill('#bk-q', 'napoléon'); await p.clock.runFor(300); const n1 = await vis();
    await p.fill('#bk-q', 'napoleon'); await p.clock.runFor(300);
    check((await vis()) === n1, 'recherche : insensible aux accents et à la casse');
    const hiddenHeads = async () => p.$$eval('#bk-list h2.sec', (h) => h.filter((x) => !x.hidden).length);
    check((await hiddenHeads()) <= 12 && (await hiddenHeads()) === new Set(bank.filter((r) => flat(r[1] + ' ' + r[2]).includes('napoleon')).map((r) => r[0])).size, 'recherche : seuls les thèmes qui ont des résultats restent affichés');
    await p.fill('#bk-q', 'zzzzqx'); await p.clock.runFor(300);
    check((await vis()) === 0 && (await T(p, '#bk-t')) === 'Aucune question' && await p.isVisible('#bk-e'), 'recherche sans résultat : « Aucune question » et message');
    await p.fill('#bk-q', ''); await p.clock.runFor(300);
    check((await vis()) === 1100 && !(await p.isVisible('#bk-e')), 'recherche effacée : les 1 100 questions reviennent');
    // filtres
    await p.selectOption('#bk-cat', 'Sport');
    check((await vis()) === cnt.Sport && (await T(p, '#bk-t')) === cnt.Sport + ' questions' && (await hiddenHeads()) === 1, `filtre thème Sport : ${cnt.Sport} questions : ` + (await T(p, '#bk-t')));
    await p.selectOption('#bk-lvl', '3');
    const sp3 = nmatch('', 'Sport', 3);
    check((await vis()) === sp3 && (await p.$$eval('#bk-list details.brow:not([hidden]) .rl', (l) => l.every((x) => x.textContent === 'Difficile'))), `filtre thème + difficulté : ${sp3} questions difficiles de sport`);
    await p.fill('#bk-q', 'jeux'); await p.clock.runFor(300);
    check((await vis()) === nmatch('jeux', 'Sport', 3), 'filtres + recherche combinés : ' + (await vis()) + ' / ' + nmatch('jeux', 'Sport', 3));
    await p.fill('#bk-q', ''); await p.clock.runFor(300); await p.selectOption('#bk-cat', ''); await p.selectOption('#bk-lvl', '');
    check((await vis()) === 1100, 'filtres retirés : 1 100 questions');
    // une question ouverte puis masquée par un filtre se referme
    await p.locator('#bk-list details.brow:not([hidden])').first().locator('summary').click();
    await p.selectOption('#bk-cat', 'Technologie');
    check((await p.$$('#bk-list details[open]')).length === 0, 'filtre : une question ouverte qui disparaît se referme');
    await p.selectOption('#bk-cat', '');
    // réponses masquées
    await p.click('#bk-hide');
    check((await p.$eval('#bk-list', (e) => e.classList.contains('hide'))) && (await p.getAttribute('#bk-hide', 'aria-pressed')) === 'true' && (await p.getAttribute('#bk-show', 'aria-pressed')) === 'false', 'réponses masquées : bouton actif');
    const disp = await p.$eval('#bk-list .sans', (e) => getComputedStyle(e).display);
    check(disp === 'none', 'réponses masquées : les réponses ne sont plus affichées (display: ' + disp + ')');
    await p.locator('#bk-list details.brow:not([hidden])').first().locator('summary').click();
    await p.waitForSelector('#bk-list details[open] .rbody');
    check(await p.isVisible('#bk-list details[open] .bans'), 'réponses masquées : en ouvrant une question, la réponse apparaît avec l’explication');
    await p.click('#bk-show');
    check(!(await p.$eval('#bk-list', (e) => e.classList.contains('hide'))) && (await p.$eval('#bk-list .sans', (e) => getComputedStyle(e).display)) !== 'none', 'réponses visibles : retour à la liste complète');
    // retour
    await p.click('#back');
    check(await p.isVisible('#home') && !(await p.isVisible('#bkv')), 'banque : retour à l’accueil');
    await p.click('#bank-open');
    check((await vis()) === 1100 && (await p.inputValue('#bk-q')) === '', 'banque : rouverte, elle est dans son état d’origine (filtres retirés)');
    check(await overflow(p), 'banque : pas de défilement horizontal');
    errorsAll.push(...A.errors); await A.ctx.close();

    for (const [dark, w] of [[false, 320], [true, 390], [true, 320]]) {
      const B = await mk({ dark, w }); const pb = B.page;
      await pb.click('#bank-open');
      await pb.fill('#bk-q', 'de'); await pb.clock.runFor(300);
      await pb.locator('#bk-list details.brow:not([hidden]) summary').nth(2).click();
      await pb.waitForSelector('#bk-list details[open] .rbody');
      const clipped = await pb.$$eval('#bk-list details.brow:not([hidden]) .rq', (es) => es.slice(0, 80).filter((e) => e.scrollWidth > e.clientWidth + 1).length);
      const outside = await pb.$$eval('#bkv *', (es) => es.filter((e) => (e.tagName === 'svg' || !e.closest('svg')) && e.getBoundingClientRect().width > 0 && e.getBoundingClientRect().right > innerWidth + 1).length);
      check(await overflow(pb) && clipped === 0 && outside === 0, `banque (${dark ? 'sombre' : 'clair'} ${w} px) : rien ne dépasse, aucune question coupée (${clipped} coupée, ${outside} hors écran)`);
      errorsAll.push(...B.errors); await B.ctx.close();
    }
    // temps d’ouverture réel de la banque (1 100 lignes)
    const R = await mk({ realClock: true }); const pr = R.page;
    const ms = await pr.evaluate(async () => { const t = performance.now(); document.getElementById('bank-open').click(); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); return performance.now() - t; });
    check(ms < 1500, 'banque : ouverture en ' + Math.round(ms) + ' ms');
    errorsAll.push(...R.errors); await R.ctx.close();
  }

  check(errorsAll.length === 0, 'aucune erreur JavaScript ni de console : ' + errorsAll.join(' | '));
  await browser.close();
  console.log(failed ? `\n${failed} échec(s) sur ${total}` : `\nTout est bon : ${total} vérifications.`);
  process.exitCode = failed ? 1 : 0;
})();
