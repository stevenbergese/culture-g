# Culture G : fabrication

Cette branche contient tout ce qu’il faut pour reconstruire l’application publiée sur la branche `main`.

## Reconstruire

1. `cd vis && npm ci` : installe les illustrations (Twemoji, drapeaux, cartes).
2. `node build.js` : assemble la banque de questions, contrôle les données, puis écrit `pwa/` (l’application), `culture-g2.html` (version en ligne) et `hors-ligne.html` (fichier autonome). Il doit finir par « Aucun problème. ».
3. `bash runall.sh` : lance toutes les suites de tests (Playwright et Chromium nécessaires). `node icons.js` régénère les icônes si besoin.

Variable facultative `CULTURE_G_ONLINE_URL` : adresse de la version en ligne, intégrée seulement au fichier `hors-ligne.html` (l’application publiée n’en contient aucune).

## Publier

Copier le contenu de `pwa/` à la racine de la branche `main` et pousser : GitHub Pages sert `main`. Les applications installées récupèrent la nouvelle version toutes seules au prochain lancement avec du réseau.

## Ajouter des questions

1. Écrire un lot dans `new/<lettre>-NN.txt` (une lettre par thème, une question par ligne ; format décrit en tête de `build.js`).
2. `node check.js NN` contrôle le lot **avant** de reconstruire : doublons proches, émojis trop répétés (3 fois au plus dans la banque), longueurs, réponses. `node emo.js "🏛️ ⚔️"` dit si un émoji existe et combien de fois il sert ; `node has.js "regex"` cherche dans la banque. Ces outils lisent `bank.json`, écrit par `node build.js` : une fois le lot intégré, il se signale lui-même comme doublon.
3. `node build.js`, puis `bash runall.sh`, puis publier (voir plus haut). Les chiffres « 1 300 questions » de `test7.js` et `test8.js` sont à mettre à jour.

## Où sont les données

- `bank-*.json`, `enrich.json` et `new/` : les questions (format décrit en tête de `build.js`)
- `learn.json` : les fiches « en savoir plus »
- `template2.html` : l’application (HTML, CSS, JavaScript) ; `stats.js` : calculs de niveau et de moyenne
- `sw.tpl.js` : service worker ; `off/fonts.css` : police intégrée (Instrument Sans, SIL OFL)
