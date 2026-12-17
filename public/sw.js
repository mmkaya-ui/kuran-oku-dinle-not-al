const CACHE_NAME = 'quran-v3-1';
const DYNAMIC_CACHE_NAME = 'quran-app-dynamic-v3-1';
const FONTS_CACHE_NAME = 'quran-fonts-v2'; // file names carry the version, so these never have to be fetched twice
const TAFSIR_CACHE_NAME = 'quran-tafsir-v1';
const WBW_CACHE_NAME = 'quran-wbw-v1';
const AUDIO_CACHE_NAME = 'quran-audio-v2';

const MAX_API_ENTRIES = 400;
let apiCacheWriteCount = 0;

const AUDIO_ORIGINS = new Set([
    'https://download.quranicaudio.com',
    'https://verses.quran.com',
    'https://mirrors.quranicaudio.com',
    'https://cdn.islamic.network'
]);

async function trimCache(cacheName, maxEntries) {
    try {
        const cache = await caches.open(cacheName);
        const keys = await cache.keys();
        if (keys.length > maxEntries) {
            const keysToDelete = keys.slice(0, keys.length - maxEntries);
            for (const key of keysToDelete) {
                await cache.delete(key);
            }
        }
    } catch (e) {
        console.warn('[SW] trimCache error:', e);
    }
}

function isPoisonedHtmlForAsset(requestUrl, response) {
    const ct = (response.headers.get('content-type') || '').toLowerCase();
    if (!ct.includes('text/html')) return false;
    const pathname = new URL(requestUrl).pathname.toLowerCase();
    return pathname.endsWith('.js') || pathname.endsWith('.mjs') || pathname.endsWith('.css') || pathname.endsWith('.json') || pathname.endsWith('.woff2');
}

// Handles iOS Safari/WebKit Range requests using Blob.slice() (avoids copying 50MB MP3 into JS heap!)
async function serveCachedRange(cachedResponse, request) {
    const rangeHeader = request.headers.get('range');
    if (!rangeHeader) return cachedResponse;

    const blob = await cachedResponse.blob();
    const totalLength = blob.size;
    if (totalLength === 0) return cachedResponse;

    const match = /^bytes=(\d*)-(\d*)$/i.exec(rangeHeader.trim());
    if (!match || (match[1] === '' && match[2] === '')) {
        return new Response('', {
            status: 416,
            statusText: 'Range Not Satisfiable',
            headers: { 'Content-Range': `bytes */${totalLength}` }
        });
    }

    let start;
    let end;
    if (match[1] === '') {
        // Suffix range: bytes=-500
        const suffixLen = parseInt(match[2], 10);
        if (isNaN(suffixLen) || suffixLen <= 0) {
            return new Response('', { status: 416, headers: { 'Content-Range': `bytes */${totalLength}` } });
        }
        start = Math.max(0, totalLength - suffixLen);
        end = totalLength - 1;
    } else {
        start = parseInt(match[1], 10);
        end = match[2] === '' ? totalLength - 1 : Math.min(totalLength - 1, parseInt(match[2], 10));
    }

    if (isNaN(start) || isNaN(end) || start >= totalLength || end < start) {
        return new Response('', {
            status: 416,
            statusText: 'Range Not Satisfiable',
            headers: { 'Content-Range': `bytes */${totalLength}` }
        });
    }

    const chunk = blob.slice(start, end + 1, cachedResponse.headers.get('content-type') || 'audio/mpeg');
    const headers = new Headers(cachedResponse.headers);
    headers.set('Content-Range', `bytes ${start}-${end}/${totalLength}`);
    headers.set('Content-Length', String(chunk.size));
    headers.set('Accept-Ranges', 'bytes');

    return new Response(chunk, {
        status: 206,
        statusText: 'Partial Content',
        headers
    });
}

async function handleAudioRequest(request, cacheName) {
    try {
        const cache = await caches.open(cacheName);
        const cachedResponse = await cache.match(request.url);
        if (cachedResponse && cachedResponse.status === 200) {
            return await serveCachedRange(cachedResponse, request);
        }
    } catch (err) {
        console.warn('[SW] Audio cache lookup error:', err);
    }
    // Always attempt live fetch (Android Doze wake-up can momentarily misreport navigator.onLine)
    // and retry once on transient Range/socket drops before reporting failure.
    try {
        const res = await fetch(request);
        if (res.ok || res.status === 206 || res.type === 'opaque') return res;
        return res;
    } catch (firstErr) {
        if (!self.navigator.onLine) return new Response('', { status: 404 });
        await new Promise((r) => setTimeout(r, 350));
        try {
            return await fetch(request);
        } catch (secondErr) {
            console.error('[SW] Audio request error:', secondErr || firstErr);
            return new Response('', { status: 503 });
        }
    }
}

const STATIC_ASSETS = [
    './',
    './index.html',
    './offline.html',
    './manifest.json',
    './favicon.png',
    './icon-192.png',
    './icon-512.png',
    './icon-96.png',
    './apple-touch-icon.png'
    /*__PRECACHE_ASSETS__*/
];

// What every screen needs; other fonts are stored the first time they are used
const ESSENTIAL_FONTS = [
    './fonts/simge-6.4.0.css',
    './fonts/simge-6.4.0-solid.woff2',
    './fonts/simge-6.4.0-regular.woff2',
    './fonts/inter-v20-latin.woff2',
    './fonts/inter-v20-latin-ext.woff2',
    './fonts/amiri-v30-arabic-400.woff2',
    './fonts/amiri-v30-arabic-700.woff2'
];

async function storeEssentialFonts() {
    const cache = await caches.open(FONTS_CACHE_NAME);
    await Promise.allSettled(ESSENTIAL_FONTS.map(async (path) => {
        const url = new URL(path, self.registration.scope).href;
        if (!await cache.match(url)) await cache.add(url);
    }));
}

self.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'SKIP_WAITING') {
        self.skipWaiting();
    }
});

self.addEventListener('install', (event) => {
    // Wait cleanly for user confirmation ("Yeni sürüm hazır! [Yenile]") when updating an existing SW
    event.waitUntil(
        Promise.all([
            caches.open(CACHE_NAME).then((cache) => cache.addAll(STATIC_ASSETS)),
            storeEssentialFonts()
        ])
    );
});

const PRESERVED_CACHES = new Set([
    CACHE_NAME,
    DYNAMIC_CACHE_NAME,
    FONTS_CACHE_NAME,
    TAFSIR_CACHE_NAME,
    WBW_CACHE_NAME,
    AUDIO_CACHE_NAME
]);

self.addEventListener('activate', (event) => {
    event.waitUntil(
        caches.keys().then((keyList) => Promise.all(keyList.map((key) => {
            if (!PRESERVED_CACHES.has(key)) {
                return caches.delete(key);
            }
        }))).then(() => self.clients.claim())
    );
});

self.addEventListener('fetch', (event) => {
    if (event.request.method !== 'GET') return;
    const url = new URL(event.request.url);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

    // 1. Audio Files: Let the browser's native C++ media player stream online MP3s directly
    //    (NEVER proxy long 30-minute streaming MP3s through a Service Worker FetchEvent, which
    //    Chromium/Safari kills after 3-5 minutes in background/lockscreen!).
    //    Only intercept AUDIO_ORIGINS when offline as a CacheStorage 206 Range fallback.
    if (AUDIO_ORIGINS.has(url.origin)) {
        if (!self.navigator.onLine) {
            event.respondWith(handleAudioRequest(event.request, AUDIO_CACHE_NAME));
        }
        return;
    }

    if (event.request.headers.has('range')) {
        event.respondWith(fetch(event.request).catch(() => new Response('', { status: 503 })));
        return;
    }

    // 2. API Requests — Stale-While-Revalidate (skip WBW /verses/by_chapter/ since IndexedDB caches it directly)
    if (url.origin === 'https://api.alquran.cloud' ||
        (url.origin === 'https://api.quran.com' && !url.pathname.includes('/verses/by_chapter/'))) {
        event.respondWith(
            caches.match(event.request, { ignoreVary: true }).then((cachedResponse) => {
                const networkFetch = fetch(event.request).then((networkResponse) => {
                    if (networkResponse.status === 200) {
                        const copy = networkResponse.clone();
                        event.waitUntil(
                            caches.open(DYNAMIC_CACHE_NAME).then((cache) => {
                                const putPromise = cache.put(event.request, copy);
                                if (++apiCacheWriteCount % 15 === 0) {
                                    return putPromise.then(() => trimCache(DYNAMIC_CACHE_NAME, MAX_API_ENTRIES));
                                }
                                return putPromise;
                            }).catch(() => {})
                        );
                    }
                    return networkResponse;
                }).catch(() => cachedResponse || new Response(JSON.stringify({ error: 'offline' }), {
                    status: 503,
                    headers: { 'Content-Type': 'application/json' }
                }));

                if (cachedResponse) {
                    event.waitUntil(networkFetch.catch(() => {}));
                    return cachedResponse;
                }
                return networkFetch;
            })
        );
        return;
    }

    // 3. Our own fonts and icons — Cache First, kept across app updates
    if (url.origin === self.location.origin && url.pathname.includes('/fonts/')) {
        event.respondWith(
            caches.match(event.request.url, { ignoreVary: true }).then((cachedResponse) => {
                if (cachedResponse) return cachedResponse;
                return fetch(event.request).then((networkResponse) => {
                    if (networkResponse.status === 200 && !networkResponse.redirected && !isPoisonedHtmlForAsset(event.request.url, networkResponse)) {
                        const copy = networkResponse.clone();
                        event.waitUntil(caches.open(FONTS_CACHE_NAME).then((cache) => cache.put(event.request.url, copy)).catch(() => {}));
                    }
                    return networkResponse;
                }).catch(() => new Response('', { status: 503 }));
            })
        );
        return;
    }

    // 4. Immutable local Diyanet Tafsir & Turkish WBW JSONs — Persistent Dedicated Cache First
    if (url.origin === self.location.origin && (url.pathname.includes('/data/tafsir/diyanet/') || url.pathname.includes('/data/wbw/tr/'))) {
        const targetCache = url.pathname.includes('/data/wbw/tr/') ? WBW_CACHE_NAME : TAFSIR_CACHE_NAME;
        event.respondWith(
            caches.match(event.request.url, { ignoreVary: true }).then((cachedResponse) => {
                if (cachedResponse) return cachedResponse;
                return fetch(event.request).then((networkResponse) => {
                    if (networkResponse.status === 200 && !networkResponse.redirected && !isPoisonedHtmlForAsset(event.request.url, networkResponse)) {
                        const copy = networkResponse.clone();
                        event.waitUntil(caches.open(targetCache).then((cache) => cache.put(event.request.url, copy)).catch(() => {}));
                    }
                    return networkResponse;
                }).catch(() => new Response(JSON.stringify({ error: 'offline' }), {
                    status: 503,
                    headers: { 'Content-Type': 'application/json' }
                }));
            })
        );
        return;
    }

    // 6. Same-origin Static Assets & App Shell
    if (url.origin !== self.location.origin) return;

    const isNavigation = event.request.mode === 'navigate';
    const route = url.pathname.slice(new URL(self.registration.scope).pathname.length);

    // Our own functions and our own text files: never stored here (the app keeps the texts in its own database)
    if (route.startsWith('api/') || route.startsWith('data/kuran/') || route.startsWith('data/yazi/')) return;

    // Shared verse links (/a/2/255) are answered by the server; without internet open the verse in the app itself
    const sharedVerse = /^a\/(\d{1,3})\/(\d{1,3})\/?$/.exec(route);
    if (isNavigation && sharedVerse) {
        event.respondWith(fetch(event.request).catch(() =>
            Response.redirect(`${self.registration.scope}#quran/${sharedVerse[1]}/${sharedVerse[2]}`)));
        return;
    }

    // Any other page than the app itself (tasi.html) must never be stored as "the app"
    if (isNavigation && route !== '' && route !== 'index.html') {
        event.respondWith(fetch(event.request).catch(() =>
            caches.match('./offline.html', { ignoreVary: true }).then((res) => res || Response.error())));
        return;
    }

    // 6a. HTML Navigations / index.html — Network First + sequential offline fallback (request -> ./index.html -> ./offline.html)
    const isHtmlNavigation = isNavigation
        || url.pathname === '/'
        || url.pathname.endsWith('/index.html');
    if (isHtmlNavigation) {
        event.respondWith(
            fetch(event.request).then((networkResponse) => {
                if (networkResponse && networkResponse.status === 200) {
                    const copyA = networkResponse.clone();
                    const copyB = networkResponse.clone();
                    event.waitUntil(
                        caches.open(CACHE_NAME).then((cache) => Promise.all([
                            cache.put(event.request, copyA),
                            cache.put('./index.html', copyB)
                        ])).catch(() => {})
                    );
                }
                return networkResponse;
            }).catch(() =>
                caches.match(event.request, { ignoreVary: true })
                    .then((cached) => cached || caches.match('./index.html', { ignoreVary: true }))
                    .then((res) => res || caches.match('./offline.html', { ignoreVary: true }))
            )
        );
        return;
    }

    // 6b. Content-hashed Vite /assets/* bundles — Cache First (immutable hashes; ignoreVary prevents crossorigin/Vary misses!)
    if (url.pathname.includes('/assets/')) {
        event.respondWith(
            caches.match(event.request.url, { ignoreVary: true }).then((cachedResponse) => {
                if (cachedResponse) return cachedResponse;
                return fetch(event.request).then((networkResponse) => {
                    if (networkResponse.status === 200 && !networkResponse.redirected && !isPoisonedHtmlForAsset(event.request.url, networkResponse)) {
                        const copy = networkResponse.clone();
                        event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(event.request.url, copy)).catch(() => {}));
                    }
                    return networkResponse;
                }).catch(() => new Response('', { status: 503 }));
            })
        );
        return;
    }

    // 6c. Other same-origin static files — Stale-While-Revalidate
    event.respondWith(
        caches.match(event.request.url, { ignoreVary: true }).then((cachedResponse) => {
            const networkFetch = fetch(event.request).then((networkResponse) => {
                if (networkResponse.status === 200 && !networkResponse.redirected && !isPoisonedHtmlForAsset(event.request.url, networkResponse)) {
                    const copy = networkResponse.clone();
                    event.waitUntil(caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy)).catch(() => {}));
                }
                return networkResponse;
            }).catch(() => cachedResponse || new Response('', { status: 503 }));

            if (cachedResponse) {
                event.waitUntil(networkFetch.catch(() => {}));
                return cachedResponse;
            }
            return networkFetch;
        })
    );
});
