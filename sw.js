/* 温故 · 离线外壳（Service Worker）
 *
 * 为什么要它：页面是从 GitHub Pages 取的。没网的时候连 index.html 都拿不到，
 * 本机 localStorage 里的数据再多，也进不了 App。这里把外壳存一份，让断网时
 * 仍然能打开、能记录，等联网后由页面自己的 cloudSync 把增量补到云端。
 *
 * 三条规矩：
 *   1. 跨域请求不管 —— 天气、语音、Supabase 都由页面自己兜
 *   2. 同源 GET：
 *        页面导航    network-first，3 秒没回就先用缓存（断网时就是这条路）
 *        带 ?v= 的   cache-first（地址变了内容才变，可以放心长缓存）
 *        其它        stale-while-revalidate
 *   3. 外壳清单必须带 ?v=：脚本标签是 wengu.app.js?v=xxx，地址不带版本就对不上缓存键，
 *      离线打开会因为 WGCloud 未定义直接白屏。
 *
 * 缓存名带着注册地址里的 ?v=：换版本号就换缓存名，旧的在 activate 里清掉，
 * 不用另外维护一份版本常量。
 */

const VER = new URL(self.location.href).searchParams.get('v') || 'dev';
const CACHE = 'wengu-shell-' + VER;
const NAV_TIMEOUT = 3000;

/* 装的时候就抓下来的：少一样，离线打开就少一块 */
const SHELL = [
  './index.html',
  './wengu.css?v=' + VER,
  './wengu.config.js?v=' + VER,
  './wengu.knowledge.js?v=' + VER,
  './wengu.cloud.js?v=' + VER,
  './wengu.data.js?v=' + VER,
  './wengu.sync.js?v=' + VER,
  './wengu.ui.js?v=' + VER,
  './wengu.weather.js?v=' + VER,
  './wengu.tabs.js?v=' + VER,
  './wengu.family.js?v=' + VER,
  './wengu.kp.js?v=' + VER,
  './wengu.recite.js?v=' + VER,
  './wengu.study.js?v=' + VER,
  './wengu.record.js?v=' + VER,
  './wengu.calendar.js?v=' + VER,
  './wengu.track.js?v=' + VER,
  './wengu.sound.js?v=' + VER,
  './wengu.form.js?v=' + VER,
  './wengu.today.js?v=' + VER,
  './wengu.homework.js?v=' + VER,
  './wengu.school.js?v=' + VER,
  './wengu.report.js?v=' + VER,
  './wengu.app.js?v=' + VER,
  './manifest.webmanifest',
  './favicon-32.png',
  './icon-180.png',
  './icon-512.png',
];

self.addEventListener('install', function (e) {
  e.waitUntil((async function () {
    const cache = await caches.open(CACHE);
    // 逐个加：任何一个抓不到都不该让整个安装失败
    await Promise.all(SHELL.map(function (url) {
      return cache.add(new Request(url, { cache: 'reload' })).catch(function () {});
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', function (e) {
  e.waitUntil((async function () {
    const names = await caches.keys();
    await Promise.all(names.map(function (n) {
      if (n.indexOf('wengu-shell-') === 0 && n !== CACHE) return caches.delete(n);
    }));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', function (e) {
  const req = e.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;          // 外部请求交给页面

  if (req.mode === 'navigate') { e.respondWith(navFirst(req)); return; }
  if (/[?&]v=/.test(url.search)) { e.respondWith(cacheFirst(req)); return; }
  e.respondWith(staleWhileRevalidate(req));
});

/* 页面导航：先问网络，问不到就用缓存那一份 */
async function navFirst(req) {
  try {
    const r = await withTimeout(fetch(req), NAV_TIMEOUT);
    if (r && r.ok) {
      const cache = await caches.open(CACHE);
      cache.put('./index.html', r.clone()).catch(function () {});
    }
    return r;
  } catch (err) {
    const hit = await caches.match('./index.html', { ignoreSearch: true });
    if (hit) return hit;
    return offlinePage();
  }
}

async function cacheFirst(req) {
  const cache = await caches.open(CACHE);
  // ?v= 就是内容指纹：这个地址命中，说明缓存里就是这一版，直接给
  const hit = await cache.match(req);
  if (hit) return hit;

  try {
    const r = await fetch(req);
    if (r && r.ok) cache.put(req, r.clone()).catch(function () {});
    return r;
  } catch (e) {
    // 离线时才退："同一文件的旧版本"也比什么都没有强。
    // 不能反过来先于网络兜 —— 那样版本号一改就永远命中旧缓存，页面看着像没更新。
    const old = await cache.match(req, { ignoreSearch: true });
    if (old) return old;
    throw e;
  }
}

async function staleWhileRevalidate(req) {
  const cache = await caches.open(CACHE);
  const hit = await cache.match(req);
  const net = fetch(req).then(function (r) {
    if (r && r.ok) cache.put(req, r.clone()).catch(function () {});
    return r;
  }).catch(function () { return null; });
  if (hit) return hit;
  const r = await net;
  return r || Response.error();
}

function withTimeout(promise, ms) {
  return new Promise(function (resolve, reject) {
    const t = setTimeout(function () { reject(new Error('timeout')); }, ms);
    promise.then(function (v) { clearTimeout(t); resolve(v); },
      function (e) { clearTimeout(t); reject(e); });
  });
}

/* 连装都没装过、又没网：给一句人话，别让浏览器甩个恐龙页 */
function offlinePage() {
  const html = '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8">'
    + '<meta name="viewport" content="width=device-width, initial-scale=1.0">'
    + '<title>温故 · 离线</title></head>'
    + '<body style="margin:0;min-height:100vh;display:flex;align-items:center;'
    + 'justify-content:center;background:#f2f5fb;color:#2b3245;'
    + 'font:16px/1.7 -apple-system,BlinkMacSystemFont,\'PingFang SC\',sans-serif">'
    + '<div style="text-align:center;padding:24px">'
    + '<div style="font-size:20px;font-weight:600;margin-bottom:8px">还没存好离线副本</div>'
    + '<div style="color:#6b7280">先联网打开一次，之后再断网也能用。</div>'
    + '</div></body></html>';
  return new Response(html, {
    status: 503,
    headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}