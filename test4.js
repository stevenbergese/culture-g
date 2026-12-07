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

  const DAYMS = 86400000;
  const init2 = (o) => `localStorage.setItem('cultureg.v2', JSON.stringify(${JSON.stringify(o)}));`;
  const store = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('cultureg.v2')));
  const nowOf = (page) => page.evaluate(() => Date.now());
  const idOfRow = idOf;
  const dayKeys = (offsets) => `(() => { const d = new Date(); d.setHours(12, 0, 0, 0); const days = {}; for (const [off, n] of ${JSON.stringify(offsets)}) { const x = new Date(d); x.setDate(x.getDate() - off); days[x.getFullYear() + '-' + ('0' + (x.getMonth() + 1)).slice(-2) + '-' + ('0' + x.getDate()).slice(-2)] = n; } localStorage.setItem('cultureg.v2', JSON.stringify({ seen: {}, sessions: [], days })); })();`;
  // joue des questions : decide(rangée, id, n) renvoie { wait, right } ; wait = ms écoulées avant de répondre
  const playWith = async (page, count, decide) => {
    const info = { ids: [], rows: [], right: [] };
    for (let n = 0; n < count; n++) {
      const r = await cur(page); const id = idOf(r);
      const d = (decide && decide(r, id, n)) || {};
      await page.clock.runFor(d.wait == null ? 1500 : d.wait);
      const right = d.right !== false;
      await click(page, right ? r[2] : r[3]);
      info.ids.push(id); info.rows.push(r); info.right.push(right);
      await page.click('#next');
    }
    return info;
  };
  const rerender = (page) => page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  const ff = async (page, ms) => { while (ms > 0) { const s = Math.min(ms, 10 * DAYMS); await page.clock.fastForward(s); ms -= s; } };

  // ---------- 1. Révision continue : toutes les questions à revoir, sans série de dix, puis un bilan ----------
  const A = await mk(); const p = A.page;
  check(await p.isDisabled('#m-rev') && (await p.$('#m-rev-n')) === null, 'révision : carte désactivée au départ, et plus de pastille en doublon');
  check((await T(p, '#m-rev-d')) === 'Les questions ratées reviendront ici, à intervalles espacés', 'révision : texte au départ');
  check((await T(p, '#goal-t')) === 'Aujourd’hui : 0 / 10 questions' && (await T(p, '#fav-n')) === 'Aucun', 'accueil : objectif du jour à 0 / 10 et aucun favori au départ : ' + (await T(p, '#goal-t')));
  await p.click('#m-new');
  check(!(await p.isVisible('#finish')), 'Inédites : pas de bouton « Finir »');
  const plan1 = [true, true, true, false, false, true, true, true, true, false];
  const i1 = await playWith(p, 10, (r, id, n) => ({ right: plan1[n] }));
  check(await p.isVisible('#end') && (await T(p, '#escore')) === '7 / 10', 'série 1 : 7 / 10');
  check(await p.isVisible('#egoal') && (await T(p, '#egoal')) === 'Objectif du jour atteint · 1 jour d’affilée.', 'série 1 : objectif du jour atteint annoncé : ' + (await p.textContent('#egoal')));
  check(await p.isVisible('#ecmp') && !(await p.isVisible('#bil')), 'série 1 : comparaison affichée, pas de bilan de révision');
  const wrong1 = i1.ids.filter((id, n) => !plan1[n]);
  let st = await store(p);
  check(Object.keys(st.rev).length === 3 && wrong1.every((id) => st.rev[id] && st.rev[id][0] === 0 && st.rev[id][1] === st.rev[id][2]), 'les trois erreurs sont en boîte 0, à revoir tout de suite');
  check(Object.values(st.days).reduce((a, b) => a + b, 0) === 10, 'dix réponses comptées pour l’objectif du jour');
  await p.click('#home2');
  check((await T(p, '#goal-t')) === 'Objectif atteint aujourd’hui · 1 jour d’affilée' && (await p.$eval('#goal-bar', (e) => e.style.width)) === '100%', 'accueil : objectif atteint : ' + (await T(p, '#goal-t')));
  check(!(await p.isDisabled('#m-rev')) && (await T(p, '#m-rev-d')) === '3 questions à revoir' && (await p.$('#m-rev-n')) === null, 'accueil : « 3 questions à revoir », sans pastille');
  check(((await T(p, '#m-rev')).match(/\d+/g) || []).join() === '3', 'accueil : le nombre de questions à revoir n’apparaît qu’une seule fois dans la carte');
  await p.click('#m-rev');
  check((await p.textContent('#meta')).startsWith('1 / 3') && await p.isVisible('#finish') && (await T(p, '#finish')) === 'Finir', 'révision : file de 3 questions, bouton « Finir » visible (' + (await p.textContent('#meta')).trim() + ')');
  const iR = await playWith(p, 2);
  const rLast = await cur(p); await p.clock.runFor(1500); await click(p, rLast[2]); iR.ids.push(idOf(rLast));
  check((await T(p, '#next')) === 'Voir le bilan', 'révision : après la dernière question de la file, « Voir le bilan » : ' + (await T(p, '#next')));
  await p.click('#next');
  check(iR.ids.every((id) => wrong1.includes(id)) && new Set(iR.ids).size === 3, 'révision : exactement les trois questions ratées, sans doublon');
  check(await p.isVisible('#bil') && !(await p.isVisible('#end')) && !(await p.isVisible('#finish')) && (await T(p, '#bil .cat')) === 'Bilan de la session', 'révision : écran de bilan, plus de bouton « Finir »');
  check((await T(p, '#bl-score')) === '3 / 3' && (await T(p, '#bl-lead')).startsWith('bonnes réponses · ') && /^\+\d+ points?$/.test(await T(p, '#bl-gain')), 'bilan : score 3 / 3, durée et points : ' + (await T(p, '#bl-lead')) + ' / ' + (await T(p, '#bl-gain')));
  const bg = await T(p, '#bl-gen');
  check(bg.startsWith('Moyenne générale 100,0 %') && bg.includes('▲ +30,0 points'), 'bilan : moyenne générale en direct, de 70 à 100 % : ' + bg);
  check((await T(p, '#bl-ld')) === '3 questions ratées avant et justes maintenant.' && (await p.$$('#bl-learn details')).length === 3, 'bilan « ce que tu as appris » : 3 erreurs devenues justes : ' + (await T(p, '#bl-ld')));
  check(!(await p.isVisible('#bl-imp')) && (await T(p, '#bl-im')) === 'Aucune erreur dans cette session.', 'bilan « à améliorer » : aucune erreur : ' + (await T(p, '#bl-im')));
  check((await T(p, '#bl-rd')) === 'Tout est juste : rien à revoir pour le moment.' && !(await p.isVisible('#bl-redo')), 'bilan « à revoir » : rien');
  check(!(await p.isVisible('#bl-again')) && await p.isVisible('#bl-home'), 'bilan : plus rien à revoir, pas de bouton « Réviser encore »');
  check(await overflow(p), 'bilan : pas de défilement horizontal');
  st = await store(p); const t1 = await nowOf(p);
  check(st.sessions.length === 2 && st.sessions[1].m === 'rev' && st.sessions[1].n === 3 && st.sessions[1].r === 3, 'bilan : la session est enregistrée en mode « rev » : ' + JSON.stringify(st.sessions.map((x) => [x.m, x.n, x.r])));
  check(wrong1.every((id) => st.rev[id][0] === 1 && Math.abs(st.rev[id][1] - (t1 + DAYMS)) < 60000), 'révision : boîte 1, rappel dans un jour');
  await p.click('#bl-home');
  check((await T(p, '#hist-n')) === '1 série', 'accueil : la révision ne compte pas dans les séries');
  check(await p.isDisabled('#m-rev') && (await T(p, '#m-rev-d')) === 'Rien à revoir pour le moment · prochain rappel demain', 'accueil : prochain rappel demain : ' + (await T(p, '#m-rev-d')));

  // ---------- 2. Rappels espacés : 1, 3, 7, 16 puis 35 jours, jusqu’à « acquise » ----------
  const gaps = [1, 3, 7, 16, 35], boxesAfter = [2, 3, 4, 5, 6];
  for (let k = 0; k < gaps.length; k++) {
    await ff(p, gaps[k] * DAYMS - 60000);
    await rerender(p);
    check(await p.isDisabled('#m-rev'), `rappels : rien n’est dû une minute avant l’échéance (${gaps[k]} j)`);
    await ff(p, 120000); await rerender(p);
    check((await T(p, '#m-rev-d')) === '3 questions à revoir', `rappels : les 3 questions sont dues après ${gaps[k]} jour(s)`);
    await p.click('#m-rev'); await playWith(p, 3);
    st = await store(p); const tk = await nowOf(p);
    const ok = wrong1.every((id) => st.rev[id][0] === boxesAfter[k] && (boxesAfter[k] === 6 ? st.rev[id][1] === 0 : Math.abs(st.rev[id][1] - (tk + [0, 1, 3, 7, 16, 35][boxesAfter[k]] * DAYMS)) < 60000));
    check(ok, `rappels : boîte ${boxesAfter[k]} après la révision n° ${k + 2} : ` + JSON.stringify(wrong1.map((id) => st.rev[id][0])));
    if (k < 4) check((await T(p, '#bl-ld')) === '3 bonnes réponses confirmées.' && !(await p.isVisible('#bl-again')), 'rappels : « 3 bonnes réponses confirmées » : ' + (await T(p, '#bl-ld')));
    else check((await T(p, '#bl-ld')) === '3 questions acquises pour de bon : plus de rappel.', 'rappels : à la fin, 3 questions acquises pour de bon : ' + (await T(p, '#bl-ld')));
    await p.click('#bl-home');
    if (k === 0) check((await T(p, '#m-rev-d')).endsWith('prochain rappel dans 3 jours'), 'accueil : prochain rappel dans 3 jours : ' + (await T(p, '#m-rev-d')));
  }
  check(await p.isDisabled('#m-rev') && (await T(p, '#m-rev-d')) === 'Les questions ratées reviendront ici, à intervalles espacés', 'accueil : tout est acquis, la file est vide');
  check((await T(p, '#hist-n')) === '1 série', 'accueil : toujours 1 série après six révisions');
  check(A.errors.length === 0, 'révision : aucune erreur : ' + A.errors.join(' | '));

  // ---------- 3. Cas particuliers : hésitation, revue en avance, nouvelle erreur ----------
  const bx = bank.slice(40, 46); const [qa, qb, qc, qd, qe, qf] = bx.map(idOf);
  const seenOf = {}; bx.forEach((r) => { seenOf[idOf(r)] = [2, 1, 40, 1]; });
  const B = await mk({ init: init2({ seen: seenOf, sessions: [], rev: { [qa]: [3, 1000, 1000], [qb]: [5, 1000, 1000], [qc]: [2, 1000, 1000], [qf]: [0, 1000, 1000] } }) });
  const b = B.page;
  check((await T(b, '#m-rev-d')) === '4 questions à revoir', 'cas particuliers : 4 questions dues au départ');
  await b.click('#m-rev');
  await playWith(b, 4, (r, id) => id === qa ? { wait: 16000 } : id === qb ? {} : id === qc ? { right: false } : { wait: 16000 });
  st = await store(b); const tb = await nowOf(b);
  check(st.rev[qa][0] === 3 && Math.abs(st.rev[qa][1] - (tb + 7 * DAYMS)) < 60000, 'hésitation (juste dans les 5 dernières secondes) : la boîte 3 ne monte pas, rappel dans 7 jours');
  check(st.rev[qb][0] === 6 && st.rev[qb][1] === 0, 'bonne réponse franche en boîte 5 : acquise (boîte 6)');
  check(st.rev[qc][0] === 0 && st.rev[qc][1] === st.rev[qc][2], 'erreur : retour en boîte 0, à revoir tout de suite');
  check(st.rev[qf][0] === 1 && Math.abs(st.rev[qf][1] - (tb + DAYMS)) < 60000, 'hésitation en boîte 0 : passe en boîte 1 (rappel dans un jour)');
  check(await b.isVisible('#bil') && (await T(b, '#bl-score')) === '3 / 4', 'bilan : 3 bonnes réponses sur 4 : ' + (await T(b, '#bl-score')));
  check((await T(b, '#bl-ld')) === '1 question ratée avant et juste maintenant. 1 question acquise pour de bon : plus de rappel. 1 bonne réponse confirmée.', 'bilan « ce que tu as appris » : ' + (await T(b, '#bl-ld')));
  check((await b.$$('#bl-learn details')).length === 1, 'bilan : la question corrigée est listée');
  check(((await T(b, '#bl-im')).match(/2 bonnes réponses données dans les 5 dernières secondes/) || []).length === 1 && (await T(b, '#bl-im')).includes('Du thème le plus fragile au plus solide.'), 'bilan « à améliorer » : thèmes et hésitations : ' + (await T(b, '#bl-im')));
  const impRows = (await b.$$eval('#bl-imp .srow', (r) => r.map((x) => x.textContent))).map(norm);
  check(impRows.length === 1 && impRows[0].includes('75 %') && impRows[0].includes('4 questions'), 'bilan « à améliorer » : le thème de l’erreur, 3 justes sur 4 : ' + JSON.stringify(impRows));
  const redo = await b.$$eval('#bl-redo details', (d) => d.map((x) => ({ open: x.open, t: x.textContent })));
  check(redo.length === 1 && redo[0].open && norm(redo[0].t).includes('Réponse : ') && norm(redo[0].t).includes('Ta réponse : '), 'bilan « à revoir » : l’erreur avec la bonne réponse, la réponse donnée et l’explication, dépliée');
  check((await T(b, '#bl-rd')).startsWith('Elle revient dans ta prochaine révision.'), 'bilan : « Elle revient dans ta prochaine révision. » : ' + (await T(b, '#bl-rd')));
  check(await b.isVisible('#bl-again') && (await T(b, '#bl-again')) === 'Réviser encore · 1 question', 'bouton « Réviser encore · 1 question » : ' + (await T(b, '#bl-again')));
  await b.click('#bl-again');
  check((await b.textContent('#meta')).startsWith('1 / 1') && await b.isVisible('#finish'), 'la question ratée revient immédiatement dans la révision suivante');
  await b.click('#finish');
  check(await b.isVisible('#home') && !(await b.isVisible('#bil')), '« Finir » sans avoir répondu : retour à l’accueil, sans bilan');
  check((await store(b)).sessions.length === 1, '« Finir » sans réponse : aucune session enregistrée en plus');
  // revue en avance via les favoris : une bonne réponse ne change rien, une erreur remet en boîte 0
  const future = (await nowOf(b)) + 10 * DAYMS;
  const C = await mk({ init: init2({ seen: seenOf, sessions: [], rev: { [qd]: [2, future, 5000], [qe]: [4, future, 6000] }, fav: { [qd]: [1, 10], [qe]: [1, 20] } }) });
  const c = C.page;
  check((await T(c, '#fav-n')) === '2 questions' && await c.isDisabled('#m-rev'), 'revue en avance : 2 favoris, rien à revoir aujourd’hui');
  await c.click('#fav-open'); await c.click('#fv-play');
  check(!(await c.isVisible('#finish')), 'Favoris : pas de bouton « Finir »');
  const iF = await playWith(c, 2, (r, id) => id === qe ? { right: false } : {});
  st = await store(c);
  check(JSON.stringify(st.rev[qd]) === JSON.stringify([2, future, 5000]), 'revue en avance : bonne réponse avant l’échéance = sans effet');
  check(st.rev[qe][0] === 0 && st.rev[qe][1] === st.rev[qe][2], 'revue en avance : une erreur remet en boîte 0');
  check((await T(c, '#ecat')) === 'Résultat · Favoris' && !(await c.isVisible('#ecmp')) && (await T(c, '#again')) === 'S’entraîner encore sur mes favoris', 'série de favoris : intitulé, pas de comparaison, bouton');
  await c.click('#home2');
  check((await T(c, '#hist-n')) === 'Aucune série', 'série de favoris de moins de dix questions : pas dans l’historique');
  // anciennes données : les questions seulement ratées sont mises à revoir
  const old = { [qa]: [0, 2, 0, 0], [qb]: [0, 1, 0], [qc]: [1, 1, 30, 0] };
  const D = await mk({ init: init2({ seen: old, sessions: [] }) });
  check((await T(D.page, '#m-rev-d')) === '2 questions à revoir', 'anciennes données : 2 questions jamais réussies à revoir (la 3e a déjà été réussie)');
  check([B, C, D].every((x) => x.errors.length === 0), 'cas particuliers : aucune erreur : ' + B.errors.concat(C.errors, D.errors).join(' | '));
  await Promise.all([B.ctx.close(), C.ctx.close(), D.ctx.close()]);

  // ---------- 3 bis. File longue : pas de série de dix, pas de doublon, « Finir » à tout moment ----------
  const lg = bank.slice(100, 125), lgIds = lg.map(idOf), seenL = {}, revL = {};
  lg.forEach((r) => { seenL[idOf(r)] = [1, 1, 20, 0]; revL[idOf(r)] = [0, 1000, 1000]; });
  const L1 = await mk({ init: init2({ seen: seenL, sessions: [], rev: revL }) }); const l1 = L1.page;
  check((await T(l1, '#m-rev-d')) === '25 questions à revoir', 'file longue : 25 questions à revoir : ' + (await T(l1, '#m-rev-d')));
  await l1.click('#m-rev');
  check((await l1.textContent('#meta')).startsWith('1 / 25') && (await l1.$eval('#track', (e) => e.className)).includes('solid') && await l1.isVisible('#track'), 'file longue : « 1 / 25 », barre de progression pleine : ' + (await l1.textContent('#meta')).trim());
  const iL = await playWith(l1, 24, (r, id, n) => ({ right: n % 5 !== 4 }));
  check((await l1.textContent('#meta')).startsWith('25 / 25') && await l1.isVisible('#game'), 'file longue : après 24 réponses, la 25e question est proposée : ' + (await l1.textContent('#meta')).trim());
  const segs = await l1.$$eval('#track li', (l) => l.map((x) => x.className + ':' + parseFloat(x.style.flex)));
  check(JSON.stringify(segs) === JSON.stringify(['ok:20', 'ko:4', 'rest:1']), 'file longue : barre pleine, 20 justes, 4 fausses, 1 restante : ' + JSON.stringify(segs));
  const rL = await cur(l1); await l1.clock.runFor(1500); await click(l1, rL[2]); iL.ids.push(idOf(rL));
  check(new Set(iL.ids).size === 25 && iL.ids.every((id) => lgIds.includes(id)), 'file longue : les 25 questions, une seule fois chacune, sans série de dix');
  check((await T(l1, '#next')) === 'Voir le bilan', 'file longue : « Voir le bilan » à la dernière');
  await l1.click('#next');
  check(await l1.isVisible('#bil') && (await T(l1, '#bl-score')) === '21 / 25', 'file longue : bilan 21 / 25 : ' + (await T(l1, '#bl-score')));
  check((await l1.$$('#bl-redo details')).length === 4 && (await l1.$$eval('#bl-redo details', (d) => d.every((x) => x.open))) && (await T(l1, '#bl-again')) === 'Réviser encore · 4 questions', 'file longue : 4 erreurs à revoir, dépliées, et « Réviser encore · 4 questions » : ' + (await T(l1, '#bl-again')));
  await l1.click('#bl-again');
  check((await l1.textContent('#meta')).startsWith('1 / 4'), 'file longue : « Réviser encore » repart avec les 4 erreurs');
  await l1.click('#finish');
  check(await l1.isVisible('#home'), 'file longue : « Finir » avant toute réponse ramène à l’accueil');
  // « Finir » au milieu : bilan des questions répondues seulement
  const L2 = await mk({ init: init2({ seen: seenL, sessions: [], rev: revL }) }); const l2 = L2.page;
  await l2.click('#m-rev');
  const iM = await playWith(l2, 7, (r, id, n) => ({ right: n !== 2 && n !== 5, wait: n === 3 ? 16000 : 1500 }));
  await l2.click('#finish');
  check(await l2.isVisible('#bil') && (await T(l2, '#bl-score')) === '5 / 7' && (await T(l2, '#bl-gain')).startsWith('+'), '« Finir » au milieu : bilan des 7 questions répondues, 5 / 7 : ' + (await T(l2, '#bl-score')));
  const sM = await store(l2);
  check(sM.sessions.length === 1 && sM.sessions[0].m === 'rev' && sM.sessions[0].n === 7 && sM.sessions[0].r === 5, '« Finir » : session enregistrée avec 7 questions : ' + JSON.stringify(sM.sessions));
  check((await T(l2, '#bl-again')) === 'Réviser encore · 20 questions', '« Finir » : 18 non vues + 2 erreurs = 20 à revoir : ' + (await T(l2, '#bl-again')));
  check((await T(l2, '#bl-ld')) === '5 questions ratées avant et justes maintenant.', 'bilan : apprentissage : ' + (await T(l2, '#bl-ld')));
  check((await T(l2, '#bl-im')).includes('1 bonne réponse donnée dans les 5 dernières secondes') && (await l2.$$('#bl-imp .srow')).length >= 1, 'bilan : hésitation signalée et thèmes fragiles : ' + (await T(l2, '#bl-im')));
  check((await l2.$$('#bl-redo details')).length === 2 && (await T(l2, '#bl-rd')).startsWith('Elles reviennent dans ta prochaine révision.'), 'bilan : 2 erreurs à revoir : ' + (await T(l2, '#bl-rd')));
  await l2.click('#bl-home');
  check((await T(l2, '#hist-n')) === 'Aucune série' && (await T(l2, '#m-rev-d')) === '20 questions à revoir', 'accueil : la révision n’est pas une série, 20 questions à revoir');
  check([L1, L2].every((x) => x.errors.length === 0), 'file longue : aucune erreur : ' + L1.errors.concat(L2.errors).join(' | '));
  await Promise.all([L1.ctx.close(), L2.ctx.close()]);

  // ---------- 4. Revoir ma série, favoris ----------
  const E = await mk(); const e = E.page;
  await e.click('#m-rand');
  const plan5 = [true, false, true, true, false, true, true, true, false, true];
  // étoile pendant la série : état, clavier, remise à zéro à la question suivante
  const r0 = await cur(e); await e.clock.runFor(1500); await click(e, r0[2]);
  check(await e.isVisible('#star') && (await T(e, '#star')) === 'Ajouter aux favoris' && (await e.getAttribute('#star', 'aria-pressed')) === 'false', 'étoile : « Ajouter aux favoris » après la réponse');
  await e.focus('#star'); await e.keyboard.press('Enter');
  check((await T(e, '#star')) === 'Dans tes favoris' && (await e.getAttribute('#star', 'aria-pressed')) === 'true' && norm((await e.textContent('#q')).trim()) === norm(r0[1]), 'étoile : Entrée sur l’étoile la bascule sans passer à la question suivante');
  await e.click('#next');
  const r1 = await cur(e); await e.clock.runFor(1500); await click(e, r1[3]);
  check((await T(e, '#star')) === 'Ajouter aux favoris', 'étoile : remise à zéro sur la question suivante');
  await e.click('#next');
  await playWith(e, 8, (r, id, n) => ({ right: [true, true, false, true, true, true, false, true][n] }));
  check(await e.isVisible('#end') && (await T(e, '#escore')) === '7 / 10' , 'série 2 : 7 / 10 : ' + (await T(e, '#escore')));
  await e.click('#recap-open');
  check(await e.isVisible('#rcv') && !(await e.isVisible('#end')) && (await T(e, '#back')) === '‹ Résultat', 'récapitulatif : écran ouvert, retour « Résultat »');
  const rows = await e.$$eval('#rc-list details', (d) => d.map((x) => ({ open: x.open, text: x.textContent })));
  check(rows.length === 10, 'récapitulatif : 10 questions');
  const exp2 = [true, false, true, true, true, true, false, true, true, true]; // r0 juste, r1 fausse, puis 8 jouées
  const planAll = [true, false].concat([true, true, false, true, true, true, false, true]);
  check(JSON.stringify(rows.map((x) => x.open)) === JSON.stringify(planAll.map((v) => !v)), 'récapitulatif : seules les erreurs sont dépliées : ' + JSON.stringify(rows.map((x) => x.open)));
  check(norm(rows[0].text).includes(norm(r0[1])) && norm(rows[0].text).includes('Réponse : ' + norm(r0[2])) && !norm(rows[0].text).includes('Ta réponse'), 'récapitulatif : question 1 (juste) : énoncé et bonne réponse, pas de « Ta réponse »');
  check(norm(rows[1].text).includes(norm(r1[1])) && norm(rows[1].text).includes('Réponse : ' + norm(r1[2])) && norm(rows[1].text).includes('Ta réponse : ' + norm(r1[3])), 'récapitulatif : question 2 (fausse) : bonne réponse et réponse donnée');
  check(norm(rows[1].text).includes(norm(r1[6]).slice(0, 40)), 'récapitulatif : l’explication est présente');
  check((await e.$$('#rc-list .star[aria-pressed="true"]')).length === 1, 'récapitulatif : la question mise en favori pendant la série a son étoile active');
  await e.locator('#rc-list details').nth(1).locator('.star').click();
  check((await e.$$('#rc-list .star[aria-pressed="true"]')).length === 2, 'récapitulatif : étoile d’une deuxième question');
  await e.click('#rc-back');
  check(await e.isVisible('#end') && (await T(e, '#escore')) === '7 / 10' && (await T(e, '#back')) === '‹ Accueil', 'récapitulatif : retour au résultat intact');
  await e.click('#recap-open'); await e.click('#back');
  check(await e.isVisible('#end'), 'récapitulatif : le bouton « Résultat » du haut revient aussi au résultat');
  await e.click('#home2');
  check((await T(e, '#fav-n')) === '2 questions', 'accueil : 2 favoris');
  await e.click('#fav-open');
  check(await e.isVisible('#favv') && (await T(e, '#fv-t')) === '2 questions', 'favoris : écran avec 2 questions');
  const frows = await e.$$eval('#fv-list .frow', (d) => d.map((x) => x.textContent));
  check(frows.length === 2 && frows.some((t) => norm(t).includes(norm(r0[1]))) && frows.some((t) => norm(t).includes(norm(r1[1]))) && frows.every((t) => norm(t).includes('Réponse : ')), 'favoris : les deux questions avec leur réponse');
  check((await e.$$('#fv-list .star[aria-pressed="true"]')).length === 2 && await e.isVisible('#fv-play'), 'favoris : étoiles actives et bouton d’entraînement');
  await e.locator('#fv-list .frow').first().locator('.star').click();
  check((await T(e, '#fv-t')) === '1 question' && (await e.$$('#fv-list .frow')).length === 2, 'favoris : retirer une étoile met à jour le compteur sans faire disparaître la ligne');
  await e.locator('#fv-list .frow').first().locator('.star').click();
  check((await T(e, '#fv-t')) === '2 questions', 'favoris : on peut la remettre');
  check(await overflow(e), 'favoris : pas de défilement horizontal');
  await e.click('#fv-play');
  check((await e.textContent('#meta')).startsWith('1 / 2'), 'favoris : série de 2 questions');
  const iFv = await playWith(e, 2);
  check(iFv.ids.every((id) => [idOf(r0), idOf(r1)].includes(id)) && new Set(iFv.ids).size === 2, 'favoris : uniquement les questions en favori');
  await e.click('#again');
  check((await e.textContent('#meta')).startsWith('1 / 2'), 'favoris : « S’entraîner encore » relance une série');
  await e.click('#back'); await e.click('#fav-open'); await e.locator('#fv-list .frow').nth(0).locator('.star').click(); await e.locator('#fv-list .frow').nth(1).locator('.star').click();
  check((await T(e, '#fv-t')) === 'Aucun favori' && !(await e.isVisible('#fv-play')) && (await T(e, '#fv-d')).startsWith('Touche l’étoile'), 'favoris : plus aucun favori, bouton masqué');
  await e.click('#back');
  check((await T(e, '#fav-n')) === 'Aucun', 'accueil : « Aucun » après avoir tout retiré');
  check(E.errors.length === 0, 'favoris et récapitulatif : aucune erreur : ' + E.errors.join(' | '));

  // ---------- 5. Objectif du jour et jours d’affilée ----------
  const F = await mk({ init: dayKeys([[0, 4], [1, 10], [2, 12], [3, 10]]) }); const f = F.page;
  check((await T(f, '#goal-t')) === 'Aujourd’hui : 4 / 10 questions · 3 jours d’affilée' && (await f.$eval('#goal-bar', (x) => x.style.width)) === '40%', 'objectif : 4 / 10 avec 3 jours d’affilée : ' + (await T(f, '#goal-t')));
  await f.click('#m-new'); await playWith(f, 6); await f.click('#back');
  check((await T(f, '#goal-t')) === 'Objectif atteint aujourd’hui · 4 jours d’affilée', 'objectif : atteint avec 6 réponses de plus, 4 jours d’affilée : ' + (await T(f, '#goal-t')));
  await f.clock.fastForward(DAYMS); await rerender(f);
  check((await T(f, '#goal-t')) === 'Aujourd’hui : 0 / 10 questions · 4 jours d’affilée' && (await f.$eval('#goal-bar', (x) => x.style.width)) === '0%', 'objectif : le lendemain, la série reste en vie : ' + (await T(f, '#goal-t')));
  await f.clock.fastForward(DAYMS); await rerender(f);
  check((await T(f, '#goal-t')) === 'Aujourd’hui : 0 / 10 questions', 'objectif : un jour manqué remet les jours d’affilée à zéro : ' + (await T(f, '#goal-t')));
  const G = await mk({ init: dayKeys([[0, 7]]) });
  await G.page.click('#m-rand'); await playWith(G.page, 10);
  check(await G.page.isVisible('#egoal') && (await T(G.page, '#egoal')) === 'Objectif du jour atteint · 1 jour d’affilée.', 'objectif : annoncé à la fin de la série qui l’atteint');
  await G.page.click('#again'); await playWith(G.page, 10);
  check(!(await G.page.isVisible('#egoal')), 'objectif : pas d’annonce quand il était déjà atteint');
  const H = await mk({ init: dayKeys([[2, 10], [3, 10]]) });
  check((await T(H.page, '#goal-t')) === 'Aujourd’hui : 0 / 10 questions', 'objectif : pas de jours d’affilée si hier est manqué');
  check([F, G, H].every((x) => x.errors.length === 0), 'objectif : aucune erreur : ' + F.errors.concat(G.errors, H.errors).join(' | '));
  await Promise.all([F.ctx.close(), G.ctx.close(), H.ctx.close()]);

  // ---------- 6. Synchronisation : révision, favoris, jours ----------
  const ra = idOf(bank[60]), rb = idOf(bank[61]), rc = idOf(bank[62]), rd = idOf(bank[63]);
  const sn = {}; [ra, rb, rc, rd].forEach((id) => { sn[id] = [2, 1, 30, 1]; });
  const localDoc = { seen: sn, sessions: [], rev: { [ra]: [2, 9000, 2000], [rb]: [1, 9000, 1000] }, fav: { [ra]: [1, 500] }, days: { '2026-11-20': 5, '2026-11-21': 12 } };
  const remoteDoc = { v: 3, seen: sn, sessions: [], rev: { [ra]: [1, 7000, 1000], [rb]: [3, 8000, 3000], [rc]: [0, 100, 100] }, fav: { [rd]: [1, 600], [ra]: [0, 400] }, days: { '2026-11-20': 8, '2026-11-22': 3 } };
  const S1 = await mk({ init: init2(localDoc), preload: remoteDoc });
  await S1.page.clock.runFor(3000);
  const m1 = await store(S1.page); const w1 = await S1.page.evaluate(() => window.__writes.length ? window.__writes[window.__writes.length - 1].d : null);
  check(JSON.stringify(m1.rev[ra]) === JSON.stringify([2, 9000, 2000]) && JSON.stringify(m1.rev[rb]) === JSON.stringify([3, 8000, 3000]) && JSON.stringify(m1.rev[rc]) === JSON.stringify([0, 100, 100]), 'synchronisation : révision, la date la plus récente l’emporte : ' + JSON.stringify(m1.rev));
  check(JSON.stringify(m1.fav) === JSON.stringify({ [ra]: [1, 500], [rd]: [1, 600] }), 'synchronisation : favoris fusionnés (le plus récent gagne) : ' + JSON.stringify(m1.fav));
  check(JSON.stringify(m1.days) === JSON.stringify({ '2026-11-20': 8, '2026-11-21': 12, '2026-11-22': 3 }), 'synchronisation : jours, le plus grand nombre gagne : ' + JSON.stringify(m1.days));
  check(!!w1 && w1.v === 3 && JSON.stringify(w1.rev) === JSON.stringify(m1.rev) && JSON.stringify(w1.fav) === JSON.stringify(m1.fav) && JSON.stringify(w1.days) === JSON.stringify(m1.days), 'synchronisation : le document écrit contient la fusion (v3, rev, fav, days)');
  const same = { v: 3, seen: sn, sessions: [], rev: { [ra]: [2, 9000, 2000] }, fav: { [ra]: [1, 500] }, days: { '2026-11-20': 5 } };
  const S2 = await mk({ init: init2(same), preload: same });
  await S2.page.clock.runFor(3000);
  check((await S2.page.evaluate(() => window.__writes.length)) === 0, 'synchronisation : état identique des deux côtés, aucune écriture inutile');
  await S2.page.click('#m-new'); await playWith(S2.page, 1); await S2.page.clock.runFor(1500);
  check((await S2.page.evaluate(() => window.__writes.length)) >= 1, 'synchronisation : une réponse déclenche bien une écriture');
  const S3 = await mk({ preload: { v: 2, seen: {}, sessions: [] } });
  await S3.page.clock.runFor(1000);
  check((await T(S3.page, '#fav-n')) === 'Aucun', 'synchronisation : un ancien document (v2) sans révision ni favoris se charge sans erreur');
  check([S1, S2, S3].every((x) => x.errors.length === 0), 'synchronisation : aucune erreur : ' + S1.errors.concat(S2.errors, S3.errors).join(' | '));

  await browser.close();
  console.log(failed ? `\n${failed} échec(s)` : '\nTout est bon.');
  process.exitCode = failed ? 1 : 0;
})();
