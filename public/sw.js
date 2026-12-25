// يفتح VirMix دون إنترنت. الشبكة أولاً للصفحات، فلا تُعرض نسخة قديمة والاتصال متاح.
// لا يمس طلبات Supabase أو أي نطاق آخر.
const CACHE = "virmix-v1";
const OFFLINE = ["offline.html", "legal.css", "icon-192.png"];
const MAX_ENTRIES = 80;

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(OFFLINE)));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith("virmix-") && name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate") event.respondWith(page(request, url));
  // أسماء ملفات assets تتغير مع محتواها، فنسختها المحفوظة صحيحة دائماً
  else if (url.pathname.includes("/assets/")) event.respondWith(asset(request));
  else if (OFFLINE.some((file) => url.pathname.endsWith(`/${file}`))) {
    event.respondWith(fetch(request).catch(() => caches.match(request)));
  }
});

async function page(request, url) {
  // دون المعاملات: قد تحوي رموز دخول أو معرّفات لا يصح حفظها
  const key = url.origin + url.pathname;
  try {
    const response = await fetch(request);
    if (response.ok && !response.redirected) await save(key, response.clone());
    return response;
  } catch {
    return (await caches.match(key)) ?? (await caches.match("offline.html")) ?? Response.error();
  }
}

async function asset(request) {
  const cached = await caches.match(request);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) await save(request, response.clone());
  return response;
}

// امتلاء التخزين لا يمنع عرض الصفحة
async function save(key, response) {
  try {
    const cache = await caches.open(CACHE);
    await cache.put(key, response);
    const old = (await cache.keys()).filter((entry) => entry.url.includes("/assets/"));
    for (const entry of old.slice(0, Math.max(0, old.length - MAX_ENTRIES))) await cache.delete(entry);
  } catch { /* تُجرَّب مجدداً في الزيارة التالية */ }
}
