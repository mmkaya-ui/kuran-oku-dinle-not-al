/**
 * 3-Tier Offline Quran Download Manager:
 *  Tier 1 — Full Quran Text + 6 Meals + 114 Diyanet Tafsirs + Search Index (~28 MB)
 *  Tier 2 — Individual Surah (or Juz) Text + Tafsir + Word/Ayah Timestamps + Continuous MP3
 *  Tier 3 — Full Quran Audio Pack (114 Surahs for selected reciter, resumable & cancellable)
 */
import { StorageWriteError, bigCache } from '../lib/storage.js';
import {
    AUDIO_CACHE_NAME,
    TAFSIR_CACHE_NAME,
    fetchWithRetry,
    getSurahNameTR,
    isCacheableSurah,
    isCompleteSurah,
    normalizeText,
    safeStorage,
    stripArabicDiacritics
} from './constants.js';
import { fetchFullTextFromApi, fetchOwnFullText, fetchSurahText, forEachScriptSurah } from './textSource.js';
import { WBW_CACHE_NAME, clearWbwMemoryCache, fetchSurahWordByWord } from './wordByWord.js';
import { QURAN_COM_REFRESH_MS, downloadSurahAudioMeta, surahAudioMetaKey } from './surahAudioMeta.js';

const OFFLINE_MANIFEST_KEY = 'quran_offline_surahs_v1';
const FULLTEXT_META_KEY = 'quran_offline_fulltext_v1';
const tafsirUrlFor = (sNum) => `./data/tafsir/diyanet/${sNum}.json`;
const surahTextKey = (sNum) => `quran_surah_v1_${sNum}`;
const FULLTEXT_REQUIRED_BYTES = 45 * 1024 * 1024;

export function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n <= 0) return '0 KB';
    if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
    return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export async function requestPersistentStorage() {
    try {
        if (navigator.storage?.persist) {
            return await navigator.storage.persist();
        }
    } catch {}
    return false;
}

export async function getStorageEstimate() {
    try {
        if (navigator.storage?.estimate) {
            const { usage = 0, quota = 0 } = await navigator.storage.estimate();
            return {
                usage,
                quota,
                formattedUsage: formatBytes(usage),
                formattedQuota: quota > 0 ? formatBytes(quota) : ''
            };
        }
    } catch {}
    return { usage: 0, quota: 0, formattedUsage: '0 KB', formattedQuota: '' };
}

/** Stops before a download that cannot fit, instead of failing halfway. Unknown free space never blocks. */
async function ensureFreeSpace(bytesNeeded) {
    const { usage, quota } = await getStorageEstimate();
    if (quota > 0 && bytesNeeded > 0 && quota - usage < bytesNeeded) {
        throw new StorageWriteError({ name: 'QuotaExceededError' });
    }
}

export function loadOfflineManifest() {
    try {
        const raw = safeStorage.getItem(OFFLINE_MANIFEST_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw);
        return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
    } catch {
        return {};
    }
}

export function saveOfflineManifest(manifest) {
    safeStorage.setItem(OFFLINE_MANIFEST_KEY, JSON.stringify(manifest || {}));
}

export function loadFullTextOfflineMeta() {
    try {
        const raw = safeStorage.getItem(FULLTEXT_META_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw);
        return (parsed && typeof parsed === 'object' && parsed.surahCount === 114) ? parsed : null;
    } catch {
        return null;
    }
}

export function saveFullTextOfflineMeta(meta) {
    if (!meta) safeStorage.removeItem(FULLTEXT_META_KEY);
    else safeStorage.setItem(FULLTEXT_META_KEY, JSON.stringify(meta));
}

export function getOfflineSummary(manifest) {
    const entries = Object.values(manifest || {});
    const totalBytes = entries.reduce((sum, item) => sum + (Number(item.bytes) || 0), 0);
    return {
        count: entries.length,
        totalBytes,
        formattedSize: formatBytes(totalBytes),
        surahNumbers: entries.map(e => Number(e.surahNumber)).sort((a, b) => a - b)
    };
}

const throwIfAborted = (signal) => {
    if (signal?.aborted) {
        const err = new Error('İndirme iptal edildi');
        err.name = 'AbortError';
        throw err;
    }
};

/**
 * TIER 1: Downloads ALL 114 Surahs (Arabic + Transliteration + 6 Turkish Meals),
 * full offline search index and all 114 Diyanet Kur'an Yolu Tafsirs (~28 MB).
 */
export async function downloadFullQuranTextAndTafsir({ includeAltScripts = false, includeWbw = false, signal, onProgress } = {}) {
    await requestPersistentStorage();
    await ensureFreeSpace(FULLTEXT_REQUIRED_BYTES);
    throwIfAborted(signal);

    onProgress?.({ percent: 2, label: 'Kur’an metin ve 6 meal indiriliyor...' });

    // Our own site gives everything in one file; the API is only the fallback (one request per text)
    const surahList = await fetchOwnFullText({ signal }) || await fetchFullTextFromApi({
        signal,
        onEdition: (i, total, label) => onProgress?.({
            percent: 4 + Math.round((i / total) * 34),
            label: `${label} indiriliyor (${i + 1}/${total})...`
        })
    });

    throwIfAborted(signal);
    onProgress?.({ percent: 40, label: '114 sure ve arama indeksi kaydediliyor...' });

    // Store all 114 surahs into IndexedDB + build the full offline search index in one pass
    const searchIndex = [];
    for (const { meta, ayahs } of surahList) {
        throwIfAborted(signal);
        ayahs.forEach((a) => {
            searchIndex.push({
                surah: { number: meta.number },
                number: a.number,
                numberInSurah: a.numberInSurah,
                normalizedText: normalizeText(`${a.diyanet} ${a.yazir} ${a.ates} ${a.ozturk} ${a.yildirim} ${a.yuksel} ${a.transliteration} ${stripArabicDiacritics(a.text || '')}`)
            });
        });
        // Strict: a full device must stop the download with a clear message, not end in a false "hazır ✓"
        await bigCache.setStrict(surahTextKey(meta.number), { meta, ayahs });
    }

    await bigCache.setStrict('quran_index_v3', searchIndex);
    await bigCache.remove('quran_index_v2').catch(() => {});
    await bigCache.remove('quran_index_v2_ts').catch(() => {});

    // Ensure lazy UI chunks are pre-fetched into Service Worker cache before user goes offline
    await Promise.allSettled([
        import('./components/ViewSettingsModal.jsx'),
        import('./components/ShareCardModal.jsx'),
        import('./components/HelpModal.jsx'),
        import('./components/MyNotesView.jsx'),
        import('./components/PlaylistsView.jsx')
    ]);

    // Optionally download Uthmani & Tajweed bulk editions
    let altScriptBytes = 0;
    let downloadedScripts = false;
    if (includeAltScripts) {
        const altScripts = [
            { id: 'uthmani', label: 'Osmanî Hat' },
            { id: 'tajweed', label: 'Renkli Tecvid' }
        ];
        let scriptsOk = 0;
        for (const sc of altScripts) {
            throwIfAborted(signal);
            onProgress?.({ percent: 48, label: `${sc.label} indiriliyor...` });
            try {
                await forEachScriptSurah(sc.id, async (surahNumber, map) => {
                    throwIfAborted(signal);
                    await bigCache.setStrict(`quran_script_v1_${sc.id}_${surahNumber}`, map);
                }, { signal });
                altScriptBytes += 2 * 1024 * 1024;
                scriptsOk++;
            } catch (err) {
                if (err?.name === 'AbortError' || err?.name === 'StorageWriteError') throw err;
                console.warn(`[Offline] ${sc.label} indirilemedi:`, err);
            }
        }
        downloadedScripts = scriptsOk === altScripts.length;
    }

    // Optionally download Turkish Word-by-Word (Kelime-Kelime Mana) for all 114 surahs
    let wbwCount = 0;
    if (includeWbw) {
        const batchSize = 4;
        for (let start = 1; start <= 114; start += batchSize) {
            throwIfAborted(signal);
            const batch = [];
            for (let s = start; s < Math.min(115, start + batchSize); s++) {
                batch.push((async () => {
                    const data = await fetchSurahWordByWord(s, { signal });
                    if (data) wbwCount++;
                })());
            }
            await Promise.all(batch);
            const pct = 52 + Math.round((Math.min(114, start + batchSize - 1) / 114) * 14);
            onProgress?.({
                percent: Math.min(66, pct),
                label: `Kelime manaları indiriliyor (${wbwCount}/114)...`
            });
        }
    }

    // Cache all 114 local Diyanet Kur'an Yolu Tafsir files (~16.5 MB) in batches of 6
    let cachedTafsirs = 0;
    let tafsirBytes = 0;
    try {
        if ('caches' in window) {
            const tafsirCache = await caches.open(TAFSIR_CACHE_NAME);
            const batchSize = 6;
            const basePct = includeWbw ? 66 : 58;
            const spanPct = 98 - basePct;
            for (let start = 1; start <= 114; start += batchSize) {
                throwIfAborted(signal);
                const batch = [];
                for (let s = start; s < Math.min(115, start + batchSize); s++) {
                    batch.push((async () => {
                        try {
                            const url = tafsirUrlFor(s);
                            const existing = await tafsirCache.match(url, { ignoreVary: true });
                            if (existing && existing.ok) {
                                const len = parseInt(existing.headers.get('content-length') || '0', 10);
                                tafsirBytes += len || 145000;
                                cachedTafsirs++;
                                return;
                            }
                            const res = await fetchWithRetry(url, { signal }, 2, 400);
                            if (isJsonResponse(res)) {
                                const len = parseInt(res.headers.get('content-length') || '0', 10);
                                tafsirBytes += len || 145000;
                                await tafsirCache.put(url, res.clone());
                                cachedTafsirs++;
                            }
                        } catch (err) {
                            if (err?.name === 'AbortError') throw err;
                        }
                    })());
                }
                await Promise.all(batch);
                throwIfAborted(signal);
                const pct = basePct + Math.round((Math.min(114, start + batchSize - 1) / 114) * spanPct);
                onProgress?.({
                    percent: Math.min(98, pct),
                    label: `Diyanet tefsirleri önbellekleniyor (${cachedTafsirs}/114)...`
                });
            }
        }
    } catch (err) {
        if (err?.name === 'AbortError') throw err;
    }

    // Read back what is really on the device before promising anything to the user
    const storedKeys = new Set(await bigCache.keysStrict());
    const textReady = surahList.every(s => storedKeys.has(surahTextKey(s.meta.number))) && storedKeys.has('quran_index_v3');
    if (!textReady) throw new StorageWriteError(null);

    const wbwApproxBytes = wbwCount * 95 * 1024;
    const meta = {
        surahCount: 114,
        hasTafsir: cachedTafsirs === 114,
        tafsirCount: cachedTafsirs,
        hasScripts: downloadedScripts,
        hasWbw: wbwCount === 114,
        requestedExtras: !!(includeAltScripts || includeWbw),
        wbwCount,
        approxBytes: tafsirBytes + altScriptBytes + wbwApproxBytes + 12 * 1024 * 1024,
        completedAt: Date.now()
    };
    saveFullTextOfflineMeta(meta);
    onProgress?.({ percent: 100, label: describeFullTextPackage(meta) });
    return meta;
}

/** True when everything the user asked for is really there (older packages carry no details and count as complete). */
export function isFullTextPackageComplete(meta) {
    if (!meta) return false;
    if (meta.hasTafsir === false) return false;
    return !meta.requestedExtras || (!!meta.hasScripts && !!meta.hasWbw);
}

/** Honest one-line result: names whatever could not be downloaded. */
export function describeFullTextPackage(meta) {
    if (!meta) return '';
    const missing = [];
    if (!meta.hasTafsir) missing.push(`tefsir ${meta.tafsirCount || 0}/114`);
    if (meta.requestedExtras && !meta.hasScripts) missing.push('Osmanî/Tecvid hat');
    if (meta.requestedExtras && !meta.hasWbw) missing.push(`kelime manası ${meta.wbwCount || 0}/114`);
    return missing.length === 0
        ? 'Tüm Kur’an metin, 6 meal ve tefsirler çevrimdışı hazır ✓'
        : `Metin ve 6 meal hazır. Eksik kalan: ${missing.join(', ')}. "Güncelle" ile tamamlayabilirsiniz.`;
}

const isJsonResponse = (res) => !!res?.ok && !/text\/html/i.test(res.headers?.get?.('content-type') || '');

const STALL_TIMEOUT_MS = 30000;
const MIN_AUDIO_BYTES = 2048;

/** One attempt to download an MP3. Fails when the connection stalls or the file arrives incomplete. */
async function downloadAudioOnce(url, { signal, onBytes }) {
    const controller = new AbortController();
    let stalled = false;
    let stallTimer = null;
    const armStallTimer = () => {
        clearTimeout(stallTimer);
        stallTimer = setTimeout(() => { stalled = true; controller.abort(); }, STALL_TIMEOUT_MS);
    };
    const onAbort = () => controller.abort();
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
        armStallTimer();
        const res = await fetch(url, { mode: 'cors', signal: controller.signal });
        if (!res.ok) {
            const err = new Error(`Ses dosyası indirilemedi (HTTP ${res.status})`);
            err.nonRetryable = res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429;
            throw err;
        }
        const contentType = res.headers.get('content-type') || 'audio/mpeg';
        if (/text\/html|json/i.test(contentType)) throw new Error('Ses yerine başka bir dosya geldi');
        const expected = parseInt(res.headers.get('content-length') || '0', 10);
        if (expected > 0) await ensureFreeSpace(expected);

        let blob;
        if (res.body && typeof res.body.getReader === 'function') {
            const reader = res.body.getReader();
            const chunks = [];
            let received = 0;
            while (true) {
                const { done, value } = await reader.read();
                if (done) break;
                armStallTimer();
                chunks.push(value);
                received += value.byteLength;
                onBytes?.(received, expected);
            }
            blob = new Blob(chunks, { type: contentType });
        } else {
            blob = await res.blob();
        }
        if (blob.size < MIN_AUDIO_BYTES || (expected > 0 && blob.size < expected)) {
            throw new Error('Ses dosyası eksik indi');
        }
        return { blob, contentType };
    } catch (err) {
        if (signal?.aborted) throwIfAborted(signal);
        if (stalled) throw new Error('Bağlantı durdu, ses indirilemedi');
        throw err;
    } finally {
        clearTimeout(stallTimer);
        signal?.removeEventListener('abort', onAbort);
    }
}

async function downloadAudio(url, options) {
    for (let attempt = 0; ; attempt++) {
        try {
            return await downloadAudioOnce(url, options);
        } catch (err) {
            if (err?.name === 'AbortError' || err?.name === 'StorageWriteError' || err?.nonRetryable || attempt >= 2) throw err;
            await new Promise(r => setTimeout(r, 800 * (attempt + 1)));
            throwIfAborted(options.signal);
        }
    }
}

/**
 * TIER 2: Single Surah Offline Package (Text + 6 Meals + Diyanet Tafsir + Word/Ayah Timestamps + MP3).
 */
export async function downloadSurahForOffline({ surahNumber, reciter, signal, onProgress }) {
    const sNum = parseInt(surahNumber, 10);
    if (!(sNum >= 1 && sNum <= 114)) throw new Error('Geçersiz sure numarası');
    if (!('caches' in window)) {
        throw new Error('Bu tarayıcı çevrimdışı ses önbelleğini desteklemiyor.');
    }
    await requestPersistentStorage();
    throwIfAborted(signal);

    onProgress?.(5);

    // 1. Ensure Surah text + 6 translations are cached in IndexedDB 
    const existingText = await bigCache.get(surahTextKey(sNum));
    if (!isCompleteSurah(existingText?.ayahs, sNum)) {
        const { meta, ayahs } = await fetchSurahText(sNum, { signal });
        if (!isCacheableSurah(ayahs, sNum)) throw new Error('Sure metni eksiksiz indirilemedi.');
        await bigCache.setStrict(surahTextKey(sNum), { meta, ayahs });
    }
    throwIfAborted(signal);
    onProgress?.(18);

    // 2. Cache Diyanet local Tafsir JSON in persistent Tafsir CacheStorage (best-effort)
    try {
        const tafsirCache = await caches.open(TAFSIR_CACHE_NAME);
        const tafsirUrl = tafsirUrlFor(sNum);
        const res = await fetchWithRetry(tafsirUrl, { signal }, 2, 400);
        if (isJsonResponse(res)) await tafsirCache.put(tafsirUrl, res);
    } catch (err) {
        if (err?.name === 'AbortError') throw err;
    }
    onProgress?.(25);

    // 3. Ensure Quran.com v4 ayah + word timestamps are cached for this reciter
    let audioUrl = reciter.getSurahUrl(sNum);
    try {
        const cachedMeta = await bigCache.get(surahAudioMetaKey(reciter.id, sNum));
        const isFresh = cachedMeta?.audioUrl && Date.now() - (Number(cachedMeta.fetchedAt) || 0) < QURAN_COM_REFRESH_MS;
        if (cachedMeta?.audioUrl) audioUrl = cachedMeta.audioUrl;
        if (!isFresh) {
            const meta = await downloadSurahAudioMeta(reciter.id, sNum, { signal, retries: 3, timeoutMs: 20000 });
            if (meta) audioUrl = meta.audioUrl;
        }
    } catch (err) {
        if (err?.name === 'AbortError') throw err;
    }
    throwIfAborted(signal);
    onProgress?.(35);

    // 4. Download & cache full continuous Surah MP3 with byte progress
    const { blob: finalBlob, contentType } = await downloadAudio(audioUrl, {
        signal,
        onBytes: (received, expected) => {
            if (expected > 0) onProgress?.(35 + Math.min(60, Math.round((received / expected) * 60)));
        }
    });
    throwIfAborted(signal);

    const totalBytes = finalBlob.size;
    try {
        const audioCache = await caches.open(AUDIO_CACHE_NAME);
        await audioCache.put(audioUrl, new Response(finalBlob, {
            status: 200,
            headers: {
                'Content-Type': contentType,
                'Content-Length': String(totalBytes),
                'Accept-Ranges': 'bytes'
            }
        }));
        if (!(await audioCache.match(audioUrl))) throw new Error('not stored');
    } catch (err) {
        throw new StorageWriteError(err);
    }
    onProgress?.(100);

    const entry = {
        surahNumber: sNum,
        surahName: getSurahNameTR(sNum),
        reciterId: reciter.id,
        reciterName: reciter.shortName,
        audioUrl,
        bytes: totalBytes,
        downloadedAt: Date.now()
    };

    const manifest = loadOfflineManifest();
    const previousUrl = manifest[sNum]?.audioUrl;
    if (previousUrl && previousUrl !== audioUrl && 'caches' in window) {
        try {
            const audioCache = await caches.open(AUDIO_CACHE_NAME);
            await audioCache.delete(previousUrl);
        } catch {}
    }
    manifest[sNum] = entry;
    saveOfflineManifest(manifest);
    return { entry, manifest };
}

/**
 * TIER 3: Resumable & cancellable Full-Quran Audio downloader (114 Surahs or subset for selected reciter).
 * Automatically skips surahs already cached for the same reciter so pausing & resuming continues seamlessly.
 */
export async function downloadFullQuranAudio({
    reciter,
    surahNumbers = Array.from({ length: 114 }, (_, i) => i + 1),
    signal,
    onProgress,
    onSurahComplete
} = {}) {
    await requestPersistentStorage();
    const cachedUrls = await readCachedAudioUrls();
    const sumBytes = (m) => Object.values(m).reduce((s, e) => s + (Number(e.bytes) || 0), 0);
    let totalBytes = sumBytes(loadOfflineManifest());
    let completed = 0;
    let skipped = 0;
    let failuresInARow = 0;
    const failed = [];

    for (const sNum of surahNumbers) {
        throwIfAborted(signal);
        const sName = getSurahNameTR(sNum);
        const position = completed + failed.length;
        const existing = loadOfflineManifest()[sNum];

        // Trust the list only if the audio file is really still on the device
        const stillStored = existing && (!cachedUrls || cachedUrls.has(toAbsoluteUrl(existing.audioUrl)));
        if (stillStored && Number(existing.reciterId) === Number(reciter.id)) {
            completed++;
            skipped++;
            onProgress?.({
                percent: Math.round(((position + 1) / surahNumbers.length) * 100),
                label: `${sName} zaten hazır (${completed}/${surahNumbers.length}) · ${formatBytes(totalBytes)}`
            });
            continue;
        }

        try {
            const { manifest: updated } = await downloadSurahForOffline({
                surahNumber: sNum,
                reciter,
                signal,
                onProgress: (subPct) => {
                    const overall = Math.round(((position + subPct / 100) / surahNumbers.length) * 100);
                    onProgress?.({
                        percent: Math.min(99, overall),
                        label: `${sNum}. ${sName} indiriliyor (${position + 1}/${surahNumbers.length}) · ${formatBytes(totalBytes)}`
                    });
                }
            });
            totalBytes = sumBytes(updated);
            completed++;
            failuresInARow = 0;
            onSurahComplete?.(updated);
        } catch (err) {
            if (err?.name === 'AbortError' || err?.name === 'StorageWriteError') throw err;
            // One bad file must not throw away the whole pack; a dead connection must not loop 114 times
            console.warn(`[Offline] ${sName} atlandı:`, err);
            failed.push(sNum);
            failuresInARow++;
            if (failuresInARow >= 3) throw err;
        }
    }

    onProgress?.({
        percent: 100,
        label: failed.length === 0
            ? `${surahNumbers.length} sure ses paketi hazır (${formatBytes(totalBytes)}) ✓`
            : `${completed} sure hazır, ${failed.length} sure indirilemedi`
    });
    return { manifest: loadOfflineManifest(), completed, skipped, failed, totalBytes };
}

/** Surahs stored with another reciter: starting a full pack for `reciterId` replaces these recordings. */
export function listSurahsOfOtherReciters(manifest, reciterId) {
    return Object.values(manifest || {}).filter(e => e && Number(e.reciterId) !== Number(reciterId));
}

const toAbsoluteUrl = (url) => {
    try { return new URL(url, typeof window !== 'undefined' ? window.location.href : undefined).href; } catch { return String(url || ''); }
};

/** URLs really present in the audio cache, or null when that cannot be checked. */
async function readCachedAudioUrls() {
    if (typeof window === 'undefined' || !('caches' in window)) return null;
    try {
        const cache = await caches.open(AUDIO_CACHE_NAME);
        return new Set((await cache.keys()).map(req => req.url));
    } catch {
        return null;
    }
}

/**
 * Browsers may silently delete stored files when space is low. Compares our "hazır" lists with what is
 * really on the device and drops what is gone, so the app never promises something it does not have.
 */
export async function reconcileOfflineState() {
    const manifest = loadOfflineManifest();
    const fullText = loadFullTextOfflineMeta();
    const lostSurahs = [];

    if (Object.keys(manifest).length > 0) {
        const cachedUrls = await readCachedAudioUrls();
        if (cachedUrls) {
            const latest = loadOfflineManifest(); // it may have grown while we were reading
            for (const [key, entry] of Object.entries(manifest)) {
                if (!latest[key] || latest[key].downloadedAt !== entry.downloadedAt) continue;
                if (!entry?.audioUrl || !cachedUrls.has(toAbsoluteUrl(entry.audioUrl))) {
                    lostSurahs.push(Number(key));
                    delete latest[key];
                }
            }
            if (lostSurahs.length > 0) saveOfflineManifest(latest);
        }
    }

    let fullTextLost = false;
    if (fullText) {
        try {
            const keys = new Set(await bigCache.keysStrict());
            const textOk = keys.has('quran_index_v3')
                && Array.from({ length: 114 }, (_, i) => surahTextKey(i + 1)).every(k => keys.has(k));
            if (!textOk) {
                fullTextLost = true;
                saveFullTextOfflineMeta(null);
            }
        } catch {
            // Unreadable right now: keep the mark rather than guess
        }
    }
    return { manifest: loadOfflineManifest(), fullText: loadFullTextOfflineMeta(), lostSurahs, fullTextLost };
}

export async function removeOfflineSurah(surahNumber) {
    const sNum = parseInt(surahNumber, 10);
    const manifest = loadOfflineManifest();
    const entry = manifest[sNum];
    if (entry?.audioUrl && 'caches' in window) {
        try {
            const audioCache = await caches.open(AUDIO_CACHE_NAME);
            await audioCache.delete(entry.audioUrl);
        } catch {}
    }
    delete manifest[sNum];
    saveOfflineManifest(manifest);
    return manifest;
}

export async function clearAllOfflineSurahs() {
    if ('caches' in window) {
        try {
            await caches.delete(AUDIO_CACHE_NAME);
        } catch {}
    }
    saveOfflineManifest({});
    return {};
}

/**
 * Deletes the full text package. Surahs downloaded one by one (with audio) keep their own text and tafsir,
 * because they are still listed as ready for offline use.
 */
export async function clearFullTextOffline() {
    const keepSurahs = new Set(Object.keys(loadOfflineManifest()).map(Number).filter(n => n >= 1 && n <= 114));
    if ('caches' in window) {
        try {
            if (keepSurahs.size === 0) {
                await caches.delete(TAFSIR_CACHE_NAME);
            } else {
                const keepUrls = new Set([...keepSurahs].map(n => toAbsoluteUrl(tafsirUrlFor(n))));
                const tafsirCache = await caches.open(TAFSIR_CACHE_NAME);
                const requests = await tafsirCache.keys();
                await Promise.all(requests.filter(r => !keepUrls.has(r.url)).map(r => tafsirCache.delete(r)));
            }
        } catch {}
        try {
            await caches.delete(WBW_CACHE_NAME);
        } catch {}
    }
    clearWbwMemoryCache();
    try {
        await bigCache.removeMatching((key) => {
            const text = /^quran_surah_v1_(\d+)$/.exec(key);
            if (text) return !keepSurahs.has(Number(text[1]));
            return key.startsWith('quran_script_v1_')
                || key.startsWith('quran_wbw_tr_v1_')
                || key.startsWith('quran_wbw_tr_v2_')
                || key === 'quran_index_v3'
                || key === 'quran_meta_pages_v1';
        });
    } catch {}
    saveFullTextOfflineMeta(null);
    return { keptSurahs: [...keepSurahs].sort((a, b) => a - b) };
}
