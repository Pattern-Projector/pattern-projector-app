// The build writes this build's id and every file it made here, so the whole app works offline
// once installed and each new version gets its own cache. See swPrecachePlugin in vite.config.ts.
const BUILD_ID = "dev";
const PRECACHE_ASSETS = ["/", "/index.html"];
const CACHE_NAME = `projector-cache-${BUILD_ID}`;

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

          const buf = await file.arrayBuffer();
          const item = {
            name: file.name || "pattern.svg",
            type: file.type || "application/octet-stream",
            data: buf,
            receivedAt: Date.now(),
          };

          let writtenToInbox = false;
          try {
            const db = await new Promise((resolve, reject) => {
              const req = indexedDB.open("pattern-projector");
              req.onupgradeneeded = (ev) => {
                // Never create the database or stores from the service worker.
                try { ev.target.transaction.abort(); } catch {}
                reject(new Error("Database not initialized"));
              };
              req.onsuccess = () => resolve(req.result);
              req.onerror = () => reject(req.error);
            });
            try {
              if (db.objectStoreNames.contains("inbox")) {
                await new Promise((resolve, reject) => {
                  const tx = db.transaction("inbox", "readwrite");
                  tx.objectStore("inbox").add(item);
                  tx.oncomplete = () => resolve();
                  tx.onerror = () => reject(tx.error);
                });
                writtenToInbox = true;
              }
            } finally {
              db.close();
            }
          } catch {
            writtenToInbox = false;
          }

          if (!writtenToInbox) {
            const id = crypto.randomUUID();
            const cache = await caches.open("pattern-projector-inbox");
            await cache.put(
              `/__inbox__/${id}`,
              new Response(buf, {
                headers: {
                  "Content-Type": item.type,
                  "X-File-Name": encodeURIComponent(item.name),
                },
              }),
            );
            return Response.redirect(`/?shareId=${id}`, 303);
          }

          return Response.redirect("/?shareId=inbox", 303);
        } catch (err) {
          return Response.redirect("/", 303);
        }
      })(),
    );
    return;
  }

  // Only handle GET requests for caching
  if (event.request.method !== "GET") return;
  // A pattern opened from a link (src/lib/open-link.ts): kept as a pattern, not in the app's cache.
  if (event.request.cache === "no-store") return;

  event.respondWith(
    (async () => {
      // Special handling for navigation (HTML) requests to prevent version skew
      if (event.request.mode === "navigate") {
        try {
          const preloadResponse = await event.preloadResponse;
          if (preloadResponse) return preloadResponse;

          const networkResponse = await fetch(event.request);
          // Only the app itself: another page here would open in its place offline.
          if (networkResponse && networkResponse.status === 200 && (url.pathname === "/" || url.pathname === "/index.html")) {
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
