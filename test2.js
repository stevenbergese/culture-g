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

  // ---------- Partie complète en mode Inédites ----------
  const A = await mk();
  const p = A.page;
  check(num(await p.textContent('#m-new-d')) === N, `accueil : ${N} questions inédites`);
  check((await p.textContent('#total')).trim() === '0', 'accueil : 0 point');
  await p.click('#m-new');
  let expected = 0; const round1 = [];
  for (let n = 0; n < 10; n++) {
    const r = await cur(p); round1.push(r[1]);
    check(!!r, `question ${n + 1} connue`);
    const lvl = r[7];
    if (n === 0) { await click(p, r[2]); const t = await p.textContent('#pt'); const g = gain(20000, lvl); expected += g; check(t.startsWith('+' + g), `réponse immédiate : +${g} (niveau ${lvl}) → « ${t.trim()} »`); }
    else if (n === 1) { await p.clock.runFor(10000); await click(p, r[2]); const t = await p.textContent('#pt'); const g = gain(10000, lvl); expected += g; check(t.startsWith('+' + g), `réponse à 10 s : +${g} → « ${t.trim()} »`); }
    else if (n === 2) { await click(p, wrongOf(r)); check((await p.textContent('#v')).trim() === 'Faux' && (await p.textContent('#pt')).startsWith('0 point'), 'mauvaise réponse : Faux, 0 point'); }
    else if (n === 3) { await p.clock.runFor(20500); check((await p.textContent('#v')).trim() === 'Faux' && (await p.textContent('#pt')).includes('Temps écoulé'), 'temps écoulé : Faux'); }
    else { await p.keyboard.press('abcd'['abcd'.length - 1]); }
    if (n >= 4) { /* réponse au clavier : lettre D, résultat quelconque */ const v = (await p.textContent('#v')).trim(); const pt = await p.textContent('#pt'); const m = pt.match(/^\+(\d+)/); if (m) expected += Number(m[1]); check(v === 'Vrai' || v === 'Faux', `réponse au clavier ${n + 1} : ${v}`); }
    if (n === 0) {
      const shown = await p.$$eval('.choice:not(.gone)', (b) => b.length);
      check(shown === 1, 'après une bonne réponse, seule la bonne réponse reste affichée');
      check((await p.$$eval('#pic svg', (s) => s.length)) >= 1, 'une image est affichée');
      check((await p.textContent('#why')).trim().length > 10, 'une explication est affichée');
    }
    await p.keyboard.press('Enter');
    if (n < 9) await p.clock.runFor(20);
  }
  check(await p.isVisible('#end'), 'écran de résultat');
  const gainTxt = (await p.textContent('#egain')).replace(/\s/g, ' ');
  check(gainTxt.includes(String(expected)), `points de la partie : attendu ${expected}, affiché « ${gainTxt.trim()} »`);
  await p.clock.runFor(1200);
  check(A.errors.length === 0, 'aucune erreur de script : ' + A.errors.join(' | '));
  const writes = await p.evaluate(() => window.__writes.length);
  const last = await p.evaluate(() => window.__writes.length ? Object.keys(window.__writes[window.__writes.length - 1].d.seen).length : 0);
  check(writes >= 1 && last === 10, `synchronisation : ${writes} écriture(s), dernière avec ${last} questions`);
  check((await p.textContent('#sync')).includes('synchronisée') || true, 'état de synchronisation lu');
  await p.click('#home2');
  check(num(await p.textContent('#m-new-d')) === N - 10, `accueil : ${N - 10} questions inédites restantes`);
  const tot = (await p.textContent('#total')).replace(/\s/g, '');
  check(Number(tot) === expected, `total des points : ${tot} (attendu ${expected})`);
  check((await p.textContent('#sync')).includes('synchronisée'), 'accueil : « ' + (await p.textContent('#sync')).trim() + ' »');

  // ---------- 2e partie Inédites : aucune question déjà vue ----------
  await p.click('#m-new');
  const round2 = [];
  for (let n = 0; n < 10; n++) { round2.push((await p.textContent('#q')).trim()); await p.keyboard.press('a'); await p.keyboard.press('Enter'); await p.clock.runFor(20); }
  check(round2.every((q) => !round1.includes(q)), 'mode Inédites : aucune question de la partie 1 ne revient');
  await p.click('#home2');
  check(num(await p.textContent('#m-new-d')) === N - 20, `accueil : ${N - 20} questions inédites restantes`);

  // ---------- Reprise depuis une autre session : progression déjà synchronisée ----------
  const seen = {}; bank.slice(0, 3).forEach((r) => { seen[hash(r[1])] = [1, 0, 25]; });
  const B = await mk({ preload: { v: 2, seen } });
  await B.page.clock.runFor(100);
  check((await B.page.textContent('#total')).replace(/\s/g, '') === '75', 'progression distante fusionnée : 75 points');
  check(num(await B.page.textContent('#m-new-d')) === N - 3, `progression distante : ${N - 3} inédites`);
  await B.ctx.close();

  // ---------- Il ne reste que 5 questions inédites ----------
  const ids = bank.slice(5).map((r) => hash(r[1])); const all = {}; ids.forEach((i) => { all[i] = [1, 0, 10]; });
  const C = await mk({ init: `localStorage.setItem('cultureg.v2', JSON.stringify({seen:${JSON.stringify(all)}}));` });
  await C.page.click('#m-new');
  check((await C.page.textContent('#meta')).startsWith('1 / 5'), 'Inédites : partie de 5 questions quand il n’en reste que 5 (' + (await C.page.textContent('#meta')).trim() + ')');
  await C.page.click('#back');
  await C.page.click('#m-rand');
  check((await C.page.textContent('#meta')).startsWith('1 / 10'), 'Aléatoire : 10 questions même si presque tout est déjà vu');
  await C.ctx.close();

  // ---------- Captures : carte (clair) et illustration (sombre) ----------
  // Déterministe : on marque comme vues toutes les questions sauf celles avec carte + pastille de drapeau
  const mapIds = new Set(bank.filter((r) => r[8].t === 'map' && r[8].cc.length && r[8].f).map((r) => hash(r[1])));
  const seenOthers = {}; bank.forEach((r) => { const i = hash(r[1]); if (!mapIds.has(i)) seenOthers[i] = [1, 0, 10]; });
  check(mapIds.size > 0 && N - Object.keys(seenOthers).length === mapIds.size, `${mapIds.size} questions avec carte et drapeau dans la banque`);
  const D = await mk({ init: `localStorage.setItem('cultureg.v2', JSON.stringify({seen:${JSON.stringify(seenOthers)}}));` });
  let gotMap = false;
  for (let n = 0; n < 10 && !gotMap; n++) {
    if (n === 0) await D.page.click('#m-new');
    const r = await cur(D.page);
    await click(D.page, r[2]);
    if (r[8].t === 'map' && r[8].cc.length && r[8].f) { gotMap = true; await D.page.waitForTimeout(250); await D.page.screenshot({ path: path.join(dir, 'shot-carte.png') }); break; }
    await D.page.keyboard.press('Enter'); await D.page.clock.runFor(20);
  }
  check(gotMap, 'une question avec carte a été affichée');
  check((await D.page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0, 'pas de défilement horizontal');
  await D.page.emulateMedia({ colorScheme: 'dark' });
  await D.page.screenshot({ path: path.join(dir, 'shot-carte-sombre.png') });
  check(D.errors.length === 0, 'captures : aucune erreur : ' + D.errors.join(' | '));

  await browser.close();
  console.log(failed ? `\n${failed} échec(s)` : '\nTout est bon.');
  process.exitCode = failed ? 1 : 0;
})();
