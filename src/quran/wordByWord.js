/**
 * Turkish Word-by-Word (Kelime-Kelime Mana) fetcher & IndexedDB cache.
 * Combines our complete, verified local Turkish WBW dataset (`/data/wbw/tr/{1..114}.json`,
 * derived from QUL Turkish WBW with 0 English gaps) with Quran.com v4 API (`language=tr`)
 * for Uthmani word text & Latin transliteration — never falling back to English meanings.
 */
import { bigCache } from '../lib/storage.js';
import { AYAH_COUNTS, fetchJsonWithRetry, getBoundedMapEntry, setBoundedMapEntry } from './constants.js';
import { QURAN_COM_REFRESH_MS } from './surahAudioMeta.js';

export const WBW_CACHE_NAME = 'quran-wbw-v1';
const MAX_MEMORY_WBW_SURAHS = 12;
const memoryCache = new Map();
const inFlight = new Map();

export function clearWbwMemoryCache() {
    memoryCache.clear();
}

export function parseWbwVersesResponse(verses, localTrByAyah = null) {
    const map = {};
    if (!Array.isArray(verses)) return map;
    for (const verse of verses) {
        const ayahNum = Number(verse?.verse_number || String(verse?.verse_key || '').split(':')[1]);
        if (!ayahNum) continue;
        const localList = Array.isArray(localTrByAyah?.[ayahNum]) ? localTrByAyah[ayahNum] : null;
        const wordsMap = {};
        let wordIdx = 0;
        for (const w of (verse.words || [])) {
            // Skip non-word marker glyphs ('end', 'pause', etc.) so positions stay 1:1 aligned with ArabicVerseText
            if (w?.char_type_name && w.char_type_name !== 'word') continue;
            wordIdx++;
            const localTr = typeof localList?.[wordIdx - 1] === 'string' ? localList[wordIdx - 1].trim() : '';
            const apiLang = String(w.translation?.language_name || '').toLowerCase();
            // Reject English fallback strings returned by Quran.com when its Turkish WBW entry is missing
            const apiTr = (!apiLang || apiLang === 'turkish') ? (w.translation?.text || '') : '';
            wordsMap[wordIdx] = {
                ar: w.text_uthmani || w.text || '',
                tr: localTr || apiTr,
                translit: w.transliteration?.text || ''
            };
        }
        map[ayahNum] = wordsMap;
    }
    return map;
}

export function buildWbwFromLocalTr(localTrByAyah) {
    const map = {};
    if (!localTrByAyah || typeof localTrByAyah !== 'object') return map;
    for (const [ayahKey, list] of Object.entries(localTrByAyah)) {
        const ayahNum = Number(ayahKey);
        if (!ayahNum || !Array.isArray(list)) continue;
        const wordsMap = {};
        for (let i = 0; i < list.length; i++) {
            wordsMap[i + 1] = {
                ar: '',
                tr: typeof list[i] === 'string' ? list[i] : '',
                translit: ''
            };
        }
        map[ayahNum] = wordsMap;
    }
    return map;
}

async function fetchLocalTurkishWbw(sNum, signal) {
    try {
        return await fetchJsonWithRetry(`./data/wbw/tr/${sNum}.json`, {
            signal,
            retries: 2,
            validate: (json) => !!json && typeof json === 'object' && !Array.isArray(json)
        });
    } catch (err) {
        if (err?.name === 'AbortError') throw err;
        return null;
    }
}

async function fetchQuranComWbwVerses(sNum, signal) {
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return null;
    const allVerses = [];
    let page = 1;
    let guard = 0;
    while (page && guard < 20) {
        if (signal?.aborted) {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            throw err;
        }
        guard++;
        const url = `https://api.quran.com/api/v4/verses/by_chapter/${sNum}?words=true&language=tr&word_fields=text_uthmani&per_page=300&page=${page}`;
        const data = await fetchJsonWithRetry(url, { signal, retries: 2, delayMs: 400 });
        if (Array.isArray(data?.verses)) allVerses.push(...data.verses);
        page = data?.pagination?.next_page || null;
    }
    return (!page && allVerses.length > 0) ? allVerses : null;
}

const wordsKey = (sNum) => `quran_wbw_tr_v2_${sNum}`;
const wordsDateKey = (sNum) => `quran_wbw_tr_v2_date_${sNum}`;

function storeWords(sNum, words) {
    bigCache.set(wordsKey(sNum), words).catch(() => {});
    bigCache.set(wordsDateKey(sNum), Date.now()).catch(() => {});
}

/** Quran.com asks for a fresh copy at least weekly. The stored one stays in use until a complete new one is there. */
async function refreshQuietlyWhenOld(sNum) {
    try {
        if (navigator.onLine === false) return;
        const storedAt = Number(await bigCache.get(wordsDateKey(sNum))) || 0;
        if (Date.now() - storedAt < QURAN_COM_REFRESH_MS) return;
        const [localTr, verses] = await Promise.all([fetchLocalTurkishWbw(sNum), fetchQuranComWbwVerses(sNum)]);
        if (!localTr || !verses) return;
        const fresh = parseWbwVersesResponse(verses, localTr);
        if (Object.keys(fresh).length === AYAH_COUNTS[sNum - 1]) storeWords(sNum, fresh);
    } catch {}
}

export async function fetchSurahWordByWord(surahNumber, { signal } = {}) {
    const sNum = parseInt(surahNumber, 10);
    if (!(sNum >= 1 && sNum <= 114)) return null;

    const memHit = getBoundedMapEntry(memoryCache, sNum);
    if (memHit) return memHit;
    if (!signal && inFlight.has(sNum)) return inFlight.get(sNum);

    const cacheKey = wordsKey(sNum);
    const promise = (async () => {
        try {
            const cached = await bigCache.get(cacheKey);
            if (cached && typeof cached === 'object' && Object.keys(cached).length > 0) {
                setBoundedMapEntry(memoryCache, sNum, cached, MAX_MEMORY_WBW_SURAHS);
                refreshQuietlyWhenOld(sNum);
                return cached;
            }

            const [localRes, remoteRes] = await Promise.allSettled([
                fetchLocalTurkishWbw(sNum, signal),
                fetchQuranComWbwVerses(sNum, signal)
            ]);
            if (signal?.aborted) {
                const err = new Error('Aborted');
                err.name = 'AbortError';
                throw err;
            }

            const localTr = localRes.status === 'fulfilled' ? localRes.value : null;
            const remoteVerses = remoteRes.status === 'fulfilled' ? remoteRes.value : null;

            if (remoteVerses && remoteVerses.length > 0) {
                const combined = parseWbwVersesResponse(remoteVerses, localTr);
                if (Object.keys(combined).length > 0) {
                    // Only cache in RAM & IndexedDB v2 once verified local Turkish meanings are merged
                    // (never pin a degraded empty-Turkish response if local JSON temporarily failed!)
                    // ...and only when no verse is missing from the answer
                    if (localTr && Object.keys(combined).length === AYAH_COUNTS[sNum - 1]) {
                        setBoundedMapEntry(memoryCache, sNum, combined, MAX_MEMORY_WBW_SURAHS);
                        storeWords(sNum, combined);
                        bigCache.remove(`quran_wbw_tr_v1_${sNum}`).catch(() => {});
                    }
                    return combined;
                }
            }

            // Offline or Quran.com unavailable: still return 100% Turkish word meanings from local dataset!
            if (localTr) {
                const localOnly = buildWbwFromLocalTr(localTr);
                if (Object.keys(localOnly).length > 0) {
                    setBoundedMapEntry(memoryCache, sNum, localOnly, MAX_MEMORY_WBW_SURAHS);
                    return localOnly;
                }
            }

            return null;
        } catch (err) {
            if (err?.name === 'AbortError') throw err;
            console.warn(`[WBW] Failed to load Turkish meanings for surah ${sNum}:`, err);
            return null;
        } finally {
            if (!signal) inFlight.delete(sNum);
        }
    })();

    if (!signal) inFlight.set(sNum, promise);
    return promise;
}
