// Service worker de Registro de Horas.
// Estrategia: "red primero, caché como respaldo" — la app instalada siempre
// muestra la versión más nueva cuando hay internet, y el caché solo se usa
// si el teléfono está sin conexión.

var CACHE_NAME = "registro-horas-cache-v28";
var CORE_ASSETS = [
  "./",
  "./index.html",
  "./style.css",
  "./manifest.json",
  "./icon-192.png",
  "./icon-512.png",
  "./vendor/xlsx.full.min.js",
  "./js/constants.js",
  "./js/utils.js",
  "./js/storage.js",
  "./js/alerts.js",
  "./js/actividades.js",
  "./js/periodo.js",
  "./js/resumen.js",
  "./js/tabs.js",
  "./js/diaslibres.js",
  "./js/enfermo.js",
  "./js/rango.js",
  "./js/contrato.js",
  "./js/editor.js",
  "./js/marcaje.js",
  "./js/estadisticas.js",
  "./js/licencias.js",
  "./js/proyectos.js",
  "./js/papelera.js",
  "./js/arreglo.js",
  "./js/informe.js",
  "./js/config.js",
  "./js/privado.js",
  "./js/export.js",
  "./js/backup.js",
  "./js/sync.js",
  "./js/migraciones.js",
  "./js/main.js"
];

self.addEventListener("install", function (event) {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(CORE_ASSETS);
    })
  );
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.filter(function (key) { return key !== CACHE_NAME; })
          .map(function (key) { return caches.delete(key); })
      );
    }).then(function () {
      return self.clients.claim();
    })
  );
});

self.addEventListener("fetch", function (event) {
  if (event.request.method !== "GET") return;
  // Solo los archivos de la app: la sincronización con Firebase (y su
  // conexión en vivo) va directo a la red, sin pasar por el caché.
  if (new URL(event.request.url).origin !== self.location.origin) return;

  event.respondWith(
    fetch(event.request)
      .then(function (response) {
        var copy = response.clone();
        caches.open(CACHE_NAME).then(function (cache) {
          cache.put(event.request, copy);
        });
        return response;
      })
      .catch(function () {
        return caches.match(event.request);
      })
  );
});
