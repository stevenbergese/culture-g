# Culture G

Quiz de culture générale : une question à la fois, quatre choix, une seule bonne réponse, vingt secondes pour répondre.

Application web installable (PWA) : elle fonctionne sans connexion et se met à jour toute seule quand le réseau revient.

## Installer sur iPhone

1. Ouvrir l’adresse du site dans Safari.
2. Toucher le bouton Partager, puis « Sur l’écran d’accueil » (garder « Ouvrir comme une app web » activé).
3. Lancer Culture G depuis l’écran d’accueil, une première fois avec du réseau : l’app se met en cache.

La progression est gardée sur l’appareil. L’écran « Hors ligne et sauvegarde » permet de l’enregistrer dans un fichier, de copier un code, ou de fusionner une sauvegarde venant d’une autre version.

## Contenu du dépôt

- `index.html` : toute l’application (questions, cartes, drapeaux et police intégrés, aucune ressource externe)
- `sw.js` : service worker (cache hors ligne et mises à jour)
- `manifest.json` et `icon-*.png` : informations d’installation

## Fabrication

Le code source (questions, gabarit de l’application, scripts de fabrication et tests) est sur la branche `sources`.

## Crédits

Illustrations : Twemoji (CC BY 4.0) · drapeaux : flag-icons (MIT) · cartes : Natural Earth · police : Instrument Sans (SIL Open Font License 1.1).
