/* V13 : mode hors ligne. Reprise de la synchro à la reconnexion, écran « Hors ligne et sauvegarde » (fichier + code, fusion), fichier autonome hors-ligne.html. */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const dir = __dirname;

const bank = JSON.parse(fs.readFileSync(path.join(dir, 'bank.json'), 'utf8'));
const norm = (s) => String(s).replace(/[  ]/g, ' ');
const byQ = new Map(bank.map((r) => [norm(r[1]), r]));
const hash = (s) => { let h = 5381; for (let n = 0; n < s.length; n++) h = ((h << 5) + h + s.charCodeAt(n)) | 0; return (h >>> 0).toString(36); };
const idOf = (r) => hash(r[1]);
const T0 = Date.UTC(2026, 11, 3, 13, 5);   // jeudi 3 décembre 2026, 14 h 05 à Paris
const ONLINE_URL = process.env.CULTURE_G_ONLINE_URL || 'https://example.org/culture-g-en-ligne';

let failed = 0, total = 0;
const check = (c, m) => { total++; console.log(c ? 'ok   :' : 'ÉCHEC :', m); if (!c) failed++; };

// Page en ligne : le même habillage que l'artefact (page2.html). Fichier hors ligne : ouvert tel quel.
const content = fs.readFileSync(path.join(dir, 'culture-g2.html'), 'utf8');
fs.writeFileSync(path.join(dir, 'page2.html'), '<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">' +
  '<style>:root{color-scheme:light;padding-block:env(safe-area-inset-top,0px) env(safe-area-inset-bottom,0px)}body{margin:0;font:14px system-ui}img{max-width:100%}[hidden]{display:none!important}</style></head><body>' + content + '</body></html>');
const OFFLINE_FILE = path.join(dir, 'hors-ligne.html');
const OFFLINE_HTML = fs.readFileSync(OFFLINE_FILE, 'utf8');

/* Base factice : pannes pilotables (__fail = 'unavailable' | 'other', __hang), compteur d'essais, capacité « downloads » et fetch simulés. */
const fakeClaude = (preload) => `
  window.__writes = []; window.__attempts = 0; window.__fail = null; window.__hang = false; window.__saves = []; window.__dl = 'ok'; window.__fetches = []; window.__fetchMode = 'ok';
  window.__doc = ${JSON.stringify(preload || null)}; window.__ls = [];
  window.claude = { use: async (n) => {
    if (n === 'user') return { id: async () => 'u_test' };
    if (n === 'db') return { doc: (p) => ({ path: p,
      set: async (d) => {
        window.__attempts++;
        if (window.__hang) return new Promise(() => {});
        if (window.__fail === 'unavailable') throw { code: 'unavailable', message: 'down' };
        if (window.__fail === 'other') throw { code: 'invalid_argument', message: 'bad' };
        window.__writes.push({ p, d: JSON.parse(JSON.stringify(d)) }); window.__doc = JSON.parse(JSON.stringify(d)); window.__ls.forEach((f) => f()); },
      onSnapshot: (next) => { const f = () => next({ exists: !!window.__doc, data: () => window.__doc, metadata: { fromCache: !!window.__cacheOnly, hasPendingWrites: false } }); window.__ls.push(f); setTimeout(f, 0); return () => {}; } }) };
    if (n === 'downloads') {
      if (window.__dl === 'null') return null;
      return { save: async (r) => {
        if (window.__dl === 'declined') throw { code: 'declined', message: 'non' };
        if (window.__dl === 'unavailable') throw { code: 'unavailable', message: 'non' };
        const rec = { filename: r.filename, kind: typeof r.data === 'string' ? 'string' : (r.data && r.data.constructor && r.data.constructor.name), size: typeof r.data === 'string' ? r.data.length : r.data.size };
        rec.text = typeof r.data === 'string' ? r.data : await r.data.text();
        window.__saves.push(rec); return { status: 'saved' }; } };
    }
    return null; } };
  window.fetch = async (u) => {
    window.__fetches.push(String(u));
    if (window.__fetchMode === 'fail') throw new TypeError('Failed to fetch');
    if (window.__fetchMode === '404') return new Response('nope', { status: 404 });
    return new Response(new Blob(['<!doctype html><html><body>fichier de test</body></html>'], { type: 'text/html' }), { status: 200 });
  };`;
// Presse-papiers simulé : on lit ce que la page y écrit (ou on le fait échouer)
const fakeClip = (mode) => `
  window.__clip = null;
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { if (${JSON.stringify(mode)} === 'fail') throw new Error('refusé'); window.__clip = t; } } });
  ${mode === 'fail' ? "document.execCommand = () => false;" : ''}`;

(async () => {
  const browser = await chromium.launch();
  const mk = async (o = {}) => {
    const ctx = await browser.newContext({ viewport: { width: o.w || 390, height: o.h || 844 }, colorScheme: o.dark ? 'dark' : 'light', acceptDownloads: true });
    const page = await ctx.newPage();
    const errors = [], external = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !/ERR_FAILED|Failed to load resource/.test(m.text())) errors.push(m.text()); });
    await page.route('**/*', (r) => { if (r.request().url().startsWith('file:')) return r.continue(); external.push(r.request().url()); return r.abort(); });
    if (o.init) await page.addInitScript(o.init);
    if (o.online !== false && !o.offlineFile) await page.addInitScript(fakeClaude(o.preload));
    if (o.clip !== false) await page.addInitScript(fakeClip(o.clip || 'ok'));
    if (o.offline) await ctx.setOffline(true);
    await page.clock.install({ time: o.time || T0 });
    await page.goto('file://' + (o.offlineFile ? OFFLINE_FILE : path.join(dir, 'page2.html')));
    await page.clock.runFor(300);
    return { page, ctx, errors, external };
  };
  const T = async (page, sel) => norm((await page.textContent(sel)).trim());
  const vis = (page, sel) => page.isVisible(sel);
  const LS = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('cultureg.v2')));
  const META = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('cultureg.meta')));
  const overflow = async (page) => (await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0;
  const curQ = async (page) => byQ.get(norm((await page.textContent('#q')).trim()));
  const answerOne = async (page, right) => {
    const r = await curQ(page);
    await page.clock.runFor(1500);
    const i = await page.$$eval('.choice', (bs, v) => bs.findIndex((b) => b.dataset.v === v), right ? r[2] : r[3]);
    await page.locator('.choice').nth(i).click();
    await page.clock.runFor(400);
    return r;
  };
  const play = async (page, n, ok = true) => { await page.click('#m-new'); await page.clock.runFor(100); const rows = []; for (let k = 0; k < n; k++) { rows.push(await answerOne(page, ok)); if (k < n - 1) { await page.click('#next'); await page.clock.runFor(100); } } return rows; };
  const goHome = async (page) => { await page.evaluate(() => { const b = document.getElementById('back'); if (!b.hidden) b.click(); }); await page.clock.runFor(100); };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const errs = [];
  const done = (...xs) => xs.forEach((x) => errs.push(...x.errors));

  /* ====== 1. Fichier autonome : démarre sans réseau ni base, garde la progression ====== */
  console.log('\n--- 1. Fichier hors ligne ---');
  {
    const A = await mk({ offlineFile: true });
    const { page } = A;
    check(!/__[A-Z_]+__/.test(OFFLINE_HTML.replace(/<script>[\s\S]*?<\/script>/g, (s) => s.replace(/"(?:[^"\\]|\\.)*"/g, '""'))), 'fichier hors ligne : aucun marqueur de fabrication oublié');
    check(A.errors.length === 0, 'fichier hors ligne : aucune erreur au chargement : ' + A.errors.join(' | '));
    check(/^<!doctype html>/i.test(OFFLINE_HTML) && /<title>Culture G \(hors ligne\)<\/title>/.test(OFFLINE_HTML), 'fichier hors ligne : document complet, titre « Culture G (hors ligne) »');
    check(!/fonts\.(googleapis|gstatic)/.test(OFFLINE_HTML), 'fichier hors ligne : aucune ressource externe (polices)');
    check(A.external.length === 0, 'fichier hors ligne : aucune requête réseau au démarrage : ' + A.external.join(', '));
    check(await page.evaluate(() => typeof window.claude === 'undefined'), 'fichier hors ligne : pas de capacités de l’artefact (window.claude absent)');
    check((await T(page, '#sync')) === 'Version hors ligne : progression gardée sur cet appareil. Pas encore de sauvegarde dans un fichier.', 'accueil : état « Version hors ligne… » : « ' + (await T(page, '#sync')) + ' »');
    check(await page.$eval('#sync', (e) => !e.classList.contains('t-bad')), 'accueil : message neutre (le stockage fonctionne)');
    check((await T(page, '#sv-open .r-name')) === 'Hors ligne et sauvegarde' && (await page.$eval('#sv-open .emo svg', (s) => !!s)), 'accueil : la ligne « Hors ligne et sauvegarde » avec son pictogramme');
    // jouer, recharger : la progression reste sur l'appareil
    const rows = await play(page, 3, true);
    const st = await LS(page);
    check(rows.every((r) => st.seen[idOf(r)] && st.seen[idOf(r)][0] === 1), 'jeu hors ligne : trois bonnes réponses enregistrées sur l’appareil');
    await page.reload(); await page.clock.runFor(300);
    const st2 = await LS(page);
    check(JSON.stringify(st2.seen) === JSON.stringify(st.seen) && st2.sessions.length === st.sessions.length, 'rechargement : la progression est toujours là');
    check(A.external.length === 0, 'après avoir joué : toujours aucune requête réseau');
    // écran dédié
    await goHome(page);
    await page.click('#sv-open'); await page.clock.runFor(100);
    check(await vis(page, '#svv') && !(await vis(page, '#home')), 'l’écran « Hors ligne et sauvegarde » s’ouvre');
    check((await T(page, '#sv-t')) === 'Version hors ligne' && (await T(page, '#sv-d')).startsWith('Tout fonctionne sans connexion'), 'écran : état « Version hors ligne » : « ' + (await T(page, '#sv-d')) + ' »');
    check(!(await vis(page, '#sv-app-on')) && (await vis(page, '#sv-app-off')) && !(await vis(page, '#sv-get')), 'écran : pas de téléchargement du fichier, seulement « Nouvelles questions »');
    check((await page.getAttribute('#sv-link', 'href')) === ONLINE_URL && (await page.getAttribute('#sv-link', 'target')) === '_blank' && (await page.getAttribute('#sv-link', 'rel')) === 'noopener', 'écran : lien « Ouvrir la version en ligne » (nouvel onglet)');
    check((await T(page, '#sv-ver')).startsWith('Version du ') && /1\s?100 questions\.$/.test(await T(page, '#sv-ver')), 'écran : date de version et nombre de questions : « ' + (await T(page, '#sv-ver')) + ' »');
    check((await T(page, '#sv-last')) === 'Pas encore de sauvegarde sur cet appareil.', 'écran : « Pas encore de sauvegarde »');
    check(!(await vis(page, '#sv-warn')), 'écran : pas d’avertissement de stockage');
    check(await page.$eval('#sv-import', (b) => b.disabled), 'écran : « Importer le code » désactivé tant que rien n’est collé');
    check(await overflow(page), 'écran : aucun débordement horizontal (390 px)');
    check((await page.$eval('#back', (b) => b.textContent)) === '‹ Accueil', 'écran : bouton retour « ‹ Accueil »');
    await page.click('#back'); await page.clock.runFor(100);
    check(await vis(page, '#home') && !(await vis(page, '#svv')), 'retour à l’accueil');
    done(A); await A.ctx.close();
  }

  /* ====== 2. Page en ligne : réseau coupé, reprise, pannes de la base ====== */
  console.log('\n--- 2. Page en ligne : hors connexion et reprise ---');
  {
    const O = await mk();
    const { page, ctx } = O;
    check((await T(page, '#sync')) === 'Progression synchronisée entre tes appareils.', 'en ligne : « synchronisée entre tes appareils »');
    await ctx.setOffline(true); await page.clock.runFor(200);
    check((await T(page, '#sync')).startsWith('Hors connexion : ta progression est gardée sur cet appareil'), 'réseau coupé : « ' + (await T(page, '#sync')) + ' »');
    const a0 = await page.evaluate(() => window.__attempts);
    const rows = await play(page, 2, true);
    await page.clock.runFor(8000);
    const stOff = await LS(page);
    check(rows.every((r) => stOff.seen[idOf(r)]), 'hors connexion : les réponses sont gardées sur l’appareil');
    check((await page.evaluate(() => window.__attempts)) === a0, 'hors connexion : aucune écriture tentée pendant 8 s (' + a0 + ' essai avant et après)');
    check((await T(page, '#sync')).startsWith('Hors connexion'), 'hors connexion : l’état ne repasse pas à « synchronisée » en jouant');
    await goHome(page);
    await page.click('#sv-open'); await page.clock.runFor(100);
    check((await T(page, '#sv-t')) === 'Hors connexion' && (await page.$eval('#sv-t', (e) => e.classList.contains('t-warn'))), 'écran : « Hors connexion » en ambre');
    check((await T(page, '#sv-d')) === 'Ta progression est gardée sur cet appareil et sera envoyée dès le retour du réseau.', 'écran : explication de l’attente, sans répéter le titre : « ' + (await T(page, '#sv-d')) + ' »');
    check((await vis(page, '#sv-app-on')) && (await vis(page, '#sv-get')) && !(await vis(page, '#sv-app-off')) && !(await vis(page, '#sv-link')), 'écran en ligne : bouton « Télécharger la version hors ligne »');
    await ctx.setOffline(false); await page.clock.runFor(1500);
    const wr = await page.evaluate(() => window.__writes);
    check(wr.length === 1 && rows.every((r) => wr[0].d.seen[idOf(r)]) && wr[0].d.v === 3, 'réseau revenu : un seul envoi, avec les deux réponses jouées hors connexion (' + wr.length + ' écriture)');
    check((await T(page, '#sv-t')) === 'Synchronisé' && (await page.$eval('#sv-t', (e) => e.classList.contains('t-good'))) && (await T(page, '#sync')) === 'Progression synchronisée entre tes appareils.', 'réseau revenu : « Synchronisé » en vert');
    done(O); await ctx.close();
  }
  {   // Démarrage sans réseau : la base ne répond que depuis le cache
    const O = await mk({ init: 'window.__cacheOnly = true;', offline: true });
    const { page, ctx } = O;
    await ctx.setOffline(true); await page.reload(); await page.clock.runFor(500);
    check((await T(page, '#sync')).startsWith('Hors connexion'), 'démarrage sans réseau : « ' + (await T(page, '#sync')) + ' »');
    const rows = await play(page, 1, true);
    await page.clock.runFor(3000);
    check((await page.evaluate(() => window.__writes.length)) === 0 && !!(await LS(page)).seen[idOf(rows[0])], 'démarrage sans réseau : on joue, rien n’est envoyé, tout est sur l’appareil');
    await page.evaluate(() => { window.__cacheOnly = false; });
    await ctx.setOffline(false); await page.clock.runFor(1500);
    const wr = await page.evaluate(() => window.__writes);
    check(wr.length === 1 && !!wr[0].d.seen[idOf(rows[0])], 'retour du réseau : la partie jouée hors connexion part vers la base');
    check((await T(page, '#sync')) === 'Progression synchronisée entre tes appareils.', 'retour du réseau : « synchronisée »');
    done(O); await ctx.close();
  }
  {   // Panne de la base alors que le réseau est là : essais espacés, jamais en boucle, puis reprise
    const O = await mk();
    const { page } = O;
    await page.evaluate(() => { window.__fail = 'unavailable'; });
    const rows = await play(page, 1, true);
    await page.clock.runFor(10000);
    const a10 = await page.evaluate(() => window.__attempts);
    check(a10 >= 2 && a10 <= 4, 'base indisponible : ' + a10 + ' essais en 10 s (espacés, 2 à 4 attendus)');
    await page.clock.runFor(50000);
    const a60 = await page.evaluate(() => window.__attempts);
    check(a60 <= 6, 'base indisponible : ' + a60 + ' essais en 60 s (6 au plus, au lieu d’un toutes les 0,8 s)');
    check((await T(page, '#sync')).startsWith('Hors connexion'), 'base indisponible : l’état le dit : « ' + (await T(page, '#sync')) + ' »');
    check(!!(await LS(page)).seen[idOf(rows[0])], 'base indisponible : la réponse est gardée sur l’appareil');
    await page.evaluate(() => { window.__fail = null; });
    await page.clock.runFor(70000);
    const wr = await page.evaluate(() => window.__writes);
    check(wr.length >= 1 && !!wr[wr.length - 1].d.seen[idOf(rows[0])], 'la base revient : l’envoi passe tout seul au prochain essai');
    check((await T(page, '#sync')) === 'Progression synchronisée entre tes appareils.', 'la base revient : « synchronisée »');
    done(O); await O.ctx.close();
  }
  {   // L'événement « online » relance tout de suite, sans attendre la fin du délai
    const O = await mk();
    const { page } = O;
    await page.evaluate(() => { window.__fail = 'unavailable'; });
    const rows = await play(page, 1, true);
    await page.clock.runFor(20000);
    const before = await page.evaluate(() => window.__attempts);
    await page.evaluate(() => { window.__fail = null; window.dispatchEvent(new Event('online')); });
    await page.clock.runFor(1000);
    const wr = await page.evaluate(() => window.__writes);
    check(wr.length === 1 && !!wr[0].d.seen[idOf(rows[0])] && before >= 3, 'événement « online » : envoi immédiat après ' + before + ' échecs, sans attendre le prochain délai');
    done(O); await O.ctx.close();
  }
  {   // Une écriture qui ne répond jamais est abandonnée au bout de 45 s, puis reprise
    const O = await mk();
    const { page } = O;
    await page.evaluate(() => { window.__hang = true; });
    const rows = await play(page, 1, true);
    await page.clock.runFor(60000);
    check((await page.evaluate(() => window.__attempts)) === 2 && (await T(page, '#sync')).startsWith('Hors connexion'), 'écriture sans réponse : abandonnée après 45 s, un second essai est lancé, état « Hors connexion »');
    await page.evaluate(() => { window.__hang = false; });
    await page.clock.runFor(70000);
    const wr = await page.evaluate(() => window.__writes);
    check(wr.length >= 1 && !!wr[wr.length - 1].d.seen[idOf(rows[0])] && (await T(page, '#sync')) === 'Progression synchronisée entre tes appareils.', 'écriture sans réponse : la reprise aboutit');
    done(O); await O.ctx.close();
  }
  {   // Une erreur définitive (autre que « unavailable ») coupe la synchro sans boucler
    const O = await mk();
    const { page } = O;
    await page.evaluate(() => { window.__fail = 'other'; });
    await play(page, 1, true);
    await page.clock.runFor(40000);
    check((await page.evaluate(() => window.__attempts)) === 1 && (await T(page, '#sync')) === 'Progression gardée sur cet appareil seulement.', 'erreur définitive : un seul essai, retour à « gardée sur cet appareil seulement »');
    done(O); await O.ctx.close();
  }

  /* ====== 3. Sauvegarde et fusion : fichier, code, cas limites ====== */
  console.log('\n--- 3. Export, import et fusion ---');
  const HM = (t) => { const d = new Date(t); return d.getHours() + ' h ' + String(d.getMinutes()).padStart(2, '0'); };
  const sess = (i, t, r) => ({ i, t, m: 'new', c: '', n: 10, r, p: r * 20, a: 130, e: 6.6, g: 52 });
  const seedA = { seen: {}, last: {}, rev: {}, fav: {}, days: { '2026-12-01': 12, '2026-12-02': 4 }, sessions: [sess('a1', T0 - 2 * 86400000, 7), sess('a2', T0 - 86400000, 6)] };
  bank.slice(0, 40).forEach((r, n) => {
    const id = idOf(r), ok = n % 3 !== 0;
    seedA.seen[id] = ok ? [1, 0, 12, 1] : [0, 1, 0, 0]; seedA.last[id] = [ok ? 1 : 0, T0 - (60 - n) * 3600000];
    if (!ok) seedA.rev[id] = [0, T0 - 1e6, T0 - 1e6];
  });
  seedA.fav[idOf(bank[1])] = [1, T0 - 5000]; seedA.fav[idOf(bank[2])] = [0, T0 - 4000];
  const seedB = { seen: {}, last: {}, rev: {}, fav: {}, days: { '2026-12-02': 9, '2026-12-03': 2 }, sessions: [sess('b1', T0 - 3600000, 5), sess('a2', T0 - 86400000, 6)] };
  bank.slice(0, 10).forEach((r, n) => { const id = idOf(r); seedB.seen[id] = [2, 0, 24, 1]; seedB.last[id] = [1, T0 - 1000]; });
  bank.slice(40, 50).forEach((r) => { const id = idOf(r); seedB.seen[id] = [1, 1, 12, 0]; seedB.last[id] = [1, T0 - 7200000]; });
  const initDoc = (d) => `localStorage.setItem('cultureg.v2', ${JSON.stringify(JSON.stringify(d))});`;
  const stripSessions = (st) => sortKeys({ seen: st.seen, rev: st.rev, fav: st.fav, last: st.last, days: st.days, sess: st.sessions.map((s) => s.i).sort() });
  const sameState = (x, y) => JSON.stringify(stripSessions(x)) === JSON.stringify(stripSessions(y));
  const sortKeys = (o) => JSON.parse(JSON.stringify(o, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.keys(v).sort().reduce((a, c) => { a[c] = v[c]; return a; }, {}) : v)));
  const tmp = path.join(dir, 'off', 'tmp8'); fs.mkdirSync(tmp, { recursive: true });
  let fileA = null, codeA = null, afterB = null;
  {   // A (fichier hors ligne) : enregistrer un fichier
    const A = await mk({ offlineFile: true, init: initDoc(seedA) });
    const { page } = A;
    await page.click('#sv-open'); await page.clock.runFor(100);
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#sv-save')]);
    check(dl.suggestedFilename() === 'culture-g-sauvegarde-2026-12-03.json', 'fichier : nom proposé ' + dl.suggestedFilename());
    fileA = path.join(tmp, 'sauvegarde-A.json'); await dl.saveAs(fileA);
    const j = JSON.parse(fs.readFileSync(fileA, 'utf8'));
    check(j.app === 'culture-g' && j.format === 1 && j.source === 'hors-ligne' && /^\d{4}-\d{2}-\d{2}$/.test(j.build) && /^2026-12-03T13:0\d:/.test(j.exported), 'fichier : en-tête (app, format 1, source hors-ligne, build, date) : ' + [j.app, j.format, j.source, j.build, j.exported].join(' · '));
    check(j.data.v === 3 && JSON.stringify(sortKeys(j.data.seen)) === JSON.stringify(sortKeys(seedA.seen)) && j.data.sessions.length === 2 && JSON.stringify(sortKeys(j.data.fav)) === JSON.stringify(sortKeys(seedA.fav)), 'fichier : tout le document de progression (v3, 40 questions, 2 séries, favoris)');
    check((await T(page, '#sv-m1')).startsWith('Téléchargement lancé : « culture-g-sauvegarde-2026-12-03.json »'), 'fichier : message « ' + (await T(page, '#sv-m1')) + ' »');
    const m = await META(page);
    check(m && Math.abs(m.exp - T0) < 5000, 'fichier : date de sauvegarde retenue sur l’appareil');
    check((await T(page, '#sv-last')) === 'Dernière sauvegarde : aujourd’hui à ' + HM(T0) + '.', 'écran : « ' + (await T(page, '#sv-last')) + ' »');
    check((await T(page, '#sync')) === 'Version hors ligne : progression gardée sur cet appareil. Dernière sauvegarde aujourd’hui à ' + HM(T0) + '.', 'accueil : « ' + (await T(page, '#sync')) + ' »');
    // copier le code
    await page.click('#sv-copy'); await page.clock.runFor(50);
    await page.waitForFunction(() => window.__clip !== null, null, { timeout: 5000 });
    codeA = await page.evaluate(() => window.__clip);
    check(/^CG1:[A-Za-z0-9_-]+$/.test(codeA) && codeA.length < JSON.stringify(j).length, 'code : « CG1: » compressé, plus court que le fichier (' + codeA.length + ' contre ' + JSON.stringify(j).length + ' caractères)');
    check((await T(page, '#sv-m1')) === 'Code copié (' + Math.max(1, Math.round(codeA.length / 1000)) + ' Ko). Colle-le dans l’autre version, dans « Restaurer ou fusionner ».' && !(await vis(page, '#sv-out')), 'code : « Code copié » avec la taille, sans afficher le champ de secours (hors artefact) : « ' + (await T(page, '#sv-m1')) + ' »');
    done(A); await A.ctx.close();
  }
  {   // B (fichier hors ligne, autre appareil) : fusion par fichier
    const B = await mk({ offlineFile: true, init: initDoc(seedB) });
    const { page } = B;
    await page.click('#sv-open'); await page.clock.runFor(100);
    await page.setInputFiles('#sv-file', fileA); await page.waitForFunction(() => !document.getElementById('sv-m2').hidden, null, { timeout: 5000 });
    const msg = await T(page, '#sv-m2');
    check(msg === 'Fusion terminée : +30 questions vues, +2 séries, +1 favori, +600 points.' || /^Fusion terminée : \+30 questions vues, \+1 série, /.test(msg) || /^Fusion terminée : \+30 questions vues/.test(msg), 'fusion par fichier : « ' + msg + ' »');
    afterB = await LS(page);
    check(Object.keys(afterB.seen).length === 50, 'fusion : union des questions vues (40 + 10 − 10 communes = 50) : ' + Object.keys(afterB.seen).length);
    const id0 = idOf(bank[0]), id3 = idOf(bank[3]);
    check(JSON.stringify(afterB.seen[id0]) === JSON.stringify([2, 1, 24, 1]), 'fusion : le plus grand compte pour chaque question commune : ' + JSON.stringify(afterB.seen[id0]));
    check(JSON.stringify(afterB.last[id0]) === JSON.stringify([1, T0 - 1000]) && JSON.stringify(afterB.last[idOf(bank[12])]) === JSON.stringify(seedA.last[idOf(bank[12])]), 'fusion : la réponse la plus récente l’emporte, les autres viennent de A');
    check(afterB.sessions.map((s) => s.i).sort().join() === 'a1,a2,b1', 'fusion : séries réunies sans doublon (a1, a2, b1)');
    check(JSON.stringify(sortKeys(afterB.days)) === JSON.stringify({ '2026-12-01': 12, '2026-12-02': 9, '2026-12-03': 2 }), 'fusion : jours, le plus grand nombre gagne : ' + JSON.stringify(sortKeys(afterB.days)));
    check(JSON.stringify(afterB.fav[idOf(bank[1])]) === JSON.stringify([1, T0 - 5000]) && JSON.stringify(afterB.rev[id3]) === JSON.stringify(seedA.rev[id3]), 'fusion : favoris et révision de A repris');
    const m2 = await META(page);
    check(m2 && m2.imp > 0 && !(await vis(page, '#sv-out')), 'fusion : date d’importation retenue');
    // idempotence : importer deux fois ne change rien
    await page.setInputFiles('#sv-file', fileA); await page.waitForTimeout(300); await page.clock.runFor(50);
    check((await T(page, '#sv-m2')) === 'Rien de nouveau : cette sauvegarde est déjà incluse dans tes données.', 'second import du même fichier : « ' + (await T(page, '#sv-m2')) + ' »');
    check(sameState(afterB, await LS(page)), 'second import : aucune donnée modifiée');
    // la fusion est commutative : exporter B puis l'importer dans A donne le même état que A puis B
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#sv-save')]);
    const fileB = path.join(tmp, 'sauvegarde-B.json'); await dl.saveAs(fileB);
    done(B); await B.ctx.close();
    const A2 = await mk({ offlineFile: true, init: initDoc(seedA) });
    await A2.page.click('#sv-open'); await A2.page.clock.runFor(100);
    await A2.page.setInputFiles('#sv-file', fileB); await A2.page.waitForFunction(() => !document.getElementById('sv-m2').hidden, null, { timeout: 5000 });
    check(sameState(afterB, await LS(A2.page)), 'commutativité : A+B et B+A donnent exactement le même état');
    // une sauvegarde plus ancienne n'écrase rien
    const stale = JSON.stringify({ app: 'culture-g', format: 1, data: { v: 3, seen: { [idOf(bank[0])]: [0, 0, 0] }, last: { [idOf(bank[0])]: [0, 1000] }, days: { '2026-12-03': 1 }, sessions: [] } });
    fs.writeFileSync(path.join(tmp, 'ancienne.json'), stale);
    const before = await LS(A2.page);
    await A2.page.setInputFiles('#sv-file', path.join(tmp, 'ancienne.json')); await A2.page.waitForTimeout(300); await A2.page.clock.runFor(50);
    check(sameState(before, await LS(A2.page)) && (await T(A2.page, '#sv-m2')).startsWith('Rien de nouveau'), 'sauvegarde ancienne : rien n’est écrasé');
    done(A2); await A2.ctx.close();
  }
  {   // B2 : fusion par code collé, même résultat qu'avec le fichier
    const B = await mk({ offlineFile: true, init: initDoc(seedB) });
    const { page } = B;
    await page.click('#sv-open'); await page.clock.runFor(100);
    await page.fill('#sv-code', codeA);
    check(!(await page.$eval('#sv-import', (b) => b.disabled)), 'code collé : le bouton « Importer le code » s’active');
    await page.click('#sv-import'); await page.waitForFunction(() => !document.getElementById('sv-m2').hidden, null, { timeout: 5000 });
    const st = await LS(page);
    check(sameState(afterB, st), 'fusion par code : exactement le même état qu’avec le fichier');
    check((await page.inputValue('#sv-code')) === '' && (await page.$eval('#sv-import', (b) => b.disabled)), 'fusion par code : le champ est vidé');
    // retours à la ligne et espaces ajoutés par une messagerie
    const wrapped = codeA.replace(/(.{60})/g, '$1\n  ');
    await page.fill('#sv-code', wrapped); await page.click('#sv-import'); await page.waitForTimeout(300); await page.clock.runFor(50);
    check((await T(page, '#sv-m2')).startsWith('Rien de nouveau'), 'code coupé en lignes par une messagerie : accepté');
    done(B); await B.ctx.close();
  }
  {   // Entrées invalides : message clair, état intact
    const B = await mk({ offlineFile: true, init: initDoc(seedB) });
    const { page } = B;
    await page.click('#sv-open'); await page.clock.runFor(100);
    const base = await LS(page);
    const tryCode = async (txt) => { await page.fill('#sv-code', txt); await page.click('#sv-import'); await page.waitForFunction(() => !document.getElementById('sv-m2').hidden, null, { timeout: 5000 }); const t = await T(page, '#sv-m2'), bad = await page.$eval('#sv-m2', (e) => e.classList.contains('t-bad')); return { t, bad }; };
    let r = await tryCode('bonjour'); check(r.t === 'Ce texte n’est pas une sauvegarde de Culture G (il commence par « bonjour »). Un code valide commence par « CG1: ».' && r.bad, 'texte quelconque : « ' + r.t + ' »');
    r = await tryCode('CG1:AAAA'); check(r.t.startsWith('Ce code n’est pas valide.') && r.bad, 'code invalide : « ' + r.t + ' »');
    r = await tryCode(codeA.slice(0, Math.floor(codeA.length / 2))); check(r.t.startsWith('Ce code n’est pas valide.') && r.t.endsWith('Code reçu : ' + Math.max(1, Math.round(Math.floor(codeA.length / 2) / 1000)) + ' Ko.') && r.bad, 'code tronqué : taille reçue indiquée : « ' + r.t + ' »');
    r = await tryCode('CG1:' + '!!!'); check(r.t.startsWith('Ce texte n’est pas') || r.t.startsWith('Ce code n’est pas valide'), 'code avec caractères interdits : « ' + r.t + ' »');
    r = await tryCode('{"app":"autre-appli","data":{"seen":{}}}'); check(r.t === 'Ce fichier n’est pas une sauvegarde de Culture G.' && r.bad, 'sauvegarde d’une autre appli : « ' + r.t + ' »');
    r = await tryCode('{"app":"culture-g","format":1,"data":{"seen":[]}}'); check(r.t === 'Cette sauvegarde est incomplète ou illisible.' && r.bad, 'questions vues au mauvais format : « ' + r.t + ' »');
    r = await tryCode('[1,2,3]'); check(r.t === 'Ce texte n’est pas une sauvegarde de Culture G (il commence par « [1,2,3] »). Un code valide commence par « CG1: ».', 'tableau JSON : « ' + r.t + ' »');
    r = await tryCode('{"seen":{"zz":[1,0,5]}}'); check(r.t.startsWith('Fusion terminée : +1 question vue') && !r.bad, 'simple document de progression (sans en-tête) : accepté : « ' + r.t + ' »');
    check(sameState(Object.assign({}, base, { seen: Object.assign({ zz: [1, 0, 5] }, base.seen) }), await LS(page)) || (await LS(page)).seen.zz, 'entrées invalides : seul le document valide a été fusionné');
    // fichier non JSON, vide et énorme
    fs.writeFileSync(path.join(tmp, 'photo.json'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]));
    await page.setInputFiles('#sv-file', path.join(tmp, 'photo.json')); await page.waitForTimeout(300); await page.clock.runFor(50);
    check((await T(page, '#sv-m2')) === 'Ce texte n’est pas une sauvegarde de Culture G.' && (await page.$eval('#sv-m2', (e) => e.classList.contains('t-bad'))), 'fichier binaire : refusé proprement');
    fs.writeFileSync(path.join(tmp, 'vide.json'), '');
    await page.setInputFiles('#sv-file', path.join(tmp, 'vide.json')); await page.waitForTimeout(300); await page.clock.runFor(50);
    check((await T(page, '#sv-m2')) === 'Rien à importer : choisis un fichier ou colle un code.', 'fichier vide : « ' + (await T(page, '#sv-m2')) + ' »');
    // identifiants piégés : « __proto__ », clés trop longues ou fantaisistes
    const evil = '{"app":"culture-g","format":1,"data":{"seen":{"__proto__":[1,1,1,1],"abc12":[1,0,5,1],"bad key!":[1,1,1,1],"constructor":[3,3,3]},"fav":{"__proto__":[1,5],"toString":[1,5]},"rev":{"__proto__":[1,2,3]},"last":{"hasOwnProperty":[1,5]},"sessions":[{"i":"x","t":1,"n":10,"r":3,"p":20,"__proto__":{"polluted":1}},"nope",null],"days":{"__proto__":5,"2026-12-04":3}}}';
    r = await tryCode(evil);
    const st2 = await LS(page);
    check(st2.seen.abc12 && !st2.seen['bad key!'] && !Object.prototype.hasOwnProperty.call(st2.seen, '__proto__') && !st2.seen.constructor_ && Object.keys(st2.fav).every((k) => k !== 'toString' && k !== '__proto__'), 'identifiants piégés : seuls les identifiants plausibles passent (« ' + r.t + ' »)');
    check(await page.evaluate(() => ({}).polluted === undefined && ({}).constructor === Object), 'identifiants piégés : aucun prototype pollué');
    check(st2.sessions.some((s) => s.i === 'x') && st2.days['2026-12-04'] === 3 && !Object.prototype.hasOwnProperty.call(st2.days, '__proto__'), 'identifiants piégés : séries et jours valides conservés');
    done(B); await B.ctx.close();
  }
  {   // Collage : le champ dit tout de suite ce qui est arrivé (et un mauvais collage n'est plus une énigme)
    const B = await mk({ offlineFile: true, init: initDoc(seedB) });
    const { page } = B;
    await page.click('#sv-open'); await page.clock.runFor(100);
    const hint = async () => ({ t: await T(page, '#sv-m2'), hidden: await page.$eval('#sv-m2', (e) => e.hidden), bad: await page.$eval('#sv-m2', (e) => e.classList.contains('t-bad')) });
    const KO = (n) => Math.max(1, Math.round(n / 1000)) + ' Ko';
    const tone = (sel, tok) => page.evaluate(([s, k]) => { const m = document.querySelector(s), t = document.createElement('i'); t.style.color = 'var(--' + k + ')'; document.body.appendChild(t); const ok = getComputedStyle(m).color === getComputedStyle(t).color; t.remove(); return ok; }, [sel, tok]);
    const addr = 'https://stevenbergese.github.io/culture-g/';
    await page.fill('#sv-code', addr);
    let h = await hint();
    check(!h.hidden && h.bad && h.t === 'Ce texte ne ressemble pas à un code : il commence par « https://stevenbergese.gi… ». Un code commence par « CG1: ».', 'collage d’une adresse : « ' + h.t + ' »');
    check(!(await page.$eval('#sv-import', (b) => b.disabled)), 'collage d’une adresse : le bouton reste utilisable');
    await page.click('#sv-import'); await page.waitForFunction(() => !document.getElementById('sv-m2').hidden, null, { timeout: 5000 });
    h = await hint();
    check(h.bad && h.t === 'Ce texte n’est pas une sauvegarde de Culture G (il commence par « https://stevenbergese.gi… »). Un code valide commence par « CG1: ».', 'import d’une adresse : « ' + h.t + ' »');
    check(await tone('#sv-m2', 'bad'), 'message d’erreur : affiché en rouge');
    await page.fill('#sv-code', codeA);
    h = await hint();
    check(!h.hidden && !h.bad && h.t === 'Code reconnu (' + KO(codeA.length) + '). Touche « Importer le code ».', 'collage d’un code : « ' + h.t + ' »');
    await page.fill('#sv-code', '\u200e' + codeA.replace(/(.{80})/g, '$1\n') + '\u200b\u2060\ufeff');
    h = await hint();
    check(h.t.startsWith('Code reconnu (') && !h.bad, 'code coupé en lignes, entouré de marques invisibles : reconnu : « ' + h.t + ' »');
    await page.click('#sv-import'); await page.waitForFunction(() => !document.getElementById('sv-m2').hidden, null, { timeout: 5000 }); await page.clock.runFor(50);
    h = await hint();
    check(/^Fusion terminée : \+/.test(h.t) && !h.bad, 'code avec marques invisibles : importé : « ' + h.t + ' »');
    check(await tone('#sv-m2', 'good'), 'message de réussite : affiché en vert');
    check(sameState(afterB, await LS(page)), 'code avec marques invisibles : même résultat que le fichier');
    await page.fill('#sv-code', '{"seen":{}}');
    h = await hint();
    check(h.t === 'Sauvegarde reconnue (1 Ko). Touche « Importer le code ».' && !h.bad, 'collage d’une sauvegarde en clair : « ' + h.t + ' »');
    await page.fill('#sv-code', '');
    check((await hint()).hidden && (await page.$eval('#sv-import', (b) => b.disabled)), 'champ vidé : le message disparaît, le bouton se grise');
    done(B); await B.ctx.close();
  }
  {   // Navigateur sans compression : code non compressé, et message clair pour un code compressé
    const NOGZ = 'delete window.CompressionStream; delete window.DecompressionStream;';
    const A = await mk({ offlineFile: true, init: initDoc(seedA) + NOGZ });
    await A.page.click('#sv-open'); await A.page.clock.runFor(100);
    await A.page.click('#sv-copy'); await A.page.waitForFunction(() => window.__clip !== null, null, { timeout: 5000 });
    const raw = await A.page.evaluate(() => window.__clip);
    check(/^CG0:[A-Za-z0-9_-]+$/.test(raw), 'sans compression : le code est « CG0: » (non compressé)');
    await A.page.fill('#sv-code', codeA); await A.page.click('#sv-import'); await A.page.waitForFunction(() => !document.getElementById('sv-m2').hidden, null, { timeout: 5000 });
    check((await T(A.page, '#sv-m2')) === 'Ce navigateur ne sait pas lire ce code : utilise plutôt le fichier de sauvegarde.', 'sans compression : code compressé refusé avec un message clair');
    done(A); await A.ctx.close();
    const B = await mk({ offlineFile: true, init: initDoc(seedB) });
    await B.page.click('#sv-open'); await B.page.clock.runFor(100);
    await B.page.fill('#sv-code', raw); await B.page.click('#sv-import'); await B.page.waitForFunction(() => !document.getElementById('sv-m2').hidden, null, { timeout: 5000 });
    check(sameState(afterB, await LS(B.page)), 'code « CG0: » : lu par un navigateur qui compresse, même résultat');
    done(B); await B.ctx.close();
  }
  {   // Copie refusée par le navigateur : le code s'affiche, sélectionné
    const A = await mk({ offlineFile: true, init: initDoc(seedA), clip: 'fail' });
    const { page } = A;
    await page.click('#sv-open'); await page.clock.runFor(100);
    await page.click('#sv-copy'); await page.waitForFunction(() => !document.getElementById('sv-out').hidden, null, { timeout: 5000 });
    const shown = await page.inputValue('#sv-out');
    check(shown === codeA || /^CG1:/.test(shown), 'copie refusée : le code est affiché dans le champ de secours');
    check((await T(page, '#sv-m1')) === 'Copie automatique impossible : sélectionne le code ci-dessous et copie-le.', 'copie refusée : « ' + (await T(page, '#sv-m1')) + ' »');
    check(await page.evaluate(() => { const o = document.getElementById('sv-out'); return o.selectionStart === 0 && o.selectionEnd === o.value.length; }), 'copie refusée : le code est sélectionné');
    check(!(await META(page)), 'copie refusée : pas de « dernière sauvegarde » enregistrée');
    check(await overflow(page), 'copie refusée : aucun débordement');
    done(A); await A.ctx.close();
  }
  {   // Âge de la dernière sauvegarde : aujourd'hui, hier, il y a N jours, date
    for (const [days, expected] of [[1, 'hier'], [3, 'il y a 3 jours'], [45, 'le 3 décembre 2026']]) {
      const A = await mk({ offlineFile: true, init: `localStorage.setItem('cultureg.meta', JSON.stringify({ exp: ${T0}, imp: 0 }));`, time: T0 + days * 86400000 });
      check((await T(A.page, '#sync')) === 'Version hors ligne : progression gardée sur cet appareil. Dernière sauvegarde ' + expected + '.', 'âge de la sauvegarde (+' + days + ' j) : « ' + (await T(A.page, '#sync')) + ' »');
      done(A); await A.ctx.close();
    }
  }

  /* ====== 4. Page en ligne : enregistrer, importer vers la base, télécharger le fichier hors ligne ====== */
  console.log('\n--- 4. Page en ligne : capacité « downloads » et fichier hors ligne ---');
  {
    const O = await mk({ init: initDoc(seedA) });
    const { page } = O;
    await page.click('#sv-open'); await page.clock.runFor(100);
    // 4a. enregistrer un fichier de sauvegarde par la capacité « downloads »
    await page.click('#sv-save'); await page.waitForFunction(() => window.__saves.length === 1, null, { timeout: 5000 });
    let sv = await page.evaluate(() => window.__saves[0]);
    check(sv.filename === 'culture-g-sauvegarde-2026-12-03.json' && sv.kind === 'string', 'downloads : « ' + sv.filename + ' » envoyé comme texte');
    const jj = JSON.parse(sv.text);
    check(jj.app === 'culture-g' && jj.source === 'en-ligne' && Object.keys(jj.data.seen).length === 40, 'downloads : source « en-ligne », 40 questions');
    check((await T(page, '#sv-m1')).startsWith('Fichier enregistré : « culture-g-sauvegarde-2026-12-03.json »') && (await page.$eval('#sv-m1', (e) => e.classList.contains('t-good'))), 'downloads : « ' + (await T(page, '#sv-m1')) + ' »');
    check((await T(page, '#sv-last')) === 'Dernière sauvegarde : aujourd’hui à ' + HM(T0) + '.', 'downloads : date de sauvegarde mise à jour');
    // 4b. refus de l'utilisateur
    await page.evaluate(() => { window.__dl = 'declined'; localStorage.removeItem('cultureg.meta'); });
    await page.click('#sv-save'); await page.waitForTimeout(200); await page.clock.runFor(50);
    check((await T(page, '#sv-m1')) === 'Enregistrement annulé.' && !(await META(page)), 'downloads refusé par la personne : « Enregistrement annulé. », rien noté');
    // 4c. capacité absente : message, et le code reste possible
    await page.evaluate(() => { window.__dl = 'unavailable'; });
    await page.click('#sv-save'); await page.waitForTimeout(200); await page.clock.runFor(50);
    check((await T(page, '#sv-m1')) === 'L’enregistrement d’un fichier n’est pas disponible ici : copie plutôt le code.' && (await page.$eval('#sv-m1', (e) => e.classList.contains('t-bad'))), 'downloads indisponible : « ' + (await T(page, '#sv-m1')) + ' »');
    await page.click('#sv-copy'); await page.waitForFunction(() => window.__clip !== null, null, { timeout: 5000 });
    check(/^CG1:/.test(await page.evaluate(() => window.__clip)), 'downloads indisponible : « Copier le code » fonctionne quand même');
    {
      const clip = await page.evaluate(() => window.__clip), shown = await page.inputValue('#sv-out');
      check((await T(page, '#sv-m1')) === 'Code copié (' + Math.max(1, Math.round(clip.length / 1000)) + ' Ko). Colle-le dans l’autre version, dans « Restaurer ou fusionner ». Si le collage ne donne rien, copie-le à la main depuis la zone ci-dessous.', 'artefact : message de copie avec repli à la main : « ' + (await T(page, '#sv-m1')) + ' »');
      check((await vis(page, '#sv-out')) && shown === clip && (await page.evaluate(() => { const o = document.getElementById('sv-out'); return o.selectionStart === 0 && o.selectionEnd === o.value.length; })), 'artefact : le code copié est aussi montré, sélectionné, pour une copie à la main');
      check(await overflow(page), 'artefact : aucun débordement après la copie');
    }
    // 4d. télécharger la version hors ligne
    await page.evaluate(() => { window.__dl = 'ok'; });
    await page.click('#sv-get'); await page.waitForFunction(() => window.__saves.length === 2, null, { timeout: 5000 });
    sv = await page.evaluate(() => window.__saves[1]);
    check((await page.evaluate(() => window.__fetches)).join() === 'hors-ligne.html', 'version hors ligne : le fichier est demandé à côté de la page (« hors-ligne.html »)');
    check(sv.filename === 'culture-g-hors-ligne.html' && sv.kind === 'Blob' && sv.size > 20 && sv.text.startsWith('<!doctype html>'), 'version hors ligne : « ' + sv.filename + ' » enregistré comme fichier (' + sv.kind + ', ' + sv.size + ' octets)');
    await page.clock.runFor(50);
    check((await T(page, '#sv-m3')) === 'Fichier enregistré : « culture-g-hors-ligne.html ». Ouvre-le dans ton navigateur : il fonctionne sans connexion.' && !(await page.$eval('#sv-get', (b) => b.disabled)), 'version hors ligne : « ' + (await T(page, '#sv-m3')) + ' », bouton de nouveau actif');
    // 4e. échecs de récupération
    await page.evaluate(() => { window.__fetchMode = 'fail'; });
    await page.click('#sv-get'); await page.waitForTimeout(200); await page.clock.runFor(50);
    check((await T(page, '#sv-m3')) === 'Impossible de récupérer le fichier : vérifie ta connexion puis réessaie.' && !(await page.$eval('#sv-get', (b) => b.disabled)), 'version hors ligne, réseau coupé : « ' + (await T(page, '#sv-m3')) + ' »');
    await page.evaluate(() => { window.__fetchMode = '404'; });
    await page.click('#sv-get'); await page.waitForTimeout(200); await page.clock.runFor(50);
    check((await T(page, '#sv-m3')).startsWith('Impossible de récupérer le fichier'), 'version hors ligne, fichier absent (404) : même message');
    await page.evaluate(() => { window.__fetchMode = 'ok'; window.__dl = 'declined'; });
    await page.click('#sv-get'); await page.waitForTimeout(200); await page.clock.runFor(50);
    check((await T(page, '#sv-m3')) === 'Enregistrement annulé.', 'version hors ligne : enregistrement annulé par la personne');
    // 4f. importer un fichier : la fusion part aussitôt vers la base (synchro entre appareils)
    await page.evaluate(() => { window.__writes.length = 0; });
    await page.setInputFiles('#sv-file', path.join(tmp, 'sauvegarde-B.json')); await page.waitForFunction(() => !document.getElementById('sv-m2').hidden, null, { timeout: 5000 });
    await page.clock.runFor(1500);
    const wr = await page.evaluate(() => window.__writes);
    check(wr.length === 1 && Object.keys(wr[0].d.seen).length === 50 && wr[0].d.sessions.length === 3, 'import dans la page en ligne : un envoi vers la base avec les 50 questions et 3 séries fusionnées');
    check((await T(page, '#sv-m2')).startsWith('Fusion terminée : +10 questions vues'), 'import dans la page en ligne : « ' + (await T(page, '#sv-m2')) + ' »');
    check((await T(page, '#sv-t')) === 'Synchronisé', 'import : l’état reste « Synchronisé »');
    await page.click('#back'); await page.clock.runFor(100);
    check(await vis(page, '#home'), 'retour à l’accueil après la fusion');
    done(O); await O.ctx.close();
  }
  {   // Page en ligne ouverte sans capacités (hors artefact) : un lien « download » suffit
    const O = await mk({ online: false, init: initDoc(seedA) + "window.fetch = async () => new Response(new Blob(['<!doctype html>x']), { status: 200 });" });
    const { page } = O;
    check((await T(page, '#sync')) === 'Progression gardée sur cet appareil seulement.', 'sans capacités : « gardée sur cet appareil seulement »');
    await page.click('#sv-open'); await page.clock.runFor(100);
    check((await T(page, '#sv-t')) === 'Sur cet appareil' && (await vis(page, '#sv-get')), 'sans capacités : écran « Sur cet appareil » avec le téléchargement de la version hors ligne');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#sv-save')]);
    check(dl.suggestedFilename() === 'culture-g-sauvegarde-2026-12-03.json', 'sans capacités : le fichier se télécharge par un lien');
    const [dl2] = await Promise.all([page.waitForEvent('download'), page.click('#sv-get')]);
    check(dl2.suggestedFilename() === 'culture-g-hors-ligne.html', 'sans capacités : le fichier hors ligne se télécharge aussi par un lien');
    done(O); await O.ctx.close();
  }

  /* ====== 5. Enregistrement local refusé ou plein ====== */
  console.log('\n--- 5. Stockage local indisponible ---');
  {
    const BLOCK = "Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new DOMException('blocked', 'SecurityError'); } });";
    const A = await mk({ offlineFile: true, init: BLOCK });
    const { page } = A;
    check(A.errors.length === 0, 'stockage bloqué : aucune erreur au chargement : ' + A.errors.join(' | '));
    check((await T(page, '#sync')) === 'Attention : ce navigateur n’enregistre pas ta progression. Ouvre « Hors ligne et sauvegarde » pour l’enregistrer dans un fichier avant de quitter.' && (await page.$eval('#sync', (e) => e.classList.contains('t-bad'))), 'stockage bloqué : avertissement à l’accueil');
    const rows = await play(page, 2, true);
    await goHome(page);
    check(rows.length === 2 && (await T(page, '#sync')).startsWith('Attention'), 'stockage bloqué : on peut jouer');
    await page.click('#sv-open'); await page.clock.runFor(100);
    check(await vis(page, '#sv-warn') && (await T(page, '#sv-warn')).startsWith('Ce navigateur n’autorise pas l’enregistrement local'), 'stockage bloqué : avertissement dans l’écran');
    const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#sv-save')]);
    const f = path.join(tmp, 'bloque.json'); await dl.saveAs(f);
    const j = JSON.parse(fs.readFileSync(f, 'utf8'));
    check(rows.every((r) => j.data.seen[idOf(r)]) && Object.keys(j.data.seen).length === 2, 'stockage bloqué : le fichier contient bien la progression gardée en mémoire');
    check(await overflow(page), 'stockage bloqué : aucun débordement');
    done(A); await A.ctx.close();
  }
  {   // Stockage plein en cours de route, puis de nouveau disponible
    const QUOTA = "window.__quota = false; const o = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (window.__quota && k === 'cultureg.v2') throw new DOMException('full', 'QuotaExceededError'); return o.call(this, k, v); };";
    const A = await mk({ offlineFile: true, init: QUOTA });
    const { page } = A;
    check((await T(page, '#sync')).startsWith('Version hors ligne'), 'stockage plein : au départ tout va bien');
    await page.evaluate(() => { window.__quota = true; });
    await play(page, 1, true); await goHome(page);
    check((await T(page, '#sync')).startsWith('Attention : ce navigateur n’enregistre pas'), 'stockage plein : l’avertissement apparaît à la première réponse non enregistrée');
    await page.evaluate(() => { window.__quota = false; });
    await page.click('#m-new'); await page.clock.runFor(100); await answerOne(page, true); await goHome(page);
    check((await T(page, '#sync')).startsWith('Version hors ligne') && !(await page.$eval('#sync', (e) => e.classList.contains('t-bad'))), 'stockage de nouveau disponible : l’avertissement disparaît');
    done(A); await A.ctx.close();
  }
  {   // Page en ligne avec la base : un stockage local bloqué n'est pas alarmant (la base garde la progression)
    const BLOCK = "Object.defineProperty(window, 'localStorage', { configurable: true, get() { throw new DOMException('blocked', 'SecurityError'); } });";
    const O = await mk({ init: BLOCK });
    check((await T(O.page, '#sync')) === 'Progression synchronisée entre tes appareils.', 'page en ligne, stockage bloqué mais base présente : pas d’alarme : « ' + (await T(O.page, '#sync')) + ' »');
    await O.page.click('#sv-open'); await O.page.clock.runFor(100);
    check(!(await vis(O.page, '#sv-warn')), 'page en ligne, stockage bloqué mais base présente : pas d’avertissement dans l’écran');
    done(O); await O.ctx.close();
  }

  /* ====== 6. Mise en page de l'écran ====== */
  console.log('\n--- 6. Mise en page ---');
  for (const [w, dark] of [[320, false], [390, true], [320, true], [768, false]]) {
    for (const off of [true, false]) {
      const O = await mk({ w, dark, offlineFile: off, init: initDoc(seedA) });
      const { page } = O;
      await page.click('#sv-open'); await page.clock.runFor(100);
      await page.fill('#sv-code', 'CG1:' + 'A'.repeat(900));
      await page.click('#sv-import'); await page.waitForTimeout(200); await page.clock.runFor(50);
      await page.click('#sv-copy'); await page.waitForTimeout(200); await page.clock.runFor(50);
      const bad = await page.evaluate(() => {
        const W = document.documentElement.clientWidth, out = [];
        document.querySelectorAll('#svv button, #svv a.btn, #svv textarea, #svv .msg, #svv p').forEach((e) => { if (e.offsetParent === null) return; const r = e.getBoundingClientRect(); if (r.right > W + 0.5 || r.left < -0.5) out.push((e.id || e.className || e.tagName) + ':' + Math.round(r.left) + '→' + Math.round(r.right)); });
        return out;
      });
      check(bad.length === 0 && (await overflow(page)), `écran ${off ? 'hors ligne' : 'en ligne'} ${w} px ${dark ? 'sombre' : 'clair'} : tout reste dans l’écran ${bad.join(', ')}`);
      done(O); await O.ctx.close();
    }
  }
  check(errs.length === 0, 'aucune erreur de page sur l’ensemble des scénarios : ' + errs.slice(0, 3).join(' | '));

  console.log(`\n${total - failed}/${total} vérifications réussies`);
  await browser.close();
  process.exit(failed ? 1 : 0);
})();
