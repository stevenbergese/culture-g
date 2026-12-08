/* Culture G : service worker.
   Garde l'application en cache pour qu'elle s'ouvre sans réseau. VERSION change à chaque fabrication (elle dépend du contenu) :
   le navigateur voit alors un nouveau sw.js, télécharge la nouvelle version en arrière-plan, la fait prendre la main, et la page propose de relancer.
   La progression de jeu n'est pas ici : elle est dans le localStorage de la page, que ce fichier ne touche jamais. */
var VERSION = '2026-12-08.c532d90063';
var CACHE = 'culture-g-' + VERSION;
var FILES = ['index.html', 'manifest.json', 'icon-180.png', 'icon-192.png', 'icon-512.png'];

function plain(r) {   // Safari refuse de servir une réponse « redirigée » pour une navigation : on la recopie telle quelle
  if (!r.redirected) return Promise.resolve(r);
  return r.blob().then(function (b) { return new Response(b, { status: r.status, statusText: r.statusText, headers: r.headers }); });
}

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(CACHE).then(function (c) {
    return Promise.all(FILES.map(function (u) {
      return fetch(new Request(u, { cache: 'reload' })).then(function (r) {   // « reload » : jamais la copie du cache HTTP, toujours le serveur
        if (!r.ok) throw new Error(u + ' : ' + r.status);
        return plain(r).then(function (p) { return c.put(u, p); });
      });
    }));
  }).then(function () { return self.skipWaiting(); }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (ks) {
    return Promise.all(ks.filter(function (k) { return /^culture-g-/.test(k) && k !== CACHE; }).map(function (k) { return caches.delete(k); }));
  }).then(function () { return self.clients.claim(); }));
});

self.addEventListener('fetch', function (e) {
  var req = e.request, url = new URL(req.url);
  if (req.method !== 'GET' || url.origin !== self.location.origin) return;   // rien d'externe : on laisse faire le navigateur
  var nav = req.mode === 'navigate';
  e.respondWith(caches.open(CACHE).then(function (c) {
    return c.match(nav ? 'index.html' : req, { ignoreSearch: true }).then(function (hit) {
      if (hit) return hit;
      return fetch(req).then(function (r) {   // absent du cache (vidé par l'appareil ?) : réseau, puis on le garde
        if (r && r.ok && !r.redirected) c.put(nav ? 'index.html' : req, r.clone());
        return r;
      });
    });
  }));
});
