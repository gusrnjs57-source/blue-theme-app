// 앱 파일을 바꾼 뒤에는 이 버전을 올려야 사용자 기기에 새 버전이 반영됩니다.
const CACHE = 'worklog-v29';
const ASSETS = [
  './',
  'index.html',
  'styles.css',
  'app.js',
  'quote.js',
  'manifest.webmanifest',
  'icons/icon.svg',
  'vendor/jsQR.min.js',
  'vendor/jszip.min.js',
  'vendor/html2canvas.min.js',
  'icons/icon-180.png',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/icon-maskable-512.png',
  'icons/sc-clock-in.png',
  'icons/sc-clock-out.png',
  'icons/sc-repair.png',
  'icons/sc-log.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

// 캐시 우선, 없으면 네트워크 (오프라인에서도 동작)
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  event.respondWith(
    caches.match(event.request, { ignoreSearch: true }).then((hit) =>
      hit || fetch(event.request).then((res) => {
        if (res.ok && new URL(event.request.url).origin === location.origin) {
          const copy = res.clone();
          caches.open(CACHE).then((c) => c.put(event.request, copy));
        }
        return res;
      }).catch(() => caches.match('index.html'))
    )
  );
});
