// 오프라인에서도 열리도록 파일을 저장해 두는 서비스 워커.
// 인터넷이 되면 항상 최신 파일을 먼저 받아오고, 안 되면 저장해 둔 파일을 써요.
const CACHE = 'nihongo-v14';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'data.js', 'joyo.js', 'manifest.webmanifest',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];

self.addEventListener('install', e => {
  // 휴대폰에 남은 예전 파일(최대 10분)을 쓰지 않도록 항상 서버에서 새로 받아요
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES.map(f => new Request(f, { cache: 'reload' })))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys()
    .then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET' || new URL(req.url).origin !== location.origin) return;
  e.respondWith(
    // 화면 자체(페이지)는 주소로 다시 요청해야 옵션을 붙일 수 있어요
    (req.mode === 'navigate' ? fetch(req.url, { cache: 'no-cache' }) : fetch(req, { cache: 'no-cache' }))
      .then(res => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
