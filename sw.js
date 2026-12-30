// 앱 파일을 바꾼 뒤에는 이 버전을 올려야 사용자 기기에 새 버전이 반영됩니다.
const CACHE = 'worklog-v115';
const ASSETS = [
  './',
  'index.html',
  'styles.css',
  'native.js',
  'app.js',
  'attend.js',
  'field.js',
  'quote.js',
  'snap.js',
  'export.js',
  'ship.js',
  'visit.js',
  'voice.js',
  'import.js',
  'assist.js',
  'home.js',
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
  'fonts/Gaegu-Regular.woff2',
  'fonts/Gaegu-Bold.woff2',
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

// 인터넷이 되면 항상 최신 파일(네트워크 우선), 안 되면 저장해 둔 파일로 (오프라인 동작)
self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await Promise.race([
        fetch(req, { cache: 'no-cache' }),
        new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 4000)),
      ]);
      if (res.ok) cache.put(req.mode === 'navigate' ? 'index.html' : req, res.clone());
      return res;
    } catch {
      return (await caches.match(req, { ignoreSearch: true })) || (await caches.match('index.html'));
    }
  })());
});
