/* V14 : application installable (PWA). Fichiers publiés, service worker (installation, hors ligne, mise à jour v1 → v2 → v3),
   export par la feuille de partage, bandeau d'installation iPhone, mise en page. Serveur local qui imite GitHub Pages (/culture-g/, max-age=600). */
const fs = require('fs');
const path = require('path');
const http = require('http');
const { chromium } = require('playwright');
const dir = __dirname;

const bank = JSON.parse(fs.readFileSync(path.join(dir, 'bank.json'), 'utf8'));
const norm = (s) => String(s).replace(/[\u00a0\u202f]/g, ' ');
const byQ = new Map(bank.map((r) => [norm(r[1]), r]));
const hash = (s) => { let h = 5381; for (let n = 0; n < s.length; n++) h = ((h << 5) + h + s.charCodeAt(n)) | 0; return (h >>> 0).toString(36); };
const idOf = (r) => hash(r[1]);
let failed = 0, total = 0;
const check = (c, m) => { total++; console.log(c ? 'ok   :' : 'ÉCHEC :', m); if (!c) failed++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const SITE = path.join(dir, 'pwa');
const TMP = path.join(dir, 'tmp9');
const copyDir = (a, b) => { fs.rmSync(b, { recursive: true, force: true }); fs.mkdirSync(b, { recursive: true }); fs.readdirSync(a).forEach((f) => fs.copyFileSync(path.join(a, f), path.join(b, f))); };
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.md': 'text/markdown' };

/* Serveur : /culture-g/… comme GitHub Pages ; la racine servie peut changer en cours de test (nouvelle version publiée). */
const serve = (state) => new Promise((ok) => {
  const hits = [];
  const srv = http.createServer((req, res) => {
    const u = new URL(req.url, 'http://x'); hits.push(u.pathname);
    if (u.pathname === '/culture-g') { res.writeHead(301, { Location: '/culture-g/' }); return res.end(); }
    if (!u.pathname.startsWith('/culture-g/')) { res.writeHead(404); return res.end('404'); }
    const f = path.join(state.root, u.pathname.slice('/culture-g/'.length) || 'index.html');
    fs.readFile(f, (e, b) => {
      if (e) { res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('404'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(f)] || 'application/octet-stream', 'Cache-Control': 'max-age=600' }); res.end(b);
    });
  });
  srv.listen(0, '127.0.0.1', () => ok({ srv, hits, url: 'http://127.0.0.1:' + srv.address().port + '/culture-g/' }));
});

const png = (f) => { const b = fs.readFileSync(path.join(SITE, f)); return { sig: b.slice(0, 8).toString('hex'), w: b.readUInt32BE(16), h: b.readUInt32BE(20) }; };
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const IPAD_DESKTOP = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';

(async () => {
  const browser = await chromium.launch();
  const shots = path.join(dir, 'shots10'); fs.mkdirSync(shots, { recursive: true });
  const mk = async (url, o = {}) => {
    const ctx = await browser.newContext({ viewport: { width: o.w || 390, height: o.h || 844 }, colorScheme: o.dark ? 'dark' : 'light', acceptDownloads: true, userAgent: o.ua, isMobile: !!o.mobile, hasTouch: !!o.mobile, deviceScaleFactor: o.dpr || 1 });
    const page = await ctx.newPage();
    const errors = [], hosts = new Set(), failedReq = [];
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
    page.on('request', (r) => { try { hosts.add(new URL(r.url()).host); } catch (e) {} });
    page.on('requestfailed', (r) => failedReq.push(r.url()));
    if (o.init) await page.addInitScript(o.init);
    await page.goto(url);
    await wait(o.settle || 300);
    return { page, ctx, errors, hosts, failedReq };
  };
  const T = async (page, sel) => norm((await page.textContent(sel)).trim());
  const vis = (page, sel) => page.isVisible(sel);
  const LS = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('cultureg.v2')));
  const overflow = async (page) => (await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0;
  const swControl = (page) => page.waitForFunction(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller), null, { timeout: 15000 });
  const cacheNames = (page) => page.evaluate(() => caches.keys());
  const waitText = async (page, sel, re, ms = 12000) => { const t0 = Date.now(); let t = ''; while (Date.now() - t0 < ms) { t = await T(page, sel).catch(() => ''); if (re.test(t)) return t; await wait(150); } return t; };
  const curQ = async (page) => byQ.get(norm((await page.textContent('#q')).trim()));
  const answerOne = async (page, right) => {
    const r = await curQ(page);
    await wait(250);
    const i = await page.$$eval('.choice', (bs, v) => bs.findIndex((b) => b.dataset.v === v), right ? r[2] : r[3]);
    await page.locator('.choice').nth(i).click();
    await wait(150);
    return r;
  };
  const play = async (page, n, ok = true) => { await page.click('#m-new'); await wait(150); const rows = []; for (let k = 0; k < n; k++) { rows.push(await answerOne(page, ok)); if (k < n - 1) { await page.click('#next'); await wait(150); } } return rows; };
  const goHome = async (page) => { await page.evaluate(() => { const b = document.getElementById('back'); if (!b.hidden) b.click(); }); await wait(150); };
  const openSv = async (page) => { await goHome(page); await page.click('#sv-open'); await wait(150); };
  const errs = [];
  const done = (...xs) => xs.forEach((x) => errs.push(...x.errors));

  /* ====== 1. Fichiers publiés ====== */
  console.log('\n--- 1. Fichiers de l’application ---');
  {
    const html = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8');
    const man = JSON.parse(fs.readFileSync(path.join(SITE, 'manifest.json'), 'utf8'));
    const sw = fs.readFileSync(path.join(SITE, 'sw.js'), 'utf8');
    const js = (html.match(/<script>([\s\S]*)<\/script>/) || ['', ''])[1];
    check(/^<!doctype html>/i.test(html) && /<html lang="fr">/.test(html) && /<title>Culture G<\/title>/.test(html), 'index.html : document complet en français, titre « Culture G »');
    check(/<link rel="manifest" href="manifest\.json">/.test(html) && /<link rel="apple-touch-icon" href="icon-180\.png">/.test(html), 'index.html : manifeste et icône iPhone déclarés');
    check(/name="apple-mobile-web-app-capable" content="yes"/.test(html) && /name="apple-mobile-web-app-status-bar-style" content="default"/.test(html) && /name="apple-mobile-web-app-title" content="Culture G"/.test(html), 'index.html : réglages iPhone (plein écran, barre d’état claire, nom)');
    check(/viewport-fit=cover/.test(html) && /name="format-detection" content="telephone=no"/.test(html), 'index.html : bords de l’écran gérés, numéros jamais transformés en liens téléphone');
    check((html.match(/name="theme-color"/g) || []).length === 2, 'index.html : couleur de thème clair et sombre');
    check(!/fonts\.(googleapis|gstatic)|@import|src="http|href="http/i.test(html.replace(/<script>[\s\S]*?<\/script>/g, '')), 'index.html : aucune ressource externe dans le document');
    check(!/claude\.ai|claudeusercontent/i.test(html), 'index.html : aucune adresse claude.ai dans la page publique');
    check(!/__[A-Z][A-Z_]{2,}__/.test(html), 'index.html : aucun marqueur de fabrication oublié');
    check(/PWA = true/.test(js) && /OFFLINE = true/.test(js) && /ONLINE_URL = ""/.test(js), 'index.html : mode application (PWA, hors ligne, sans adresse de version en ligne)');
    check(man.name === 'Culture G' && man.short_name === 'Culture G' && man.display === 'standalone' && man.start_url === './' && man.scope === './' && man.lang === 'fr', 'manifest.json : nom, plein écran, départ et portée relatifs');
    check(man.icons.every((i) => fs.existsSync(path.join(SITE, i.src)) && png(i.src).w === Number(i.sizes.split('x')[0]) && png(i.src).h === Number(i.sizes.split('x')[1])), 'manifest.json : chaque icône existe, aux dimensions annoncées');
    check(man.icons.some((i) => i.purpose === 'maskable') && man.icons.some((i) => i.sizes === '192x192') && man.icons.some((i) => i.sizes === '512x512'), 'manifest.json : icônes 192, 512 et « maskable »');
    check(['icon-180.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png'].every((f) => png(f).sig === '89504e470d0a1a0a'), 'icônes : vrais fichiers PNG');
    check(png('icon-180.png').w === 180 && png('icon-180.png').h === 180, 'icône iPhone : 180 × 180');
    check(/^\d{4}-\d{2}-\d{2}\.[0-9a-f]{10}$/.test((sw.match(/var VERSION = '([^']+)'/) || [])[1] || ''), 'sw.js : version = date + empreinte du contenu');
    check((() => { try { new Function(sw); return true; } catch (e) { return false; } })(), 'sw.js : syntaxe valide');
    const files = [...sw.matchAll(/FILES = \[([^\]]*)\]/g)][0][1].split(',').map((s) => s.trim().replace(/'/g, ''));
    check(files.length >= 4 && files.every((f) => fs.existsSync(path.join(SITE, f))), 'sw.js : tous les fichiers mis en cache existent (' + files.join(', ') + ')');
    check(!/__VERSION__/.test(sw) && !/importScripts|https?:\/\//.test(sw), 'sw.js : aucune dépendance externe');
    check(fs.existsSync(path.join(SITE, '.nojekyll')) && fs.existsSync(path.join(SITE, 'README.md')), 'dossier : .nojekyll et README présents');
    const css = (html.match(/<style>([\s\S]*?)<\/style>/g) || []).join('');
    check(/@supports \(-webkit-touch-callout: none\) \{ \.fld, \.fld\.area, \.selrow \.fld \{ font-size: 16px; \} \}/.test(css), 'CSS : champs à 16 px sur iPhone (pas de zoom à la saisie)');
    check(/body \{ touch-action: manipulation; \}/.test(css), 'CSS : pas de zoom par double-tap');
  }

  /* ====== 2. Installation, hors ligne ====== */
  console.log('\n--- 2. Service worker : installation et hors ligne ---');
  const st1 = { root: path.join(TMP, 'v1') };
  copyDir(SITE, st1.root);
  const S1 = await serve(st1);
  {
    const A = await mk(S1.url);
    const { page } = A;
    await swControl(page);
    const sw1 = fs.readFileSync(path.join(st1.root, 'sw.js'), 'utf8'); const V1 = sw1.match(/var VERSION = '([^']+)'/)[1];
    const names = await cacheNames(page);
    check(names.length === 1 && names[0] === 'culture-g-' + V1, 'cache créé : ' + names.join(', '));
    const entries = await page.evaluate(async () => { const c = await caches.open((await caches.keys())[0]); return (await c.keys()).map((r) => new URL(r.url).pathname.replace('/culture-g/', '')); });
    check(['index.html', 'manifest.json', 'icon-180.png', 'icon-192.png', 'icon-512.png'].every((f) => entries.includes(f)) && entries.length === 5, 'cache : index.html, manifeste et icônes, rien de plus : ' + entries.join(', '));
    check(!(await vis(page, '#note')), 'premier lancement : pas de bandeau (la première prise de contrôle n’est pas une mise à jour)');
    check(A.errors.length === 0, 'aucune erreur au chargement : ' + A.errors.join(' | '));
    check([...A.hosts].every((h) => h.startsWith('127.0.0.1')), 'aucune requête hors du site : ' + [...A.hosts].join(', '));
    check((await T(page, '#sync')) === 'Progression gardée sur cet appareil. Pas encore de sauvegarde dans un fichier.', 'accueil : état de la progression (application) : « ' + (await T(page, '#sync')) + ' »');
    const rows = await play(page, 3, true);
    const st = await LS(page);
    check(rows.every((r) => st.seen[idOf(r)] && st.seen[idOf(r)][0] === 1), 'jeu en ligne : trois bonnes réponses enregistrées');
    await goHome(page);
    const pts = await T(page, '#total');
    // plus de réseau du tout : le serveur ne répond plus
    S1.srv.closeAllConnections && S1.srv.closeAllConnections(); await new Promise((r) => S1.srv.close(r));
    await A.ctx.setOffline(true);
    const resp = await page.reload(); await wait(500);
    check(resp && resp.fromServiceWorker(), 'rechargement sans réseau : la page vient du service worker');
    check((await page.title()) === 'Culture G' && (await vis(page, '#home')) && (await T(page, '#total')) === pts, 'rechargement sans réseau : l’app s’ouvre, mêmes points (' + pts + ')');
    const rows2 = await play(page, 1, false);
    const st2 = await LS(page);
    check(st2.seen[idOf(rows2[0])] && st2.seen[idOf(rows2[0])][1] === 1 && st2.sessions.length === st.sessions.length, 'jeu sans réseau : une mauvaise réponse enregistrée');
    await page.reload(); await wait(500);
    const st3 = await LS(page);
    check(Object.keys(st3.seen).length === 4, 'rechargement sans réseau : la progression est conservée (' + Object.keys(st3.seen).length + ' questions)');
    // écran « Hors ligne et sauvegarde » version application
    await openSv(page);
    check((await T(page, '#sv-t')) === 'Dans le navigateur' && (await T(page, '#sv-d')).startsWith('Tout fonctionne sans connexion. Ta progression est gardée sur cet appareil'), 'écran : navigateur de bureau, texte générique : « ' + (await T(page, '#sv-d')) + ' »');
    check((await vis(page, '#sv-upd')) && (await vis(page, '#sv-up-p')) && !(await vis(page, '#sv-up-f')) && !(await vis(page, '#sv-app-on')) && !(await vis(page, '#sv-link')) && !(await vis(page, '#sv-get')), 'écran : « Vérifier les mises à jour » seulement, ni fichier hors ligne ni lien en ligne');
    check((await T(page, '#sv-up-p')).startsWith('De nouvelles questions arrivent toutes seules'), 'écran : explication des mises à jour automatiques');
    await page.click('#sv-upd'); await wait(300);
    check((await T(page, '#sv-m4')) === 'Pas de connexion : réessaie quand le réseau sera de retour.', 'vérification sans réseau : « ' + (await T(page, '#sv-m4')) + ' »');
    check(await overflow(page), 'écran : aucun débordement horizontal');
    done(A); await A.ctx.close();
  }

  /* ====== 3. Mise à jour v1 → v2 → v3 ====== */
  console.log('\n--- 3. Mises à jour ---');
  const mkVersion = (name, mut) => {
    const d = path.join(TMP, name); copyDir(SITE, d);
    let h = fs.readFileSync(path.join(d, 'index.html'), 'utf8'); h = mut(h); fs.writeFileSync(path.join(d, 'index.html'), h);
    let s = fs.readFileSync(path.join(d, 'sw.js'), 'utf8'); s = s.replace(/var VERSION = '([^']+)'/, (m, v) => "var VERSION = '" + v + '-' + name + "'"); fs.writeFileSync(path.join(d, 'sw.js'), s);
    return d;
  };
  const dir2 = mkVersion('v2', (h) => h.replace('<title>Culture G</title>', '<title>Culture G 2</title>'));
  const dir3 = mkVersion('v3', (h) => h.replace('<title>Culture G</title>', '<title>Culture G 3</title>'));
  const st = { root: st1.root };
  const S = await serve(st);
  {
    const A = await mk(S.url);
    const { page } = A;
    await swControl(page);
    const V1 = fs.readFileSync(path.join(st1.root, 'sw.js'), 'utf8').match(/var VERSION = '([^']+)'/)[1];
    check((await cacheNames(page)).join() === 'culture-g-' + V1, 'v1 installée : ' + (await cacheNames(page)).join());
    await play(page, 2, true); await goHome(page);
    const pts = await T(page, '#total');
    // vérification à la demande : rien de nouveau
    await openSv(page);
    await page.click('#sv-upd');
    check((await waitText(page, '#sv-m4', /dernière version|Impossible|Pas de connexion/, 8000)) === 'Tu as la dernière version.', 'vérification (rien de nouveau) : « ' + (await T(page, '#sv-m4')) + ' »');
    check(await page.$eval('#sv-m4', (e) => e.classList.contains('t-good')), 'vérification : message en vert');
    check(!(await page.$eval('#sv-upd', (b) => b.disabled)), 'vérification : le bouton est de nouveau actif');
    // v2 publiée
    st.root = dir2;
    await page.click('#sv-upd');
    const m = await waitText(page, '#sv-m4', /Mise à jour prête|se télécharge/, 12000);
    check(/Mise à jour prête|se télécharge/.test(m), 'v2 publiée, vérification : « ' + m + ' »');
    const m2 = await waitText(page, '#sv-m4', /Mise à jour prête/, 12000);
    check(m2 === 'Mise à jour prête : relance l’application.', 'v2 : la mise à jour devient prête : « ' + m2 + ' »');
    check((await T(page, '#sv-upd')) === 'Relancer pour mettre à jour', 'écran : le bouton devient « Relancer pour mettre à jour »');
    await page.click('#back'); await wait(200);
    check(await vis(page, '#note') && (await T(page, '#note-t')) === 'Une mise à jour est prête.' && (await T(page, '#note-b')) === 'Relancer', 'accueil : bandeau « Mise à jour prête » + bouton « Relancer »');
    check((await T(page, '#total')) === pts, 'la progression n’a pas bougé pendant la mise à jour (' + pts + ')');
    await page.screenshot({ path: path.join(shots, 'maj-bandeau-390.png') });
    const nb = await page.$eval('#note-b', (b) => { const r = b.getBoundingClientRect(); return [r.width, r.height]; });
    check(nb[0] >= 44 && nb[1] >= 44, 'bandeau : bouton d’au moins 44 × 44 px (' + Math.round(nb[0]) + ' × ' + Math.round(nb[1]) + ')');
    let names = await cacheNames(page);   // la prise de contrôle précède le nettoyage de l'ancien cache (étape « activate ») : on lui laisse quelques secondes
    for (let k = 0; k < 20 && names.length > 1; k++) { await wait(250); names = await cacheNames(page); }
    check(names.length === 1 && names[0] === 'culture-g-' + V1 + '-v2', 'ancien cache supprimé, seul reste v2 : ' + names.join(', '));
    await Promise.all([page.waitForEvent('load'), page.click('#note-b')]); await wait(500);
    check((await page.title()) === 'Culture G 2', 'après « Relancer » : la page v2 est affichée (« ' + (await page.title()) + ' »)');
    check((await T(page, '#total')) === pts && !(await vis(page, '#note')), 'après « Relancer » : mêmes points, plus de bandeau');
    // v3 : détectée toute seule au lancement
    st.root = dir3;
    await page.reload();
    const n3 = await waitText(page, '#note-t', /Une mise à jour est prête/, 15000);
    check(/Une mise à jour est prête/.test(n3) && (await vis(page, '#note')), 'v3 publiée, simple rechargement : le bandeau apparaît tout seul : « ' + n3 + ' »');
    await A.ctx.setOffline(true);
    await Promise.all([page.waitForEvent('load'), page.click('#note-b')]); await wait(500);
    check((await page.title()) === 'Culture G 3' && (await T(page, '#total')) === pts, 'v3 appliquée, puis ouverte sans réseau : titre « ' + (await page.title()) + ' », points ' + (await T(page, '#total')));
    check((await cacheNames(page)).length === 1, 'un seul cache à la fin : ' + (await cacheNames(page)).join(', '));
    check(A.errors.length === 0, 'aucune erreur pendant les mises à jour : ' + A.errors.join(' | '));
    const bad = S.hits.filter((p) => !/^\/culture-g\/(?:|index\.html|manifest\.json|sw\.js|icon-(?:180|192|512|maskable-512)\.png)$/.test(p));
    check(bad.length === 0, 'le serveur n’a reçu que des demandes attendues' + (bad.length ? ' : ' + bad.join(', ') : ''));
    done(A); await A.ctx.close();
  }
  S.srv.close(); S.srv.closeAllConnections && S.srv.closeAllConnections();

  /* ====== 4. Export par la feuille de partage ====== */
  console.log('\n--- 4. Enregistrer un fichier (feuille de partage) ---');
  const stS = { root: st1.root };
  const SS = await serve(stS);
  const shareInit = (mode) => `
    window.__shared = []; window.__inClick = false; window.__mode = ${JSON.stringify(mode)};
    document.addEventListener('click', () => { window.__inClick = true; setTimeout(() => { window.__inClick = false; }, 0); }, true);
    if (window.__mode !== 'none') {
      navigator.canShare = (d) => window.__mode !== 'nofiles' && !!(d && d.files && d.files.length);
      navigator.share = async (d) => {
        const f = d.files && d.files[0]; const rec = { inClick: window.__inClick, name: f && f.name, type: f && f.type, text: f ? await f.text() : null };
        window.__shared.push(rec);
        if (window.__mode === 'abort') throw new DOMException('annulé', 'AbortError');
        if (window.__mode === 'deny') throw new DOMException('refusé', 'NotAllowedError');
      };
    }`;
  {
    const A = await mk(SS.url, { init: shareInit('ok') });
    const { page } = A;
    const rows = await play(page, 2, true); await openSv(page);
    await page.click('#sv-save'); await wait(400);
    const sh = await page.evaluate(() => window.__shared);
    check(sh.length === 1 && sh[0].inClick === true, 'partage : la feuille s’ouvre pendant le geste (appel direct, sans attente)');
    check(/^culture-g-sauvegarde-\d{4}-\d{2}-\d{2}\.json$/.test(sh[0].name) && sh[0].type === 'application/json', 'partage : fichier JSON nommé « ' + sh[0].name + ' »');
    const o = JSON.parse(sh[0].text);
    check(o.app === 'culture-g' && o.format === 1 && o.source === 'application' && /^\d{4}-\d{2}-\d{2}$/.test(o.build) && rows.every((r) => o.data.seen[idOf(r)]), 'partage : sauvegarde complète (source « application », ' + Object.keys(o.data.seen).length + ' questions)');
    check((await T(page, '#sv-m1')) === 'Sauvegarde partagée : « ' + sh[0].name + ' ». Importe-la dans l’autre version pour tout retrouver.' && await page.$eval('#sv-m1', (e) => e.classList.contains('t-good')), 'partage : message de confirmation : « ' + (await T(page, '#sv-m1')) + ' »');
    check(/^Dernière sauvegarde : aujourd’hui à \d+ h \d{2}\.$/.test(await T(page, '#sv-last')), 'partage : « Dernière sauvegarde » mise à jour : « ' + (await T(page, '#sv-last')) + ' »');
    // réimporter ce même contenu : rien de nouveau
    await page.fill('#sv-code', sh[0].text); await page.click('#sv-import'); await wait(300);
    check((await T(page, '#sv-m2')) === 'Rien de nouveau : cette sauvegarde est déjà incluse dans tes données.', 'import de la sauvegarde partagée : « ' + (await T(page, '#sv-m2')) + ' »');
    done(A); await A.ctx.close();
  }
  {
    const A = await mk(SS.url, { init: shareInit('abort') });
    const { page } = A;
    await openSv(page); await page.click('#sv-save'); await wait(300);
    check((await T(page, '#sv-m1')) === 'Enregistrement annulé.' && !(await page.$eval('#sv-m1', (e) => e.classList.contains('t-good'))), 'partage annulé : « ' + (await T(page, '#sv-m1')) + ' »');
    check((await T(page, '#sv-last')) === 'Pas encore de sauvegarde sur cet appareil.', 'partage annulé : aucune sauvegarde comptée');
    done(A); await A.ctx.close();
  }
  {
    const A = await mk(SS.url, { init: shareInit('deny') });
    const { page } = A;
    await openSv(page); await page.click('#sv-save'); await wait(300);
    check((await T(page, '#sv-m1')).startsWith('L’enregistrement d’un fichier n’est pas disponible ici') && await page.$eval('#sv-m1', (e) => e.classList.contains('t-bad')), 'partage refusé : message d’erreur et conseil de copier le code');
    check((await T(page, '#sv-last')) === 'Pas encore de sauvegarde sur cet appareil.', 'partage refusé : aucune sauvegarde comptée');
    done(A); await A.ctx.close();
  }
  {
    const A = await mk(SS.url, { init: shareInit('nofiles') });
    const { page } = A;
    await openSv(page);
    const dl = page.waitForEvent('download', { timeout: 5000 }).catch(() => null);
    await page.click('#sv-save'); const d = await dl; await wait(300);
    check(!!d && /^culture-g-sauvegarde-.*\.json$/.test(d.suggestedFilename()), 'sans partage de fichiers : repli sur un téléchargement (' + (d && d.suggestedFilename()) + ')');
    check((await T(page, '#sv-m1')).startsWith('Téléchargement lancé : « culture-g-sauvegarde-'), 'repli : message « Téléchargement lancé… »');
    done(A); await A.ctx.close();
  }
  {
    const A = await mk(SS.url, { init: shareInit('none') });
    const { page } = A;
    await openSv(page);
    const dl = page.waitForEvent('download', { timeout: 5000 }).catch(() => null);
    await page.click('#sv-save'); const d = await dl;
    check(!!d, 'sans API de partage du tout : téléchargement du fichier');
    // copier le code reste possible
    await page.evaluate(() => { window.__clip = null; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { window.__clip = t; } } }); });
    await wait(400);
    await page.click('#sv-copy'); await wait(300);
    check(/^CG[01]:/.test(await page.evaluate(() => window.__clip)) && /^Code copié \(\d+ Ko\)\. Colle-le dans l’autre version/.test(await T(page, '#sv-m1')) && !(await vis(page, '#sv-out')), 'copier le code : fonctionne (presse-papiers), sans champ de secours : « ' + (await T(page, '#sv-m1')) + ' »');
    done(A); await A.ctx.close();
  }

  /* ====== 5. Bandeau d'installation sur iPhone ====== */
  console.log('\n--- 5. Aide à l’installation (iPhone) ---');
  {
    const A = await mk(SS.url, { ua: IPHONE, mobile: true, dpr: 2 });
    const { page } = A;
    check(await vis(page, '#note'), 'iPhone dans Safari : le bandeau d’installation est affiché');
    const t = await T(page, '#note-t');
    check(t === 'Pour jouer sans connexion, installe l’app : touche Partager, puis « Sur l’écran d’accueil ».' && (await page.$eval('#note-t .nw', (s) => !!s.querySelector('svg.shr') && s.textContent === 'Partager')), 'bandeau : texte et icône Partager : « ' + t + ' »');
    check((await T(page, '#note-b')) === 'Compris', 'bandeau : bouton « Compris »');
    await page.screenshot({ path: path.join(shots, 'installer-390.png') });
    check(await overflow(page), 'bandeau : aucun débordement horizontal');
    await openSv(page);
    check((await T(page, '#sv-t')) === 'Dans le navigateur' && await page.$eval('#sv-t', (e) => e.classList.contains('t-warn')), 'écran sauvegarde : « Dans le navigateur » en ambre');
    check((await T(page, '#sv-d')).startsWith('Tu joues dans le navigateur, sans l’app installée. Sur iPhone, la progression du navigateur est séparée de celle de l’app'), 'écran sauvegarde : explication de la séparation Safari / app : « ' + (await T(page, '#sv-d')) + ' »');
    await page.screenshot({ path: path.join(shots, 'sauvegarde-iphone-390.png'), fullPage: true });
    await goHome(page);
    await page.click('#note-b'); await wait(150);
    check(!(await vis(page, '#note')), 'bandeau : « Compris » le ferme');
    await page.reload(); await wait(400);
    check(!(await vis(page, '#note')), 'bandeau : reste fermé après rechargement');
    done(A); await A.ctx.close();
  }
  {
    const A = await mk(SS.url, { ua: IPHONE, mobile: true, init: "Object.defineProperty(navigator, 'standalone', { value: true });" });
    const { page } = A;
    check(!(await vis(page, '#note')), 'app installée (standalone) : pas de bandeau');
    await openSv(page);
    check((await T(page, '#sv-t')) === 'Application installée' && !(await page.$eval('#sv-t', (e) => e.classList.contains('t-warn'))), 'app installée : écran « Application installée »');
    check((await T(page, '#sv-d')) === 'Tout fonctionne sans connexion. Ta progression est gardée sur cet appareil : enregistre-la dans un fichier ou copie le code pour la retrouver ailleurs.', 'app installée : texte : « ' + (await T(page, '#sv-d')) + ' »');
    done(A); await A.ctx.close();
  }
  {
    const A = await mk(SS.url, { ua: IPAD_DESKTOP, mobile: false, init: "Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 });" });
    check(await vis(A.page, '#note'), 'iPad (Safari en mode « ordinateur ») : le bandeau est affiché');
    done(A); await A.ctx.close();
  }
  {
    const A = await mk(SS.url, {});
    check(!(await vis(A.page, '#note')), 'ordinateur : pas de bandeau d’installation');
    done(A); await A.ctx.close();
  }

  /* ====== 6. Mise en page ====== */
  console.log('\n--- 6. Mise en page ---');
  for (const [w, h, dark] of [[390, 844, false], [390, 844, true], [375, 667, false], [320, 568, true]]) {
    const A = await mk(SS.url, { ua: IPHONE, mobile: true, w, h, dark, dpr: 2 });
    const { page } = A;
    const tag = w + (dark ? '-sombre' : '-clair');
    check(await overflow(page), 'accueil ' + tag + ' : aucun débordement (bandeau d’installation visible)');
    await page.screenshot({ path: path.join(shots, 'accueil-' + tag + '.png') });
    await openSv(page);
    check(await overflow(page), 'écran sauvegarde ' + tag + ' : aucun débordement');
    const btn = await page.$eval('#sv-upd', (b) => { const r = b.getBoundingClientRect(); return [r.height, b.scrollWidth <= b.clientWidth]; });
    check(btn[0] >= 52 && btn[1], 'écran sauvegarde ' + tag + ' : bouton de mise à jour (hauteur ' + Math.round(btn[0]) + ', texte entier)');
    await page.screenshot({ path: path.join(shots, 'sauvegarde-' + tag + '.png'), fullPage: true });
    done(A); await A.ctx.close();
  }
  SS.srv.close(); SS.srv.closeAllConnections && SS.srv.closeAllConnections();

  check(errs.length === 0, 'aucune erreur de page sur l’ensemble des tests : ' + errs.join(' | '));
  await browser.close();
  console.log(`\n${total - failed}/${total} vérifications réussies` + (failed ? ` — ${failed} ÉCHEC(S)` : ''));
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error('ERREUR TEST', e); process.exit(2); });
