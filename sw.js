// Sirdit: офлайн-хранилище. Меняйте VERSION при каждом обновлении приложения.
const VERSION = 'sirdit-app-0.81';
const TILES = 'sirdit-tiles';
const SHELL = [
  './', 'index.html', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.js',
  'https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/leaflet.min.css',
  'https://cdn.jsdelivr.net/npm/leaflet-rotate@0.2.8/dist/leaflet-rotate.js'
];
const TILE_HOSTS = /tile\.openstreetmap\.fr|tile-cyclosm\.openstreetmap\.fr|tile\.opentopomap\.org/;

self.addEventListener('install', e => {
  // Без skipWaiting: новая версия ждёт, пока пользователь сам нажмёт «Установить обновление».
  e.waitUntil(caches.open(VERSION).then(async c => {
    await c.addAll(SHELL.filter(u => !u.startsWith('http')).map(u => new Request(u, { cache: 'reload' })));
    await Promise.all(SHELL.filter(u => u.startsWith('http')).map(u => c.add(new Request(u, { cache: 'reload' })).catch(() => {})));
  }));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k.startsWith('sirdit-app-') && k !== VERSION).map(k => caches.delete(k))))
    .then(() => caches.open(TILES)).then(c => c.keys().then(ks => Promise.all(ks.filter(r => r.url.includes('cartocdn')).map(r => c.delete(r)))))
    .then(() => self.clients.claim()));
});

self.addEventListener('message', e => { if (e.data === 'skip') self.skipWaiting(); });

// Один ключ для a./b./c. поддоменов, чтобы плитка не скачивалась трижды.
const tileKey = url => url.replace(/\/\/[abcd]\./, '//');

// Нет сети и нет этой плитки — берём менее подробную из памяти и увеличиваем её кусок (вместо пустого квадрата)
async function parentTile(cache, url) {
  const m = url.match(/\/(\d+)\/(\d+)\/(\d+)\.png/); if (!m || typeof OffscreenCanvas === 'undefined') return null;
  const z = +m[1], x = +m[2], y = +m[3];
  for (let d = 1; d <= 6 && z - d >= 0; d++) {
    const px = x >> d, py = y >> d, pu = url.replace(m[0], `/${z - d}/${px}/${py}.png`);
    const hit = await cache.match(tileKey(pu)); if (!hit) continue;
    try {
      const bmp = await createImageBitmap(await hit.blob()), sz = bmp.width / 2 ** d;
      const cv = new OffscreenCanvas(256, 256), ctx = cv.getContext('2d'); ctx.imageSmoothingEnabled = true;
      ctx.drawImage(bmp, (x - (px << d)) * sz, (y - (py << d)) * sz, sz, sz, 0, 0, 256, 256);
      return new Response(await cv.convertToBlob({ type: 'image/png' }), { headers: { 'content-type': 'image/png' } });
    } catch { return null }
  }
  return null;
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = req.url;

  if (TILE_HOSTS.test(url)) {
    e.respondWith((async () => {
      const cache = await caches.open(TILES);
      const key = tileKey(url);
      const hit = await cache.match(key);
      if (hit) return hit;
      const tell = n => { if (e.clientId) self.clients.get(e.clientId).then(c => c && c.postMessage({ t: 'net', n })).catch(() => {}); };
      tell(1);   // карта сейчас качается из интернета — приложение покажет плашку
      try {
        const res = await fetch(url, { mode: 'cors', credentials: 'omit' });
        if (res.ok) cache.put(key, res.clone());   // каждая просмотренная плитка остаётся на телефоне
        tell(-1);
        return res;
      } catch {
        tell(-1);
        try { return await fetch(req); } catch {}
        return (await parentTile(cache, url)) || new Response('', { status: 504 });
      }
    })());
    return;
  }

  const appFile = SHELL.some(s => s.startsWith('http') && url === s) || new URL(url).origin === self.location.origin;
  if (appFile) {
    e.respondWith((async () => {
      const cache = await caches.open(VERSION);
      const hit = await cache.match(req, { ignoreSearch: true }) ||
                  (req.mode === 'navigate' ? await cache.match('index.html') : null);
      return hit || fetch(req);
    })());
  }
  // Поиск и маршруты идут напрямую в сеть.
});
