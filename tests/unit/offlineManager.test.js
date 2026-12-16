import { describe, it, expect, beforeEach } from 'vitest';
import {
    formatBytes,
    loadOfflineManifest,
    saveOfflineManifest,
    getOfflineSummary,
    clearFullTextOffline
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
});
