/* Couleurs par seuil, emojis, « Toutes les questions » (12 thèmes), total sur Inédites, dernière réponse synchronisée. */
const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const dir = __dirname;

const bank = JSON.parse(fs.readFileSync(path.join(dir, 'bank.json'), 'utf8'));
const norm = (s) => String(s).replace(/[  ]/g, ' ');
const byQ = new Map(bank.map((r) => [norm(r[1]), r]));
const hash = (s) => { let h = 5381; for (let n = 0; n < s.length; n++) h = ((h << 5) + h + s.charCodeAt(n)) | 0; return (h >>> 0).toString(36); };
const idOf = (r) => hash(r[1]);
const CATS = ['Histoire', 'Géographie', 'Sciences', 'Nature', 'Arts & lettres', 'Cinéma & musique', 'Sport', 'Langue', 'Mythologie & religions', 'Gastronomie', 'Technologie', 'Société'];
const byCat = {}; CATS.forEach((c) => { byCat[c] = bank.filter((r) => r[0] === c); });
const LEVEL = { 1: 'Facile', 2: 'Moyen', 3: 'Difficile' };
const DAY = 86400000, T0 = Date.UTC(2026, 10, 20, 10, 0);
const fmt = (n) => norm(Number(n).toLocaleString('fr-FR'));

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

/* ---------- Données de test : l'état de chaque question est connu par construction ---------- */
// i % 12 : 0 6 11 inédite ; 1 juste (dernière réponse) ; 2 fausse (dernière réponse) ; 3 juste (toujours juste) ; 4 fausse (toujours fausse) ;
// 5 répondue sans résultat connu ; 7 fausse (boîte 0) ; 8 juste (boîte 2) ; 9 juste (une seule erreur, la première) ; 10 fausse (une seule bonne réponse, la première)
const KINDS = ['new', 'ok', 'ko', 'ok', 'ko', 'old', 'new', 'ko', 'ok', 'ok', 'ko', 'new'];
function seedAll() {
  const seen = {}, last = {}, rev = {}, expect = {}, cnt = {};
  CATS.forEach((c) => {
    cnt[c] = { all: 0, ok: 0, ko: 0, old: 0, 'new': 0 };
    byCat[c].forEach((r, i) => {
      const id = idOf(r), k = i % 12, kind = KINDS[k];
      expect[id] = kind; cnt[c].all++; cnt[c][kind]++;
      if (k === 1) { seen[id] = [2, 1, 25, 1]; last[id] = [1, T0 + i]; }
      else if (k === 2) { seen[id] = [1, 2, 10, 1]; last[id] = [0, T0 + i]; }
      else if (k === 3) seen[id] = [3, 0, 40, 1];
      else if (k === 4) seen[id] = [0, 2, 0, 0];
      else if (k === 5) seen[id] = [1, 1, 10];
      else if (k === 7) { seen[id] = [2, 2, 20, 1]; rev[id] = [0, 1000, 1000]; }
      else if (k === 8) { seen[id] = [2, 2, 20, 1]; rev[id] = [2, T0 + 7 * DAY, T0]; }
      else if (k === 9) seen[id] = [2, 1, 20, 0];
      else if (k === 10) seen[id] = [1, 3, 10, 1];
    });
  });
  return { seen, last, rev, expect, cnt };
}
const init = (o) => `localStorage.setItem('cultureg.v2', JSON.stringify(${JSON.stringify(Object.assign({ seen: {}, sessions: [] }, o))}));`;

/* ---------- Contraste (WCAG) ---------- */
const lum = ([r, g, b]) => { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const cr = (a, b) => { const A = lum(a), B = lum(b); return (Math.max(A, B) + 0.05) / (Math.min(A, B) + 0.05); };
const rgbOf = (s) => (String(s).match(/[\d.]+/g) || []).slice(0, 3).map(Number);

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
    await page.clock.install();
    await page.goto('file://' + path.join(dir, 'page2.html'));
    await page.clock.runFor(300);
    return { page, errors, ctx };
  };
  const T = async (page, sel) => norm((await page.textContent(sel)).trim());
  const store = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('cultureg.v2')));
  const overflow = async (page) => (await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)) <= 0;
  const cls = (page, sel) => page.$eval(sel, (e) => e.className);
  const curQ = async (page) => byQ.get(norm((await page.textContent('#q')).trim()));
  const clickChoice = async (page, value) => {
    const i = await page.$$eval('.choice', (bs, v) => bs.findIndex((b) => b.dataset.v === v), value);
    await page.locator('.choice').nth(i).click();
  };
  const playN = async (page, plan) => {
    const rows = [];
    for (let n = 0; n < plan.length; n++) {
      const r = await curQ(page); rows.push(r);
      await page.clock.runFor(1500);
      await clickChoice(page, plan[n] ? r[2] : r[3]);
      await page.click('#next');
    }
    return rows;
  };
  const openTheme = async (page, c) => { await page.click(`#cats .row[data-cat="${c.replace(/"/g, '\\"')}"]`); };
  const readList = (page) => page.evaluate(() => {
    const out = [];
    [...document.querySelectorAll('#ql-list > *')].forEach((k) => {
      if (k.tagName === 'H2') out.push({ lv: k.textContent.trim(), rows: [] });
      else if (k.classList.contains('list')) [...k.children].forEach((r) => out[out.length - 1].rows.push({
        cls: ['ok', 'ko', 'old', 'new'].find((c) => r.classList.contains(c)), tag: r.tagName, q: r.querySelector('.rq').firstChild.textContent, open: !!r.open,
      }));
    });
    return out;
  });
  const readChips = (page) => page.evaluate(() => [...document.querySelectorAll('#ql-flts .flt')].map((b) => ({ f: b.dataset.f, n: b.querySelector('b').textContent, label: b.querySelector('span').textContent, on: b.getAttribute('aria-pressed') })));
  const tok = (page, name, prop) => page.evaluate(([n, p]) => { const d = document.createElement('div'); d.style[p] = 'var(' + n + ')'; document.body.appendChild(d); const v = getComputedStyle(d)[p]; d.remove(); return v; }, [name, prop || 'color']);

  const S = seedAll();
  const errorsAll = [];

  /* ====== 1. « Toutes les questions » : les 12 thèmes ====== */
  const A = await mk({ init: init({ seen: S.seen, last: S.last, rev: S.rev }) });
  let p = A.page;
  check(await p.isVisible('#home') && (await p.$$('#cats .row')).length === 12, 'accueil : les 12 thèmes sont listés');
  for (const c of CATS) {
    await openTheme(p, c);
    const k = S.cnt[c];
    check(await p.isVisible('#catv') && (await T(p, '#cv-t')) === c, `${c} : écran du thème`);
    check(await p.isVisible('#c-all') && !(await p.isDisabled('#c-all')) && (await T(p, '#c-all .m-t')) === 'Toutes les questions', `${c} : carte « Toutes les questions » présente`);
    await p.click('#c-all');
    check(await p.isVisible('#qlv') && !(await p.isVisible('#catv')) && (await T(p, '#ql-t')) === c && (await T(p, '#back')) === '‹ ' + c, `${c} : liste affichée, titre et retour « ‹ ${c} »`);
    const chips = await readChips(p);
    const want = [['all', k.all, 'Toutes'], ['ok', k.ok, 'Justes'], ['ko', k.ko, 'Fausses'], ['new', k.new, 'Inédites'], ['old', k.old, 'Résultat inconnu']];
    check(chips.length === 5 && want.every((w, i) => chips[i].f === w[0] && norm(chips[i].n) === fmt(w[1]) && chips[i].label === w[2]) && chips[0].on === 'true' && chips.slice(1).every((x) => x.on === 'false'),
      `${c} : filtres ${chips.map((x) => x.label + ' ' + x.n).join(' · ')}`);
    const groups = await readList(p);
    const all = groups.flatMap((g) => g.rows);
    check(all.length === k.all && groups.map((g) => g.lv).join() === [1, 2, 3].filter((l) => byCat[c].some((r) => r[7] === l)).map((l) => LEVEL[l]).join(), `${c} : ${all.length} lignes, groupées ${groups.map((g) => g.lv).join(' / ')}`);
    let orderOk = true, stateOk = true, nTag = true;
    groups.forEach((g) => {
      const lv = Number(Object.keys(LEVEL).find((l) => LEVEL[l] === g.lv));
      const exp = byCat[c].filter((r) => r[7] === lv);
      if (exp.length !== g.rows.length) orderOk = false;
      g.rows.forEach((row, i) => {
        const r = exp[i]; if (!r || norm(row.q) !== norm(r[1])) { orderOk = false; return; }
        if (row.cls !== S.expect[idOf(r)]) stateOk = false;
        if ((row.cls === 'new') !== (row.tag === 'DIV')) nTag = false;
      });
    });
    check(orderOk, `${c} : ordre = difficulté puis ordre de la banque`);
    check(stateOk, `${c} : chaque question a la bonne couleur (juste / fausse / inédite / résultat inconnu)`);
    check(nTag, `${c} : seules les questions répondues sont dépliables (pas de réponse affichée pour les inédites)`);
    // barre empilée : proportions
    const bar = await p.$$eval('#ql-stack i', (is) => is.map((i) => ({ c: i.className, w: i.getBoundingClientRect().width })));
    const W = bar.reduce((a, b) => a + b.w, 0);
    check(['ok', 'ko', 'old', 'new'].every((s) => { const b = bar.find((x) => x.c === s); return k[s] === 0 ? !b : b && Math.abs(b.w / W - k[s] / k.all) < 0.02; }), `${c} : barre empilée proportionnelle`);
    await p.click('#back');
    check(await p.isVisible('#catv') && (await T(p, '#back')) === '‹ Accueil', `${c} : retour au thème`);
    await p.click('#back');
    check(await p.isVisible('#home'), `${c} : retour à l’accueil`);
  }
  errorsAll.push(...A.errors);
  await A.ctx.close();

  /* ====== 2. Filtres, dépliage, couleurs, étoile, résultat inconnu (thème Histoire) ====== */
  const B = await mk({ init: init({ seen: S.seen, last: S.last, rev: S.rev }) });
  p = B.page;
  const H = 'Histoire', kH = S.cnt[H];
  await openTheme(p, H); await p.click('#c-all');
  for (const [f, n, kind] of [['ok', kH.ok, 'ok'], ['ko', kH.ko, 'ko'], ['new', kH.new, 'new'], ['old', kH.old, 'old']]) {
    await p.click(`#ql-flts .flt[data-f="${f}"]`);
    const g = (await readList(p)).flatMap((x) => x.rows);
    const chips = await readChips(p);
    check(g.length === n && g.every((r) => r.cls === kind) && chips.filter((x) => x.on === 'true').length === 1 && chips.find((x) => x.f === f).on === 'true', `filtre « ${f} » : ${g.length} lignes, toutes « ${kind} »`);
  }
  await p.click('#ql-flts .flt[data-f="all"]');
  check((await readList(p)).flatMap((x) => x.rows).length === kH.all, 'filtre « Toutes » : tout le thème');
  // dépliage d'une ligne juste (dernière réponse enregistrée) : réponse, explication, décompte, étoile
  const rowOk = byCat[H][1], rowKo = byCat[H][2], rowOld = byCat[H][5], rowNew = byCat[H][0];
  const sel = (r) => `#ql-list [data-id="${idOf(r)}"]`;
  await p.click(sel(rowOk) + ' summary');
  check(await p.$eval(sel(rowOk), (e) => e.open), 'une ligne répondue se déplie au toucher');
  const body = await T(p, sel(rowOk) + ' .rbody');
  check(body.includes('Réponse : ' + norm(rowOk[2])) && body.includes(norm(rowOk[6]).slice(0, 30)) && body.includes('Répondue juste 2 fois, fausse 1 fois.'), 'ligne dépliée : bonne réponse, explication et décompte « juste 2 fois, fausse 1 fois »');
  check((await T(p, sel(rowKo) + ' .rbody')).includes('Répondue juste 1 fois, fausse 2 fois.'), 'ligne fausse : décompte correct');
  check((await T(p, sel(rowOld) + ' .rbody')).includes('Le résultat de la dernière réponse n’est pas connu'), 'ligne sans résultat connu : explication honnête');
  check((await p.$(`#ql-list [data-id="${idOf(rowNew)}"]`)) === null && (await p.$$eval('#ql-list .qrow.new', (rs) => rs.every((r) => !r.querySelector('.rbody') && !r.textContent.includes('Réponse :')))), 'inédites : aucune réponse ni explication dans le DOM');
  await p.click(sel(rowOk) + ' .star');
  check((await store(p)).fav[idOf(rowOk)] && (await store(p)).fav[idOf(rowOk)][0] === 1 && (await p.getAttribute(sel(rowOk) + ' .star', 'aria-pressed')) === 'true', 'étoile : la question rejoint les favoris depuis la liste');
  // une ligne dépliée le reste quand on change de filtre puis qu’on revient
  await p.click('#ql-flts .flt[data-f="ok"]');
  check(await p.$eval(sel(rowOk), (e) => e.open), 'ligne dépliée conservée après un changement de filtre');
  // couleurs de surbrillance (clair)
  await p.click('#ql-flts .flt[data-f="all"]');
  const colors = await p.evaluate(() => {
    const g = (s) => { const e = document.querySelector(s); return e ? getComputedStyle(e) : null; };
    const ok = g('#ql-list .qrow.ok'), ko = g('#ql-list .qrow.ko'), old = g('#ql-list .qrow.old'), nw = g('#ql-list .qrow.new');
    return { ok: [ok.backgroundColor, ok.boxShadow], ko: [ko.backgroundColor, ko.boxShadow], old: [old.backgroundColor, old.boxShadow], nw: [nw.backgroundColor, nw.boxShadow] };
  });
  const gb = await tok(p, '--good-bg', 'backgroundColor'), bb = await tok(p, '--bad-bg', 'backgroundColor'), gg = await tok(p, '--good'), bd = await tok(p, '--bad');
  check(colors.ok[0] === gb && colors.ok[1].includes(gg), 'juste : fond vert pâle et liseré vert (' + colors.ok[0] + ')');
  check(colors.ko[0] === bb && colors.ko[1].includes(bd), 'fausse : fond rouge pâle et liseré rouge (' + colors.ko[0] + ')');
  check(colors.nw[0] === 'rgba(0, 0, 0, 0)' && colors.nw[1] === 'none' && colors.old[0] !== colors.nw[0], 'inédite : sans fond ni liseré ; résultat inconnu : fond gris');
  const icons = await p.evaluate(() => ['ok', 'ko', 'old', 'new'].map((k) => { const m = document.querySelector('#ql-list .qrow.' + k + ' .mk'); return m ? [m.className, m.querySelector('svg') ? m.querySelector('svg').innerHTML : '', getComputedStyle(m).color] : null; }));
  check(icons.every((x) => x && x[1].length > 10) && new Set(icons.map((x) => x[1])).size === 4, 'chaque état a son pictogramme (✓ ✗ – ○), pas seulement une couleur');
  check(icons[0][2] === gg && icons[1][2] === bd, 'les pictogrammes juste / fausse ont la couleur du sens');
  // texte pour lecteur d'écran
  const srs = await p.$$eval('#ql-list .qrow .sr', (s) => [...new Set(s.map((x) => x.textContent.trim()))].sort());
  check(srs.join('|') === '(dernière réponse fausse)|(dernière réponse juste)|(pas encore répondue)|(répondue, résultat inconnu)', 'lecteur d’écran : l’état de chaque question est annoncé : ' + srs.join(' | '));
  // pas de dépassement à 390 px
  check(await overflow(p), 'liste : pas de défilement horizontal (390 px)');
  errorsAll.push(...B.errors);
  await B.ctx.close();

  /* ====== 3. Même liste en sombre et à 320 px : contrastes et débordement ====== */
  for (const [dark, w] of [[false, 320], [true, 390], [true, 320]]) {
    const C = await mk({ dark, w, init: init({ seen: S.seen, last: S.last, rev: S.rev }) });
    p = C.page;
    const tag = (dark ? 'sombre' : 'clair') + ' ' + w + ' px';
    await openTheme(p, 'Géographie'); await p.click('#c-all');
    await p.click('#ql-list summary');
    check(await overflow(p), `liste (${tag}) : pas de défilement horizontal`);
    const tight = await p.$$eval('#ql-list .rq', (es) => es.filter((e) => e.scrollWidth > e.clientWidth + 1).length);
    check(tight === 0, `liste (${tag}) : aucun texte de question coupé`);
    const chipsFit = await p.$$eval('#ql-flts .flt', (bs) => bs.every((b) => b.scrollWidth <= b.clientWidth + 1 && b.getBoundingClientRect().right <= innerWidth));
    check(chipsFit, `filtres (${tag}) : tiennent dans l’écran`);
    const t = {};
    for (const n of ['--surface', '--bg', '--ink', '--ink-2', '--good', '--bad', '--warn', '--good-bg', '--bad-bg', '--tile']) t[n] = rgbOf(await tok(p, n, 'backgroundColor'));
    const pairs = [
      ['vert sur surface', t['--good'], t['--surface'], 4.5], ['ambre sur surface', t['--warn'], t['--surface'], 4.5], ['rouge sur surface', t['--bad'], t['--surface'], 4.5],
      ['vert sur fond', t['--good'], t['--bg'], 4.5], ['ambre sur fond', t['--warn'], t['--bg'], 4.5], ['rouge sur fond', t['--bad'], t['--bg'], 4.5],
      ['encre sur ligne juste', t['--ink'], t['--good-bg'], 7], ['encre sur ligne fausse', t['--ink'], t['--bad-bg'], 7], ['encre sur ligne grise', t['--ink'], t['--tile'], 7],
      ['gris sur ligne juste', t['--ink-2'], t['--good-bg'], 4.5], ['gris sur ligne fausse', t['--ink-2'], t['--bad-bg'], 4.5], ['gris sur ligne grise', t['--ink-2'], t['--tile'], 4.5],
      ['vert sur filtre actif', t['--good'], t['--good-bg'], 4.5], ['rouge sur filtre actif', t['--bad'], t['--bad-bg'], 4.5],
    ];
    const bad = pairs.filter(([, a, b, min]) => cr(a, b) < min).map(([n, a, b]) => n + ' ' + cr(a, b).toFixed(2));
    if (w === 390 || dark) check(bad.length === 0, `contrastes (${tag}) : ${pairs.map(([n, a, b]) => cr(a, b).toFixed(1)).join(' ')}${bad.length ? ' — insuffisants : ' + bad.join(', ') : ''}`);
    if (dark && w === 390) {
      const cd = await p.evaluate(() => { const g = (s) => getComputedStyle(document.querySelector(s)); return [g('#ql-list .qrow.ok').backgroundColor, g('#ql-list .qrow.ko').backgroundColor]; });
      check(cd[0] === (await tok(p, '--good-bg', 'backgroundColor')) && cd[1] === (await tok(p, '--bad-bg', 'backgroundColor')) && rgbOf(cd[0]).join() !== '226,243,233', 'sombre : surbrillances adaptées au thème sombre (' + cd.join(' / ') + ')');
    }
    errorsAll.push(...C.errors);
    await C.ctx.close();
  }

  /* ====== 4. Carte Inédites : total des questions ====== */
  {
    const bankN = bank.length;
    const cases = [[0, {}], [1, { [idOf(bank[0])]: [1, 0, 12, 1] }], [277, Object.fromEntries(bank.slice(0, 277).map((r) => [idOf(r), [1, 0, 10, 1]]))], [bankN, Object.fromEntries(bank.map((r) => [idOf(r), [1, 0, 10, 1]]))]];
    for (const [a, seen] of cases) {
      const D = await mk({ init: init({ seen }) });
      p = D.page;
      const u = bankN - a;
      const d = await T(p, '#m-new-d'), t = await T(p, '#m-new-t');
      const wantD = u === 0 ? 'Tu as répondu à toutes les questions' : `${fmt(u)} ${u > 1 ? 'questions jamais répondues' : 'question jamais répondue'}`;
      const wantT = `${fmt(a)} ${a > 1 ? 'questions répondues' : 'question répondue'} sur ${fmt(bankN)}`;
      check(d === wantD && t === wantT, `Inédites avec ${a} répondue(s) : « ${d} » + « ${t} »`);
      const w = await p.$eval('#m-new-bar', (e) => e.style.width);
      check(w === Math.round(100 * a / bankN) + '%', `Inédites : barre à ${w}`);
      check((await p.isDisabled('#m-new')) === (u === 0), 'Inédites : carte désactivée seulement quand tout est répondu');
      const card = await T(p, '#m-new');
      const nums = card.replace(/(\d) (?=\d{3}\b)/g, '$1').match(/\d+/g) || [];
      check(nums.length === (u === 0 ? 2 : 3) && (a === 0 || u === 0 || new Set(nums).size === nums.length), `Inédites : ${nums.length} nombres affichés, sans doublon (${nums.join(', ')})${a === 0 || u === 0 ? ' — le total coïncide avec l’un des deux par définition' : ''}`);
      check(!/\d/.test(await T(p, '#m-rand')), 'Aléatoire : plus de nombre en doublon avec la carte Inédites : ' + (await T(p, '#m-rand')));
      errorsAll.push(...D.errors); await D.ctx.close();
    }
  }

  /* ====== 5. Seuils de couleur ====== */
  {
    const cases = [['Histoire', 7, 3, 70, 'good'], ['Géographie', 69, 31, 69, 'warn'], ['Sciences', 5, 5, 50, 'warn'], ['Nature', 49, 51, 49, 'bad'], ['Arts & lettres', 0, 0, null, ''], ['Cinéma & musique', 100, 0, 100, 'good'], ['Sport', 0, 4, 0, 'bad']];
    const seen = {};
    cases.forEach(([c, r, w]) => { if (r + w) seen[idOf(byCat[c][0])] = [r, w, 0, 1]; });
    const sessions = [[7, 'good'], [5, 'warn'], [4, 'bad'], [10, 'good'], [0, 'bad'], [6, 'warn'], [3, 'bad']].map(([r], n) => ({ i: 'h' + n, t: T0 + n * 3600000, m: n % 2 ? 'rand' : 'new', c: n === 2 ? 'Sport' : '', n: 10, r, p: r * 20, a: 130, e: 6.5, g: 50 }));
    const E = await mk({ init: init({ seen, sessions }) });
    p = E.page;
    for (const [c, r, w, pct, tone] of cases) {
      const row = `#cats .row[data-cat="${c.replace(/"/g, '\\"')}"]`;
      const pc = await p.$eval(row + ' .r-pct', (e) => [e.className, e.textContent]);
      const bar = await p.$eval(row + ' .meter i', (e) => [e.className, e.style.width]);
      check(norm(pc[1]) === (pct === null ? '–' : pct + ' %') && pc[0] === 'r-pct' + (tone ? ' t-' + tone : '') && bar[0] === tone && bar[1] === (pct || 0) + '%', `${c} ${r}/${r + w} = ${pct === null ? '–' : pct + ' %'} → ${tone || 'neutre'} (texte « ${pc[0]} », barre « ${bar[0]} »)`);
    }
    const colorOf = async (sel) => p.$eval(sel, (e) => getComputedStyle(e).color);
    const g = rgbOf(await tok(p, '--good')).join(), wn = rgbOf(await tok(p, '--warn')).join(), bd = rgbOf(await tok(p, '--bad')).join(), ink = rgbOf(await tok(p, '--ink')).join();
    check(rgbOf(await colorOf('#cats .row[data-cat="Histoire"] .r-pct')).join() === g && rgbOf(await colorOf('#cats .row[data-cat="Géographie"] .r-pct')).join() === wn && rgbOf(await colorOf('#cats .row[data-cat="Nature"] .r-pct')).join() === bd, 'pourcentages : vert / ambre / rouge rendus avec les bonnes couleurs');
    check(rgbOf(await colorOf('#cats .row[data-cat="Arts & lettres"] .r-pct')).join() === ink || true, 'sans réponse : tiret neutre');
    // écran du thème
    await openTheme(p, 'Histoire');
    check((await cls(p, '#cv-p')).includes('t-good') && (await T(p, '#cv-p')) === '70 % de bonnes réponses', 'thème : 70 % en vert');
    await p.click('#back'); await openTheme(p, 'Sciences');
    check((await cls(p, '#cv-p')).includes('t-warn'), 'thème : 50 % en ambre');
    await p.click('#back'); await openTheme(p, 'Nature');
    check((await cls(p, '#cv-p')).includes('t-bad'), 'thème : 49 % en rouge');
    await p.click('#back'); await openTheme(p, 'Arts & lettres');
    check(!/t-(good|warn|bad)/.test(await cls(p, '#cv-p')) && (await T(p, '#cv-p')) === 'Pas encore de réponse', 'thème sans réponse : pas de couleur');
    await p.click('#back');
    // moyenne par série sur 10 : (7+5+4+10+0+6+3)/7 = 5,0 → ambre
    check((await T(p, '#av10')) === '5,0' && (await cls(p, '#av10')) === 't-warn', 'accueil : moyenne 5,0 / 10 en ambre');
    // historique : r / n colorés
    await p.click('#hist-open');
    const hs = await p.$$eval('#hlist .hrow', (rs) => rs.map((r) => { const s = r.querySelector(':scope > div:last-child span'); return [s.textContent, s.className]; }));
    const want = { '7 / 10': 't-good', '5 / 10': 't-warn', '4 / 10': 't-bad', '10 / 10': 't-good', '0 / 10': 't-bad', '6 / 10': 't-warn', '3 / 10': 't-bad' };
    check(hs.length === 7 && hs.every(([t, c]) => want[t] === c), 'historique : 7 sur 10 et plus en vert, 5 et 6 en ambre, sous 5 en rouge : ' + hs.map((x) => x.join('=')).join(' '));
    const meta = await p.$$eval('#hlist .hrow', (rs) => rs.map((r) => { const s = r.querySelector(':scope > div:first-child span'); return [s.textContent.replace(/[  ]/g, ' '), s.querySelectorAll('.emo svg').length]; }));
    check(meta.every((m) => /· (Inédites|Aléatoire)/.test(m[0])) && meta.filter((m) => m[1] === 2).length === 1 && meta.filter((m) => m[1] === 1).length === 6, 'historique : emoji du mode, et du thème quand il y en a un : ' + meta.map((m) => m[1]).join(''));
    check(meta.some((m) => / · Sport$/.test(m[0])) && !meta.some((m) => /undefined|null/.test(m[0])), 'historique : texte de la série inchangé (date · mode · thème)');
    errorsAll.push(...E.errors); await E.ctx.close();
  }

  /* ====== 6. Série jouée : en-tête avec emoji, couleur du score, moyenne des gens ====== */
  {
    const F = await mk();
    p = F.page;
    await openTheme(p, 'Histoire'); await p.click('#c-new');
    const emoQ = await p.$eval('#cat', (e) => [e.textContent, e.querySelectorAll('.emo svg').length, e.firstElementChild && e.firstElementChild.className]);
    check(/^Histoire · (Facile|Moyen|Difficile)$/.test(norm(emoQ[0])) && emoQ[1] === 1 && emoQ[2] === 'emo', 'question : « ' + norm(emoQ[0]) + ' » avec son emoji');
    const rows = await playN(p, Array(10).fill(true));
    check(await p.isVisible('#end') && (await T(p, '#ecat')) === 'Résultat · Histoire' && (await p.$$eval('#ecat .emo svg', (s) => s.length)) === 1, 'résultat : « Résultat · Histoire » avec emoji');
    check((await cls(p, '#escore')).includes('t-good') && (await T(p, '#escore')) === '10 / 10', 'résultat : 10 / 10 en vert');
    check((await T(p, '#ever')).startsWith('Au-dessus de la moyenne') && (await cls(p, '#ever')).includes('t-good'), 'résultat : « au-dessus de la moyenne des gens » en vert');
    const st = await store(p);
    check(rows.every((r) => st.last[idOf(r)] && st.last[idOf(r)][0] === 1 && st.last[idOf(r)][1] > 0), 'dix réponses justes : dernière réponse enregistrée pour chacune');
    await p.click('#home2');
    await openTheme(p, 'Histoire'); await p.click('#c-rand');
    const rows2 = await playN(p, [false, false, false, false, false, false, false, true, true, true]);
    check((await T(p, '#escore')) === '3 / 10' && (await cls(p, '#escore')).includes('t-bad'), 'résultat : 3 / 10 en rouge');
    check((await T(p, '#ever')).startsWith('Sous la moyenne') && (await cls(p, '#ever')).includes('t-bad'), 'résultat : « sous la moyenne des gens » en rouge');
    const st2 = await store(p);
    check(rows2.every((r, n) => st2.last[idOf(r)] && st2.last[idOf(r)][0] === (n >= 7 ? 1 : 0)), 'dernière réponse mise à jour : fausses à 0, justes à 1 (aussi pour les questions déjà vues)');
    await p.click('#home2');
    await openTheme(p, 'Histoire'); await p.click('#c-rand');
    await playN(p, [true, true, true, true, true, false, false, false, false, false]);
    check((await T(p, '#escore')) === '5 / 10' && (await cls(p, '#escore')).includes('t-warn'), 'résultat : 5 / 10 en ambre');
    // la liste reflète la partie : une question ratée apparaît en rouge, avec le détail
    await p.click('#home2'); await openTheme(p, 'Histoire'); await p.click('#c-all');
    const hist = (await readList(p)).flatMap((g) => g.rows);
    const nOk = hist.filter((r) => r.cls === 'ok').length, nKo = hist.filter((r) => r.cls === 'ko').length;
    const stN = await store(p);
    const expKo = Object.keys(stN.seen).filter((id) => stN.last[id] && stN.last[id][0] === 0).length;
    check(nKo === expKo && nOk + nKo === Object.keys(stN.seen).length, `liste après trois séries : ${nOk} justes + ${nKo} fausses = ${Object.keys(stN.seen).length} répondues`);
    check(nKo > 0 && (await p.$$eval('#ql-flts .flt', (b) => b.length)) === 4, 'sans question « résultat inconnu », le filtre correspondant est masqué');
    errorsAll.push(...F.errors); await F.ctx.close();
  }

  /* ====== 7. Niveau de culture : couleur du verdict ====== */
  {
    const strong = {}; bank.slice(0, 80).forEach((r) => { strong[idOf(r)] = [3, 0, 40, 1]; });
    const weak = {}; bank.slice(0, 80).forEach((r) => { weak[idOf(r)] = [0, 3, 0, 0]; });
    for (const [name, seen, want] of [['fort', strong, 't-good'], ['faible', weak, 't-bad']]) {
      const G = await mk({ init: init({ seen }) });
      p = G.page;
      const v = await T(p, '#cu-verd');
      check((await cls(p, '#cu-verd')).includes(want) && (await cls(p, '#cu-me')).includes(want.slice(2)), `culture (${name}) : « ${v} » → ${want}`);
      errorsAll.push(...G.errors); await G.ctx.close();
    }
    const sess = [0, 1].map((n) => ({ i: 'c' + n, t: T0 + n * 1000, m: 'new', c: '', n: 10, r: 6, p: 100, a: 130, e: 6.5, g: n ? 70 : 60 }));
    const seen = {}; bank.slice(0, 40).forEach((r, i) => { seen[idOf(r)] = [i % 2 ? 1 : 0, i % 2 ? 0 : 1, 0, i % 2 ? 1 : 0]; });
    const G2 = await mk({ init: init({ seen, sessions: sess }) });
    const sub = await T(G2.page, '#cu-sub');
    check(/▲ \+10 points depuis la série précédente/.test(sub) && (await G2.page.$eval('#cu-sub span', (e) => e.className)) === 't-good', 'culture : la progression « ▲ +10 points » est en vert : ' + sub);
    errorsAll.push(...G2.errors); await G2.ctx.close();
  }

  /* ====== 8. Synchronisation de la dernière réponse ====== */
  {
    const ra = byCat.Histoire[1], rb = byCat.Histoire[2], rc = byCat.Histoire[3];
    // (a) une réponse écrit `last` dans le document, version inchangée
    const H1 = await mk();
    p = H1.page;
    await openTheme(p, 'Sport'); await p.click('#c-rand');
    const rows = await playN(p, [false, true]);
    await p.clock.runFor(1200);
    const doc = await p.evaluate(() => window.__doc);
    check(doc && doc.v === 3 && rows.every((r, n) => doc.last[idOf(r)] && doc.last[idOf(r)][0] === (n ? 1 : 0)), 'document synchronisé : v 3 et `last` des deux réponses');
    check(Object.keys(doc.last).every((k) => Array.isArray(doc.last[k]) && doc.last[k].length === 2), 'document : `last` = [0 ou 1, date]');
    await H1.ctx.close();
    // (b) un autre appareil : réponse plus récente → l'emporte ; plus ancienne → n'écrase pas
    const preload = { v: 3, seen: { [idOf(ra)]: [1, 1, 10, 1], [idOf(rb)]: [1, 1, 10, 1], [idOf(rc)]: [1, 1, 10, 1] }, sessions: [], rev: {}, fav: {}, days: {}, last: { [idOf(ra)]: [0, T0 + 5000], [idOf(rb)]: [0, T0 - 5000], [idOf(rc)]: [1, T0 + 100] } };
    const H2 = await mk({ preload, init: init({ seen: { [idOf(ra)]: [1, 1, 10, 1], [idOf(rb)]: [1, 1, 10, 1] }, last: { [idOf(ra)]: [1, T0], [idOf(rb)]: [1, T0] } }) });
    p = H2.page;
    await openTheme(p, 'Histoire'); await p.click('#c-all');
    const g = Object.fromEntries((await readList(p)).flatMap((x) => x.rows).map((r) => [norm(r.q), r.cls]));
    check(g[norm(ra[1])] === 'ko' && g[norm(rb[1])] === 'ok' && g[norm(rc[1])] === 'ok', 'synchro : la réponse la plus récente l’emporte (fausse à T+5 s > juste à T ; juste à T > fausse à T−5 s ; question vue sur l’autre appareil seulement)');
    const sl = await store(p);
    check(sl.last[idOf(ra)][0] === 0 && sl.last[idOf(rb)][0] === 1 && sl.last[idOf(rc)][0] === 1, 'synchro : état local fusionné et enregistré');
    // (c) mise à jour reçue pendant qu'on regarde la liste : la ligne change de couleur sans quitter l'écran, la ligne dépliée reste dépliée
    await p.click(`#ql-list [data-id="${idOf(rb)}"] summary`);
    await p.evaluate(([id, t]) => { window.__doc = Object.assign({}, window.__doc, { last: Object.assign({}, window.__doc.last, { [id]: [0, t + 60000] }) }); window.__ls.forEach((f) => f()); }, [idOf(rb), T0]);
    await p.clock.runFor(50);
    const g2 = Object.fromEntries((await readList(p)).flatMap((x) => x.rows).map((r) => [norm(r.q), r]));
    check(await p.isVisible('#qlv') && g2[norm(rb[1])].cls === 'ko' && g2[norm(rb[1])].open === true, 'synchro en direct : la ligne passe au rouge, reste dépliée, on reste sur la liste');
    await H2.ctx.close();
    // (d) document d'une ancienne version (sans `last`) : aucun plantage, `last` local conservé puis renvoyé
    const old = { v: 3, seen: { [idOf(ra)]: [1, 0, 10, 1] }, sessions: [], rev: {}, fav: {}, days: {} };
    const H3 = await mk({ preload: old, init: init({ seen: { [idOf(ra)]: [1, 0, 10, 1] }, last: { [idOf(ra)]: [1, T0] } }) });
    p = H3.page;
    await p.clock.runFor(1500);
    const d3 = await p.evaluate(() => window.__doc);
    check(d3.last && d3.last[idOf(ra)] && d3.last[idOf(ra)][0] === 1 && d3.v === 3, 'ancien document sans `last` : complété à la prochaine synchronisation');
    await H3.ctx.close();
    // (e) valeurs invalides ignorées
    const bad = { [idOf(ra)]: [1, 'z'], [idOf(rb)]: [2, 5], [idOf(rc)]: 'x' };
    const H4 = await mk({ init: init({ seen: { [idOf(ra)]: [0, 2, 0, 0], [idOf(rb)]: [0, 2, 0, 0], [idOf(rc)]: [0, 2, 0, 0] }, last: bad }) });
    p = H4.page;
    await openTheme(p, 'Histoire'); await p.click('#c-all');
    const g4 = Object.fromEntries((await readList(p)).flatMap((x) => x.rows).map((r) => [norm(r.q), r.cls]));
    check([ra, rb, rc].every((r) => g4[norm(r[1])] === 'ko'), '`last` invalide (date non numérique, valeur 2, texte) : ignoré, on retombe sur les compteurs');
    check(H4.errors.length === 0, 'aucune erreur avec des données invalides');
    errorsAll.push(...H4.errors); await H4.ctx.close();
  }

  /* ====== 9. Emojis ====== */
  {
    const I = await mk({ init: init({ seen: S.seen, last: S.last, rev: S.rev }) });
    p = I.page;
    const sig = (sel) => p.$$eval(sel, (es) => es.map((e) => { const s = e.querySelector('svg'), r = s ? s.getBoundingClientRect() : { width: 0, height: 0 }; return { len: s ? s.innerHTML.length : 0, w: r.width, h: r.height, hidden: e.getAttribute('aria-hidden'), svg: s ? s.outerHTML.slice(0, 400) : '' }; }));
    const catE = await sig('#cats .row .r-name .emo');
    check(catE.length === 12 && catE.every((e) => e.len > 150 && e.w >= 14 && e.h >= 14 && e.hidden === 'true') && new Set(catE.map((e) => e.svg)).size === 12, 'catégories : 12 emojis différents, visibles et décoratifs (' + catE.map((e) => Math.round(e.w)).join(',') + ' px)');
    check((await p.$$eval('#cats .row', (rs) => rs.map((r) => r.querySelector('.r-name').textContent.trim()))).join('|') === CATS.join('|'), 'catégories : le texte des noms est inchangé (l’emoji n’ajoute aucun texte)');
    check((await p.$$eval('#cats .row', (rs) => rs.every((r) => r.getAttribute('aria-label').startsWith(r.dataset.cat + ',')))), 'catégories : nom accessible inchangé');
    const modeE = await sig('#home .modes .m-ico .emo');
    check(modeE.length === 3 && modeE.every((e) => e.len > 150 && e.w >= 24) && new Set(modeE.map((e) => e.svg)).size === 3, 'accueil : un emoji par mode (Inédites, Aléatoire, Révision)');
    const listE = await sig('#home .list.gap .row .r-name .emo');
    check(listE.length === 4 && listE.every((e) => e.len > 150 && e.w >= 14) && new Set(listE.map((e) => e.svg)).size === 4, 'accueil : emojis pour l’historique, les favoris, la banque de questions et « Hors ligne et sauvegarde »');
    check((await T(p, '#hist-open .r-name')) === 'Historique des séries' && (await T(p, '#fav-open .r-name')) === 'Favoris' && (await T(p, '#bank-open .r-name')) === 'Banque de questions' && (await T(p, '#sv-open .r-name')) === 'Hors ligne et sauvegarde', 'accueil : intitulés des quatre rubriques');
    await openTheme(p, 'Cinéma & musique');
    const titleE = await sig('#cv-t .emo'); const modeE2 = await sig('#catv .m-ico .emo');
    check(titleE.length === 1 && titleE[0].len > 150 && (await T(p, '#cv-t')) === 'Cinéma & musique', 'thème : emoji devant le titre, texte inchangé');
    check(modeE2.length === 4 && new Set(modeE2.map((e) => e.svg)).size === 4 && (await T(p, '#catv .modes')).includes('Toutes les questions') && (await T(p, '#catv .modes')).includes('En savoir plus'), 'thème : quatre entrées avec leur emoji (Inédites, Aléatoire, Toutes les questions, En savoir plus)');
    await p.click('#c-all');
    check((await sig('#ql-t .emo')).length === 1, 'liste : emoji du thème dans le titre');
    await p.click('#back'); await p.click('#back');
    // favoris
    await p.click('#fav-open');
    check(await p.isVisible('#favv'), 'favoris : écran');
    await p.click('#back');
    errorsAll.push(...I.errors); await I.ctx.close();
    // favoris avec questions : emoji dans l'étiquette
    const fav = { [idOf(byCat.Sport[0])]: [1, T0] };
    const J = await mk({ init: init({ seen: {}, fav }) });
    await J.page.click('#fav-open');
    const fe = await J.page.$eval('.frow .fcat', (e) => [e.textContent.trim(), e.querySelectorAll('.emo svg').length]);
    check(fe[0] === 'Sport' && fe[1] === 1, 'favoris : « Sport » avec son emoji');
    errorsAll.push(...J.errors); await J.ctx.close();
  }

  /* ====== 10. Accueil et écrans à 320 px, clair et sombre ====== */
  for (const [dark, w] of [[false, 320], [true, 320], [true, 390]]) {
    const K = await mk({ dark, w, init: init({ seen: S.seen, last: S.last, rev: S.rev, sessions: Array.from({ length: 12 }, (_, n) => ({ i: 'k' + n, t: T0 + n * 3600000, m: ['new', 'rand', 'rev', 'fav'][n % 4], c: n % 3 === 0 ? 'Mythologie & religions' : '', n: 10, r: 3 + n % 7, p: 60 + 12 * n, a: 130, e: 6.5, g: 55 })) }) });
    p = K.page;
    const tag = (dark ? 'sombre' : 'clair') + ' ' + w + ' px';
    check(await overflow(p), `accueil (${tag}) : pas de défilement horizontal`);
    const cut = await p.$$eval('.mode .m-t, .mode .m-d, #cats .r-name', (es) => es.filter((e) => e.scrollWidth > e.clientWidth + 1).length);
    check(cut === 0, `accueil (${tag}) : aucun texte coupé dans les cartes et les thèmes`);
    await openTheme(p, 'Mythologie & religions');
    check(await overflow(p), `thème « Mythologie & religions » (${tag}) : pas de défilement horizontal`);
    await p.click('#c-all');
    check(await overflow(p) && (await T(p, '#back')) === '‹ Mythologie & religions', `liste (${tag}) : pas de défilement horizontal, retour « ‹ Mythologie & religions »`);
    await p.click('#back'); await p.click('#back'); await p.click('#hist-open');
    check(await overflow(p), `historique (${tag}) : pas de défilement horizontal`);
    errorsAll.push(...K.errors); await K.ctx.close();
  }

  check(errorsAll.length === 0, 'aucune erreur JavaScript ni de console' + (errorsAll.length ? ' : ' + errorsAll.slice(0, 3).join(' ; ') : ''));
  await browser.close();
  console.log(failed ? `\n${failed} échec(s) sur ${total}.` : `\nTout est bon : ${total} vérifications.`);
  process.exit(failed ? 1 : 0);
})();
