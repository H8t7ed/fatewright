// Fatewright's phone app shell: the screens load from this cache, so the home-screen app opens even
// when the PC is off (it then shows offline.html). Game data (/api) always comes live from the PC.
"use strict";
const CACHE = `fw-${new URL(self.location).searchParams.get("v") || "1"}`;
const SHELL = ["/", "/index.html", "/style.css", "/app.js", "/app2.js", "/app3.js", "/app4.js", "/app5.js", "/app6.js", "/app7.js", "/app8.js", "/app9.js", "/app10.js", "/app11.js", "/app12.js", "/icon.png", "/icon-64.png", "/icon-180.png", "/icon-192.png", "/icon-512.png", "/manifest.webmanifest", "/offline.html", "/offline.js"];
self.addEventListener("install", (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener("activate", (e) => { e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith("fw-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== self.location.origin) return;
  if (/^\/(api|covers|avatars|maps)\//.test(url.pathname)) return; // live data: never cached
  // network first (so updates show up), the cache when the PC can't be reached
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok && SHELL.includes(url.pathname)) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(async () => {
    if (e.request.mode === "navigate") return (await caches.match("/offline.html")) || Response.error();
    return (await caches.match(e.request)) || Response.error();
  }));
});
