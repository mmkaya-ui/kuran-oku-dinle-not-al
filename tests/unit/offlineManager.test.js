import { describe, it, expect, beforeEach } from 'vitest';
import {
    formatBytes,
    loadOfflineManifest,
    saveOfflineManifest,
    getOfflineSummary,
    clearFullTextOffline,
    describeFullTextPackage,
    isFullTextPackageComplete,
    listSurahsOfOtherReciters,
    loadFullTextOfflineMeta,
    reconcileOfflineState,
    saveFullTextOfflineMeta
} from '../../src/quran/offlineManager.js';
import { bigCache } from '../../src/lib/storage.js';
import { TAFSIR_CACHE_NAME } from '../../src/quran/constants.js';
import { WBW_CACHE_NAME } from '../../src/quran/wordByWord.js';

describe('offlineManager', () => {
    beforeEach(() => {
        const store = new Map();
        globalThis.localStorage = {
            getItem: (k) => (store.has(k) ? store.get(k) : null),
            setItem: (k, v) => { store.set(k, String(v)); },
            removeItem: (k) => { store.delete(k); },
            clear: () => { store.clear(); }
        };
    });

    it('formats byte counts cleanly in KB and MB', () => {
        expect(formatBytes(0)).toBe('0 KB');
        expect(formatBytes(512)).toBe('1 KB');
        expect(formatBytes(15 * 1024)).toBe('15 KB');
        expect(formatBytes(2.5 * 1024 * 1024)).toBe('2.5 MB');
        expect(formatBytes(18.4 * 1024 * 1024)).toBe('18.4 MB');
    });

    it('persists, reloads, and summarizes offline surah manifest', () => {
        expect(loadOfflineManifest()).toEqual({});
        expect(getOfflineSummary({})).toEqual({
            count: 0,
            totalBytes: 0,
            formattedSize: '0 KB',
            surahNumbers: []
        });

        const manifest = {
            114: { surahNumber: 114, surahName: 'Nâs', reciterId: 7, reciterName: 'Afasi', bytes: 256 * 1024 },
            36: { surahNumber: 36, surahName: 'Yâsîn', reciterId: 6, reciterName: 'Husari', bytes: 5 * 1024 * 1024 }
        };
        saveOfflineManifest(manifest);

        const reloaded = loadOfflineManifest();
        expect(Object.keys(reloaded)).toHaveLength(2);
        expect(reloaded[36].reciterName).toBe('Husari');

        const summary = getOfflineSummary(reloaded);
        expect(summary.count).toBe(2);
        expect(summary.surahNumbers).toEqual([36, 114]);
        expect(summary.formattedSize).toBe('5.3 MB');
    });

    it('clearFullTextOffline removes both v1 and v2 WBW IndexedDB keys plus tafsir & WBW CacheStorage buckets', async () => {
        const deletedCaches = [];
        const removedKeys = [];
        const origWindow = globalThis.window;
        const origCaches = globalThis.caches;
        const origRemoveMatching = bigCache.removeMatching;

        globalThis.caches = {
            delete: async (name) => { deletedCaches.push(name); return true; }
        };
        globalThis.window = { caches: globalThis.caches };
        bigCache.removeMatching = async (predicate) => {
            const sampleKeys = [
                'quran_surah_v1_18',
                'quran_script_v1_tajweed_18',
                'quran_wbw_tr_v1_18',
                'quran_wbw_tr_v2_18',
                'quran_index_v3',
                'quran_meta_pages_v1',
                'quran_surah_audio_meta_v2_7_18'
            ];
            for (const k of sampleKeys) {
                if (predicate(k)) removedKeys.push(k);
            }
        };

        try {
            await clearFullTextOffline();
            expect(deletedCaches).toContain(TAFSIR_CACHE_NAME);
            expect(deletedCaches).toContain(WBW_CACHE_NAME);
            expect(removedKeys).toContain('quran_wbw_tr_v1_18');
            expect(removedKeys).toContain('quran_wbw_tr_v2_18');
            expect(removedKeys).toContain('quran_surah_v1_18');
            expect(removedKeys).toContain('quran_index_v3');
            // Audio metadata belongs to audio tier, not full-text tier
            expect(removedKeys).not.toContain('quran_surah_audio_meta_v2_7_18');
        } finally {
            bigCache.removeMatching = origRemoveMatching;
            globalThis.caches = origCaches;
            globalThis.window = origWindow;
        }
    });

    const withFakeDevice = async ({ cachedUrls, keys }, work) => {
        const origCaches = globalThis.caches;
        const origRemoveMatching = bigCache.removeMatching;
        const origKeysStrict = bigCache.keysStrict;
        const deleted = [];
        globalThis.caches = {
            delete: async (name) => { deleted.push(name); return true; },
            open: async () => ({
                keys: async () => cachedUrls.map(url => ({ url: new URL(url, window.location.href).href })),
                delete: async (req) => { deleted.push(req.url); return true; }
            })
        };
        window.caches = globalThis.caches;
        const removedKeys = [];
        bigCache.removeMatching = async (predicate) => { removedKeys.push(...keys.filter(predicate)); };
        bigCache.keysStrict = async () => keys;
        try {
            await work({ deleted, removedKeys });
        } finally {
            bigCache.removeMatching = origRemoveMatching;
            bigCache.keysStrict = origKeysStrict;
            globalThis.caches = origCaches;
            delete window.caches;
        }
    };

    it('deleting the text package keeps text and tafsir of surahs downloaded one by one', async () => {
        saveOfflineManifest({ 36: { surahNumber: 36, reciterId: 7, audioUrl: 'https://a/36.mp3' } });
        await withFakeDevice({
            cachedUrls: ['./data/tafsir/diyanet/36.json', './data/tafsir/diyanet/2.json'],
            keys: ['quran_surah_v1_36', 'quran_surah_v1_2', 'quran_surah_v1_3', 'quran_index_v3']
        }, async ({ deleted, removedKeys }) => {
            const { keptSurahs } = await clearFullTextOffline();
            expect(keptSurahs).toEqual([36]);
            expect(removedKeys).toEqual(['quran_surah_v1_2', 'quran_surah_v1_3', 'quran_index_v3']);
            expect(deleted.some(d => d.endsWith('/2.json'))).toBe(true);
            expect(deleted.some(d => d.endsWith('/36.json'))).toBe(false);
            expect(deleted).not.toContain(TAFSIR_CACHE_NAME);
        });
    });

    it('drops "hazır" marks for files the browser has deleted', async () => {
        saveOfflineManifest({
            36: { surahNumber: 36, reciterId: 7, audioUrl: 'https://a/36.mp3' },
            112: { surahNumber: 112, reciterId: 7, audioUrl: 'https://a/112.mp3' }
        });
        saveFullTextOfflineMeta({ surahCount: 114, hasTafsir: true });
        await withFakeDevice({ cachedUrls: ['https://a/112.mp3'], keys: ['quran_surah_v1_1'] }, async () => {
            const state = await reconcileOfflineState();
            expect(state.lostSurahs).toEqual([36]);
            expect(state.fullTextLost).toBe(true);
            expect(Object.keys(loadOfflineManifest())).toEqual(['112']);
            expect(loadFullTextOfflineMeta()).toBeNull();
        });
    });

    it('says what is missing instead of "hazır", and knows recordings of another reciter', () => {
        const meta = { surahCount: 114, hasTafsir: false, tafsirCount: 90, requestedExtras: false };
        expect(isFullTextPackageComplete(meta)).toBe(false);
        expect(describeFullTextPackage(meta)).toContain('tefsir 90/114');
        expect(isFullTextPackageComplete({ surahCount: 114, hasTafsir: true })).toBe(true);
        expect(isFullTextPackageComplete({ surahCount: 114 })).toBe(true); // saved by an older version
        const manifest = { 1: { surahNumber: 1, reciterId: 7 }, 2: { surahNumber: 2, reciterId: 6 } };
        expect(listSurahsOfOtherReciters(manifest, 7).map(e => e.surahNumber)).toEqual([2]);
    });
});
