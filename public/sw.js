const CACHE_NAME = "projector-cache-v4";
const PRECACHE_ASSETS = ["/", "/index.html"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_ASSETS)),
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  // Enable Navigation Preload if supported
  if (self.registration.navigationPreload) {
    event.waitUntil(self.registration.navigationPreload.enable());
  }

  // Clean up old caches if the version changes
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames.map((cacheName) => {
          if (cacheName !== CACHE_NAME) return caches.delete(cacheName);
        }),
      );
    }),
  );
  event.waitUntil(clients.claim());
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);

  // Handle Share Target POST request
  if (event.request.method === "POST" && url.pathname === "/share-target") {
    event.respondWith(
      (async () => {
        try {
          const formData = await event.request.formData();
          const file = formData.get("pattern");
          if (!file) return Response.redirect("/", 303);

          const db = await new Promise((resolve, reject) => {
            const req = indexedDB.open("PatternProjectorDB", 1);
            req.onsuccess = () => resolve(req.result);
            req.onerror = () => reject(req.error);
          });

          const id = crypto.randomUUID();
          const tx = db.transaction("files", "readwrite");
          tx.objectStore("files").put({
            id,
            name: file.name,
            type: file.type.includes("pdf") ? "pdf" : "img",
            lastOpened: Date.now(),
            data: file,
          });

          return new Promise((resolve) => {
            tx.oncomplete = () =>
              resolve(Response.redirect(`/?shareId=${id}`, 303));
            tx.onerror = () => resolve(Response.redirect("/", 303));
          });
        } catch (err) {
          return Response.redirect("/", 303);
        }
      })(),
    );
    return;
  }

  // Only handle GET requests for caching
  if (event.request.method !== "GET") return;

  event.respondWith(
    (async () => {
      // Special handling for navigation (HTML) requests to prevent version skew
      if (event.request.mode === "navigate") {
        try {
          const preloadResponse = await event.preloadResponse;
          if (preloadResponse) return preloadResponse;

          const networkResponse = await fetch(event.request);
          if (networkResponse && networkResponse.status === 200) {
            const cache = await caches.open(CACHE_NAME);
            cache.put("/", networkResponse.clone());
          }
          return networkResponse;
        } catch {
          const cachedResponse = await caches.match("/");
          if (cachedResponse) return cachedResponse;
        }
      }

      const cachedResponse = await caches.match(event.request);
      if (cachedResponse) return cachedResponse;

      // Try to use navigation preload response if available
      const preloadResponse = await event.preloadResponse;
      if (preloadResponse) return preloadResponse;

      try {
        const networkResponse = await fetch(event.request);

        // Cache successful responses or opaque cross-origin responses (status 0)
        // This ensures Google Fonts and external WASM assets are cached.
        const isSuccess = networkResponse.status === 200;
        const isOpaque = networkResponse.status === 0;

        if (networkResponse && (isSuccess || isOpaque)) {
          const cache = await caches.open(CACHE_NAME);
          cache.put(event.request, networkResponse.clone());
        }
        return networkResponse;
      } catch (error) {
        // If fetch fails (offline) and no cache, let the browser handle the error
        throw error;
      }
    })(),
  );
});
