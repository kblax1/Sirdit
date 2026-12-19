// Sirdit: офлайн-хранилище. Меняйте VERSION при каждом обновлении приложения.
const VERSION = 'sirdit-app-0.88';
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
    // свои файлы — в обход кэша GitHub (CDN держит старое до 10 минут): с меткой версии, а сохраняем под обычным адресом
    const v = VERSION.replace('sirdit-app-', '');
    await Promise.all(SHELL.filter(u => !u.startsWith('http')).map(async u => {
      const r = await fetch(new Request((u === './' ? './' : u) + '?v=' + v + '&t=' + Date.now(), { cache: 'reload' }));
      if (!r.ok) throw new Error(u + ' ' + r.status);
      await c.put(new Request(u), r);
    }));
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

// ---------- Фоновое скачивание карты зоны (Chrome Android, Background Fetch): работает с выключенным экраном ----------
function idb(){return new Promise((ok,no)=>{const r=indexedDB.open('sirdit',2);r.onupgradeneeded=()=>{const d=r.result;if(!d.objectStoreNames.contains('tracks'))d.createObjectStore('tracks',{keyPath:'id'});if(!d.objectStoreNames.contains('ways'))d.createObjectStore('ways',{keyPath:'id'})};r.onsuccess=()=>ok(r.result);r.onerror=()=>no(r.error)})}
async function kvGet(k){const d=await idb();return new Promise(ok=>{const t=d.transaction('ways','readonly').objectStore('ways').get(k);t.onsuccess=()=>ok(t.result);t.onerror=()=>ok(null)})}
async function kvPut(v){const d=await idb();return new Promise(ok=>{const t=d.transaction('ways','readwrite');t.objectStore('ways').put(v);t.oncomplete=()=>ok();t.onerror=()=>ok()})}
async function kvDel(k){const d=await idb();return new Promise(ok=>{const t=d.transaction('ways','readwrite');t.objectStore('ways').delete(k);t.oncomplete=()=>ok();t.onerror=()=>ok()})}
async function tell(msg){const cl=await self.clients.matchAll({includeUncontrolled:true});cl.forEach(c=>c.postMessage(msg))}
async function bgStore(e,ok){const reg=e.registration,m=reg.id.match(/^zone-(\d+)-(\d+)$/);const cache=await caches.open('sirdit-tiles');let n=0;
  try{const recs=await reg.matchAll();for(const r of recs){try{const res=await r.responseReady;if(res&&res.ok){await cache.put(tileKey(r.request.url),res.clone());n++}}catch{}}}catch{}
  let more=false;if(m){const zid=m[1],k=+m[2],q=await kvGet('bgq:'+zid);
    const st=q||{};st.got=(st.got||0)+n;
    if(q&&q.urls&&q.urls.length){const chunk=q.urls.splice(0,4000);await kvPut({...q,got:st.got});
      try{await self.registration.backgroundFetch.fetch(`zone-${zid}-${k+1}`,chunk.map(u=>new Request(u,{mode:'cors'})),{title:`Sirdit: карта «${q.name||''}» — ещё ${q.urls.length+chunk.length} плиток`,icons:[{src:'icon-192.png',sizes:'192x192',type:'image/png'}]});more=true}catch{}}
    else if(q){await kvPut({...q,urls:[],got:st.got,done:true})}
    await tell({t:'bg',zid,got:st.got,done:!more,partial:!ok})}
  if(e.updateUI)try{await e.updateUI({title:more?'Sirdit: часть карты скачана, продолжаю':ok?'Sirdit: карта скачана ✓':'Sirdit: карта скачана не вся — откройте приложение'})}catch{}}
self.addEventListener('backgroundfetchsuccess',e=>e.waitUntil(bgStore(e,true)));
self.addEventListener('backgroundfetchfail',e=>e.waitUntil(bgStore(e,false)));
self.addEventListener('backgroundfetchabort',e=>e.waitUntil((async()=>{const m=e.registration.id.match(/^zone-(\d+)-/);if(m){const q=await kvGet('bgq:'+m[1]);if(q)await kvPut({...q,urls:[],stopped:true});await tell({t:'bg',zid:m[1],done:true,stopped:true})}})()));
self.addEventListener('backgroundfetchclick',e=>e.waitUntil(self.clients.openWindow('./')));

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
