/**
 * 3-Tier Offline Quran Download Manager:
 *  Tier 1 — Full Quran Text + 6 Meals + 114 Diyanet Tafsirs + 604-Page Map + Search Index (~28 MB)
 *  Tier 2 — Individual Surah (or Juz) Text + Tafsir + Word/Ayah Timestamps + Continuous MP3
 *  Tier 3 — Full Quran Audio Pack (114 Surahs for selected reciter, resumable & cancellable)
 */
import { bigCache } from '../lib/storage.js';
import {
    API_BASE,
    AUDIO_CACHE_NAME,
    EDITIONS,
    TAFSIR_CACHE_NAME,
    combineAyahEditions,
    fetchWithRetry,
    getReciterById,
    getSurahNameTR,
    normalizeText,
    safeStorage,
    stripArabicDiacritics
} from './constants.js';
import { WBW_CACHE_NAME, clearWbwMemoryCache, fetchSurahWordByWord } from './wordByWord.js';
import { SURAH_AUDIO_META_CACHE_PREFIX, parseSurahAudioSegments } from './audioRecoveryUtils.js';

const OFFLINE_MANIFEST_KEY = 'quran_offline_surahs_v1';
const FULLTEXT_META_KEY = 'quran_offline_fulltext_v1';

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
 * full offline search index, 604-page Mushaf map, and all 114 Diyanet Kur'an Yolu Tafsirs (~28 MB).
 */
export async function downloadFullQuranTextAndTafsir({ includeAltScripts = false, includeWbw = false, signal, onProgress } = {}) {
    await requestPersistentStorage();
    throwIfAborted(signal);

    onProgress?.({ percent: 2, label: 'Kur’an metin ve 6 meal indiriliyor...' });

    const bulkKeys = [
        { key: 'arabic',          ed: EDITIONS.arabic,          label: 'Arapça metin' },
        { key: 'transliteration', ed: EDITIONS.transliteration, label: 'Türkçe okunuş' },
        { key: 'diyanet',         ed: EDITIONS.tr_diyanet,      label: 'Diyanet meali' },
        { key: 'yazir',           ed: EDITIONS.tr_yazir,        label: 'Elmalılı meali' },
        { key: 'ates',            ed: EDITIONS.tr_ates,         label: 'Süleyman Ateş meali' },
        { key: 'ozturk',          ed: EDITIONS.tr_ozturk,       label: 'Yaşar Nuri meali' },
        { key: 'yildirim',        ed: EDITIONS.tr_yildirim,     label: 'Suat Yıldırım meali' },
        { key: 'yuksel',          ed: EDITIONS.tr_yuksel,       label: 'Edip Yüksel meali' }
    ];

    const editionSurahs = {};
    for (let i = 0; i < bulkKeys.length; i++) {
        throwIfAborted(signal);
        const item = bulkKeys[i];
        onProgress?.({
            percent: 4 + Math.round((i / bulkKeys.length) * 34),
            label: `${item.label} indiriliyor (${i + 1}/${bulkKeys.length})...`
        });
        const res = await fetchWithRetry(`${API_BASE}/quran/${item.ed}`, { signal }, 2, 400);
        const json = await res.json();
        const surahs = json?.data?.surahs;
        if (!Array.isArray(surahs) || surahs.length !== 114) {
            throw new Error(`${item.label} eksiksiz alınamadı`);
        }
        editionSurahs[item.key] = surahs;
    }

    throwIfAborted(signal);
    onProgress?.({ percent: 40, label: '114 sure ve arama indeksi kaydediliyor...' });

    // Store all 114 surahs into IndexedDB + build full offline search index + surah catalog in one pass
    const defaultReciter = getReciterById(7);
    const baseSurahs = editionSurahs.arabic;
    const searchIndex = [];
    const surahCatalog = [];
    for (let sIdx = 0; sIdx < baseSurahs.length; sIdx++) {
        throwIfAborted(signal);
        const arSurah = baseSurahs[sIdx];
        const sNum = arSurah.number;
        const trSurahName = getSurahNameTR(sNum);
        const ayahs = (arSurah.ayahs || []).map((arAyah, aIdx) => {
            const transliteration = editionSurahs.transliteration[sIdx]?.ayahs?.[aIdx]?.text || '';
            const diyanet = editionSurahs.diyanet[sIdx]?.ayahs?.[aIdx]?.text || '';
            const yazir = editionSurahs.yazir[sIdx]?.ayahs?.[aIdx]?.text || '';
            const ates = editionSurahs.ates[sIdx]?.ayahs?.[aIdx]?.text || '';
            const ozturk = editionSurahs.ozturk[sIdx]?.ayahs?.[aIdx]?.text || '';
            const yildirim = editionSurahs.yildirim[sIdx]?.ayahs?.[aIdx]?.text || '';
            const yuksel = editionSurahs.yuksel[sIdx]?.ayahs?.[aIdx]?.text || '';
            searchIndex.push({
                surah: { number: sNum },
                number: arAyah.number,
                numberInSurah: arAyah.numberInSurah,
                normalizedText: normalizeText(`${diyanet} ${yazir} ${ates} ${ozturk} ${yildirim} ${yuksel} ${transliteration} ${stripArabicDiacritics(arAyah.text || '')}`)
            });
            return {
                ...arAyah,
                surahName: trSurahName,
                surahNumber: sNum,
                transliteration,
                diyanet,
                yazir,
                ates,
                ozturk,
                yildirim,
                yuksel,
                audio: defaultReciter.getAyahUrl(sNum, arAyah.numberInSurah)
            };
        });
        const meta = {
            number: sNum,
            name: arSurah.name,
            englishName: arSurah.englishName,
            numberOfAyahs: ayahs.length,
            revelationType: arSurah.revelationType
        };
        surahCatalog.push(meta);
        await bigCache.set(`quran_surah_v1_${sNum}`, { meta, ayahs });
    }

    await bigCache.set('quran_surah_list_v1', surahCatalog).catch(() => {});
    await bigCache.set('quran_index_v3', searchIndex).catch(() => {});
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

    // Cache 604-page Mushaf metadata
    try {
        throwIfAborted(signal);
        const metaRes = await fetchWithRetry(`${API_BASE}/meta`, { signal }, 2, 400);
        const metaJson = await metaRes.json();
        const pages = metaJson?.data?.pages?.references;
        if (Array.isArray(pages) && pages.length >= 604) {
            await bigCache.set('quran_meta_pages_v1', pages);
        }
    } catch (err) {
        if (err?.name === 'AbortError') throw err;
    }

    // Optionally download Uthmani & Tajweed bulk editions
    let altScriptBytes = 0;
    let downloadedScripts = false;
    if (includeAltScripts) {
        const altScripts = [
            { id: 'uthmani', edition: 'quran-uthmani', label: 'Osmanî Hat' },
            { id: 'tajweed', edition: 'quran-tajweed', label: 'Renkli Tecvid' }
        ];
        let scriptsOk = 0;
        for (const sc of altScripts) {
            throwIfAborted(signal);
            onProgress?.({ percent: 48, label: `${sc.label} indiriliyor...` });
            try {
                const res = await fetchWithRetry(`${API_BASE}/quran/${sc.edition}`, { signal }, 2, 400);
                const json = await res.json();
                const list = json?.data?.surahs || [];
                if (list.length === 114) {
                    for (const s of list) {
                        throwIfAborted(signal);
                        const map = {};
                        (s.ayahs || []).forEach(a => { map[a.numberInSurah] = a.text; });
                        await bigCache.set(`quran_script_v1_${sc.id}_${s.number}`, map);
                    }
                    altScriptBytes += 2 * 1024 * 1024;
                    scriptsOk++;
                }
            } catch (err) {
                if (err?.name === 'AbortError') throw err;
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
                            const url = `./data/tafsir/diyanet/${s}.json`;
                            const existing = await tafsirCache.match(url, { ignoreVary: true });
                            if (existing && existing.ok) {
                                const len = parseInt(existing.headers.get('content-length') || '0', 10);
                                tafsirBytes += len || 145000;
                                cachedTafsirs++;
                                return;
                            }
                            const res = await fetch(url, { signal });
                            if (res.ok) {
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

    const wbwApproxBytes = wbwCount * 95 * 1024;
    const meta = {
        surahCount: 114,
        hasTafsir: cachedTafsirs === 114,
        tafsirCount: cachedTafsirs,
        hasScripts: downloadedScripts,
        hasWbw: wbwCount === 114,
        wbwCount,
        approxBytes: tafsirBytes + altScriptBytes + wbwApproxBytes + 12 * 1024 * 1024,
        completedAt: Date.now()
    };
    saveFullTextOfflineMeta(meta);
    onProgress?.({ percent: 100, label: 'Tüm Kur’an metin, 6 meal ve tefsirler çevrimdışı hazır ✓' });
    return meta;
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

    // 1. Ensure Surah text + 6 translations are cached in IndexedDB (single editions request)
    const textCacheKey = `quran_surah_v1_${sNum}`;
    const existingText = await bigCache.get(textCacheKey);
    if (!existingText || !Array.isArray(existingText.ayahs) || existingText.ayahs.length === 0) {
        const editionsStr = `${EDITIONS.arabic},${EDITIONS.transliteration},${EDITIONS.tr_diyanet},${EDITIONS.tr_yazir},${EDITIONS.tr_ates},${EDITIONS.tr_ozturk},${EDITIONS.tr_yildirim},${EDITIONS.tr_yuksel},${EDITIONS.audio}`;
        const editionsRes = await fetchWithRetry(`${API_BASE}/surah/${sNum}/editions/${editionsStr}`, { signal });
        const editionsData = await editionsRes.json();
        const firstEd = Array.isArray(editionsData?.data) ? editionsData.data[0] : null;
        const baseAyahs = Array.isArray(firstEd?.ayahs) ? firstEd.ayahs : [];
        const combinedAyahs = combineAyahEditions(baseAyahs, editionsData.data, sNum);
        if (combinedAyahs.length === 0) {
            throw new Error('Sure metni indirilemedi.');
        }
        const { ayahs: _stripAyahs, ...slimMeta } = firstEd || {};
        await bigCache.set(textCacheKey, { meta: slimMeta, ayahs: combinedAyahs });
    }
    throwIfAborted(signal);
    onProgress?.(18);

    // 2. Cache Diyanet local Tafsir JSON in persistent Tafsir CacheStorage (best-effort)
    try {
        const tafsirCache = await caches.open(TAFSIR_CACHE_NAME);
        const tafsirUrl = `./data/tafsir/diyanet/${sNum}.json`;
        const res = await fetch(tafsirUrl, { signal });
        if (res.ok) await tafsirCache.put(tafsirUrl, res.clone());
    } catch (err) {
        if (err?.name === 'AbortError') throw err;
    }
    onProgress?.(25);

    // 3. Ensure Quran.com v4 ayah + word timestamps are cached for this reciter
    let audioUrl = reciter.getSurahUrl(sNum);
    try {
        const metaKey = `${SURAH_AUDIO_META_CACHE_PREFIX}${reciter.id}_${sNum}`;
        const cachedMeta = await bigCache.get(metaKey);
        if (cachedMeta?.audioUrl) {
            audioUrl = cachedMeta.audioUrl;
        } else {
            const res = await fetchWithRetry(`https://api.quran.com/api/v4/chapter_recitations/${reciter.id}/${sNum}?segments=true`, { signal }, 2, 400);
            const data = await res.json();
            const af = data?.audio_file;
            if (af?.audio_url && Array.isArray(af.timestamps)) {
                audioUrl = af.audio_url;
                const segments = parseSurahAudioSegments(af.timestamps);
                await bigCache.set(metaKey, { reciterId: reciter.id, surahNumber: sNum, audioUrl, segments });
            }
        }
    } catch (err) {
        if (err?.name === 'AbortError') throw err;
    }
    throwIfAborted(signal);
    onProgress?.(35);

    // 4. Download & cache full continuous Surah MP3 with byte progress
    const audioRes = await fetch(audioUrl, { mode: 'cors', signal });
    if (!audioRes.ok) throw new Error(`Ses dosyası indirilemedi (HTTP ${audioRes.status})`);

    const contentLength = parseInt(audioRes.headers.get('content-length') || '0', 10);
    const contentType = audioRes.headers.get('content-type') || 'audio/mpeg';
    let finalBlob;

    if (audioRes.body && typeof audioRes.body.getReader === 'function') {
        const reader = audioRes.body.getReader();
        const chunks = [];
        let received = 0;
        while (true) {
            throwIfAborted(signal);
            const { done, value } = await reader.read();
            if (done) break;
            chunks.push(value);
            received += value.byteLength;
            if (contentLength > 0) {
                const pct = 35 + Math.min(60, Math.round((received / contentLength) * 60));
                onProgress?.(pct);
            }
        }
        finalBlob = new Blob(chunks, { type: contentType });
    } else {
        finalBlob = await audioRes.blob();
    }

    const totalBytes = finalBlob.size || contentLength || 0;
    try {
        const audioCache = await caches.open(AUDIO_CACHE_NAME);
        const cacheResp = new Response(finalBlob, {
            status: 200,
            headers: {
                'Content-Type': contentType,
                'Content-Length': String(totalBytes),
                'Accept-Ranges': 'bytes'
            }
        });
        await audioCache.put(audioUrl, cacheResp);
    } catch (err) {
        throw new Error('Cihaz depolama alanı yetersiz — ses önbelleğe kaydedilemedi.');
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
    const manifest = loadOfflineManifest();
    let totalBytes = Object.values(manifest).reduce((s, e) => s + (Number(e.bytes) || 0), 0);
    let completed = 0;
    let skipped = 0;

    for (let i = 0; i < surahNumbers.length; i++) {
        throwIfAborted(signal);
        const sNum = surahNumbers[i];
        const sName = getSurahNameTR(sNum);
        const existing = manifest[sNum];

        if (existing && existing.reciterId === reciter.id) {
            completed++;
            skipped++;
            onProgress?.({
                percent: Math.round((completed / surahNumbers.length) * 100),
                label: `${sName} zaten hazır (${completed}/${surahNumbers.length}) · ${formatBytes(totalBytes)}`
            });
            continue;
        }

        const { entry, manifest: updated } = await downloadSurahForOffline({
            surahNumber: sNum,
            reciter,
            signal,
            onProgress: (subPct) => {
                const overall = Math.round(((completed + subPct / 100) / surahNumbers.length) * 100);
                onProgress?.({
                    percent: Math.min(99, overall),
                    label: `${sNum}. ${sName} indiriliyor (${completed + 1}/${surahNumbers.length}) · ${formatBytes(totalBytes)}`
                });
            }
        });

        manifest[sNum] = entry;
        totalBytes = Object.values(updated).reduce((s, e) => s + (Number(e.bytes) || 0), 0);
        completed++;
        onSurahComplete?.(updated);
    }

    onProgress?.({
        percent: 100,
        label: `${surahNumbers.length} sure ses paketi hazır (${formatBytes(totalBytes)}) ✓`
    });
    return { manifest: loadOfflineManifest(), completed, skipped, totalBytes };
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

export async function clearFullTextOffline() {
    if ('caches' in window) {
        try {
            await caches.delete(TAFSIR_CACHE_NAME);
        } catch {}
        try {
            await caches.delete(WBW_CACHE_NAME);
        } catch {}
    }
    clearWbwMemoryCache();
    try {
        await bigCache.removeMatching((key) =>
            key.startsWith('quran_surah_v1_')
            || key.startsWith('quran_script_v1_')
            || key.startsWith('quran_wbw_tr_v1_')
            || key.startsWith('quran_wbw_tr_v2_')
            || key === 'quran_index_v3'
            || key === 'quran_meta_pages_v1'
        );
    } catch {}
    saveFullTextOfflineMeta(null);
    return null;
}
