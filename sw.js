'use strict';
// ページ本体だけを手元に持つ（電波が弱くても開けるように）。取りに行けたら新しいものを使い、だめなら手元のもの。GitHub の API には触らない
// GitHub Pages はファイルを 10 分キャッシュさせる（max-age=600）。そのままだと、新しい index.html と古い app.js が混ざって動かなくなる
// （2026-12-04 に一覧が出なくなった）ので、ブラウザのキャッシュを使わず、毎回新しい版があるかを問い合わせる。13b726f-1796328478 は deploy.sh が入れる
const CACHE = 'lyric-13b726f-1796328478';
const FILES = ['./', 'index.html', 'app.js', 'merge.js', 'style.css', 'manifest.webmanifest', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png'];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))));
  self.skipWaiting();
});
self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k)))));
  self.clients.claim();
});
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin) return;
  e.respondWith(fetch(url.href, { cache: 'no-cache' }).then((res) => {
    const copy = res.clone();
    caches.open(CACHE).then((c) => c.put(e.request, copy));
    return res;
  }).catch(() => caches.match(e.request, { ignoreSearch: true })));
});
