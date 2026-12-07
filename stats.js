(function () {
  'use strict';
  /* Statistiques du quiz : difficulté estimée, niveau de culture, niveaux de jeu.
     Ce ne sont pas des données mesurées sur une population réelle : c'est un modèle.
     Chaque question appartient à l'un des trois niveaux de difficulté. Une personne de « compétence » θ
     répond juste avec la probabilité 0,25 + 0,75 × logistique(θ − b), où 0,25 est la chance de tomber
     juste au hasard parmi quatre choix et b dépend du niveau de la question. La population est supposée
     répartie selon une loi normale centrée réduite : sa moyenne donne le taux de réussite moyen de chaque
     niveau, d'où la « moyenne des gens » sur une série. La compétence d'un joueur est estimée par
     la moyenne a posteriori (a priori : la population), d'où son rang dans la population. */
  var G = 0.25, D = 1.2;                    // chance au hasard ; sensibilité à la compétence
  var B = { 1: -1.46, 2: 0.03, 3: 1.46 };   // calés pour 85 %, 62 % et 40 % de réussite moyenne
  var BON = { 1: 6, 2: 5, 3: 4 };           // bonus de rapidité moyen d'une bonne réponse (sur 10)
  var MULT = { 1: 1, 2: 1.5, 3: 2 };
  var TH = [], PR = [], k, sum = 0;
  for (k = -40; k <= 40; k++) { TH.push(k / 10); var w0 = Math.exp(-k * k / 200); PR.push(w0); sum += w0; }
  PR = PR.map(function (w) { return w / sum; });

  function P(l, th) { return G + (1 - G) / (1 + Math.exp(-D * (th - B[l]))); }
  var SUC = {};
  [1, 2, 3].forEach(function (l) { var m = 0; for (var i = 0; i < TH.length; i++) m += PR[i] * P(l, TH[i]); SUC[l] = m; });

  /* Moyenne attendue pour une liste de niveaux de questions : bonnes réponses et points. */
  function expected(levels) {
    var right = 0, pts = 0;
    levels.forEach(function (l) { right += SUC[l]; pts += SUC[l] * (10 + BON[l]) * MULT[l]; });
    return { right: right, pts: pts };
  }

  function cdf(x) {
    var t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989423 * Math.exp(-x * x / 2);
    var p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return x > 0 ? 1 - p : p;
  }

  /* Compétence de référence pour des questions données : celle dont la réussite attendue égale la réussite moyenne des gens sur ces mêmes questions.
     Elle vaut presque 0 pour un mélange équilibré ; elle monte si les questions sont surtout difficiles et descend si elles sont surtout faciles.
     Le rang est mesuré par rapport à elle : qui réussit autant que la moyenne des gens est au rang 50, et le message de niveau ne contredit jamais
     la comparaison « toi / moyenne nationale estimée » affichée à côté. */
  function refTheta(R, W) {
    var lo = -4, hi = 4, i, l, mid, s;
    for (i = 0; i < 30; i++) {
      mid = (lo + hi) / 2; s = 0;
      for (l = 1; l <= 3; l++) s += ((R[l] || 0) + (W[l] || 0)) * (P(l, mid) - SUC[l]);
      if (s < 0) lo = mid; else hi = mid;
    }
    return (lo + hi) / 2;
  }

  /* R[l], W[l] : bonnes et mauvaises réponses (éventuellement fractionnaires) par niveau de difficulté. */
  function assess(R, W) {
    var lw = [], mx = -Infinity, i, l, v, p;
    for (i = 0; i < TH.length; i++) {
      v = Math.log(PR[i]);
      for (l = 1; l <= 3; l++) { p = P(l, TH[i]); v += (R[l] || 0) * Math.log(p) + (W[l] || 0) * Math.log(1 - p); }
      lw.push(v); if (v > mx) mx = v;
    }
    var z = 0, m1 = 0, m2 = 0, w;
    for (i = 0; i < TH.length; i++) { w = Math.exp(lw[i] - mx); z += w; m1 += w * TH[i]; m2 += w * TH[i] * TH[i]; }
    m1 /= z; m2 /= z;
    var sd = Math.sqrt(Math.max(0, m2 - m1 * m1));
    var t0 = refTheta(R, W);
    return { theta: m1, ref: t0, sd: sd, pct: cdf((m1 - t0) / Math.sqrt(1 + sd * sd)) * 100 };
  }

  /* Niveaux de jeu : le niveau n demande (n − 1) × (80 + 10 n) points cumulés. */
  var TITLES = [[1, 'Curieux'], [5, 'Apprenti'], [10, 'Initié'], [15, 'Connaisseur'], [20, 'Lettré'], [30, 'Érudit'], [40, 'Savant'], [50, 'Sage'], [75, 'Encyclopédiste']];
  function need(n) { return (n - 1) * (80 + 10 * n); }
  function level(points) {
    var n = 1, t = TITLES[0][1];
    while (need(n + 1) <= points) n++;
    TITLES.forEach(function (x) { if (n >= x[0]) t = x[1]; });
    return { n: n, title: t, from: need(n), to: need(n + 1), cur: points - need(n), span: need(n + 1) - need(n) };
  }

  /* Régression linéaire simple (moindres carrés) de ys selon leur rang 1, 2, …, n.
     r2 : part de la variance de ys expliquée par la droite (1 = parfaitement alignés, 0 = aucun lien),
     null si toutes les valeurs sont égales ; at(x) : valeur de la droite au rang x. */
  function regress(ys) {
    var n = ys.length, i, dx, dy;
    if (n < 2) return null;
    var mx = (n + 1) / 2, my = 0, sxx = 0, sxy = 0, syy = 0;
    for (i = 0; i < n; i++) my += ys[i];
    my /= n;
    for (i = 0; i < n; i++) { dx = i + 1 - mx; dy = ys[i] - my; sxx += dx * dx; sxy += dx * dy; syy += dy * dy; }
    var slope = sxy / sxx, intercept = my - slope * mx;
    return {
      n: n, slope: slope, intercept: intercept, mean: my,
      r2: syy > 1e-9 ? Math.min(1, sxy * sxy / (sxx * syy)) : null,
      at: function (x) { return intercept + slope * x; }
    };
  }

  var api = { G: G, D: D, B: B, BON: BON, MULT: MULT, SUC: SUC, P: P, expected: expected, assess: assess, refTheta: refTheta, level: level, need: need, cdf: cdf, regress: regress };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  return api;
})()
