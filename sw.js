const CACHE_NAME = "samcos-secure-v4";
const APP_SHELL_FILES = [
  "./",
  "./index.html",
  "./styles.css",
  "./server-client.js",
  "./server-portal.js",
  "./app.js",
  "./manifest.webmanifest",
  "./assets/samcos-icon.svg"
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL_FILES))
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((key) => key !== CACHE_NAME).map((key) => caches.delete(key)))
    )
  );
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const sameOrigin = new URL(request.url).origin === self.location.origin;
  if (new URL(request.url).pathname.startsWith("/api/")) return;
  const isAppShellRequest =
    request.mode === "navigate" ||
    ["script", "style", "image", "font"].includes(request.destination);

  if (request.method !== "GET" || !sameOrigin || !isAppShellRequest) return;

  event.respondWith(
    fetch(request).then((response) => {
      if (!response.ok) return response;
      return caches.open(CACHE_NAME).then((cache) =>
        cache.put(request, response.clone()).then(() => response)
      );
    }).catch(async (error) => {
      const cached = await caches.match(request);
      if (cached) return cached;
      throw error;
    })
  );
});
