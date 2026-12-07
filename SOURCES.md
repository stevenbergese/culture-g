# Culture G : fabrication

Cette branche contient tout ce qu’il faut pour reconstruire l’application publiée sur la branche `main`.

## Reconstruire

1. `cd vis && npm ci` : installe les illustrations (Twemoji, drapeaux, cartes).
2. `node build.js` : assemble la banque de questions, contrôle les données, puis écrit `pwa/` (l’application), `culture-g2.html` (version en ligne) et `hors-ligne.html` (fichier autonome). Il doit finir par « Aucun problème. ».
3. `bash runall.sh` : lance toutes les suites de tests (Playwright et Chromium nécessaires). `node icons.js` régénère les icônes si besoin.

Variable facultative `CULTURE_G_ONLINE_URL` : adresse de la version en ligne, intégrée seulement au fichier `hors-ligne.html` (l’application publiée n’en contient aucune).

## Publier

Copier le contenu de `pwa/` à la racine de la branche `main` et pousser : GitHub Pages sert `main`. Les applications installées récupèrent la nouvelle version toutes seules au prochain lancement avec du réseau.

## Où sont les données

- `bank-*.json`, `enrich.json` et `new/` : les questions (format décrit en tête de `build.js`)
- `learn.json` : les fiches « en savoir plus »
- `template2.html` : l’application (HTML, CSS, JavaScript) ; `stats.js` : calculs de niveau et de moyenne
- `sw.tpl.js` : service worker ; `off/fonts.css` : police intégrée (Instrument Sans, SIL OFL)
