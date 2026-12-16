import { describe, it, expect } from 'vitest';
import { SAJDAH_VERSES, CURATED_COLLECTIONS, getSajdahLabel } from '../../src/quran/sajdahAndCollections.js';
import {
    createDefaultStats,
    recordActivity,
    computeStreak,
    computeHatimPlan,
    getTodayDateKey
} from '../../src/quran/readingStats.js';
import { buildFullBackupPayload, validateBackupPayload } from '../../src/quran/fullBackup.js';
import {
    parseWbwVersesResponse,
    buildWbwFromLocalTr,
    fetchSurahWordByWord,
    clearWbwMemoryCache
} from '../../src/quran/wordByWord.js';
import {
    computeSurahResumeSec,
    isPrematureSurahEnded,
    isUnexpectedResetToStart,
    parseSurahAudioSegments,
    sanitizeWordSegments,
    sanitizeSurahSegments
} from '../../src/quran/audioRecoveryUtils.js';
import { analyzeQuranQuery } from '../../src/quran/constants.js';

describe('v3 — sajdahAndCollections', () => {
    it('identifies all canonical Sajdah ayahs accurately', () => {
        expect(Object.keys(SAJDAH_VERSES).length).toBe(15);
        expect(getSajdahLabel(96, 19)).toBe('Secde Ayeti');
        expect(getSajdahLabel(32, 15)).toBe('Secde Ayeti');
        expect(getSajdahLabel(22, 77)).toContain('Secde Ayeti');
        expect(getSajdahLabel(1, 1)).toBeNull();
    });

    it('exposes curated Dua & Topic collections with valid global ayah numbers', () => {
        expect(CURATED_COLLECTIONS.length).toBeGreaterThanOrEqual(6);
        CURATED_COLLECTIONS.forEach(col => {
            expect(col.name.length).toBeGreaterThan(2);
            expect(col.items.length).toBeGreaterThan(0);
            col.items.forEach(it => {
                expect(it.number).toBeGreaterThanOrEqual(1);
                expect(it.number).toBeLessThanOrEqual(6236);
            });
        });
    });
});

describe('v3 — readingStats & 30-day Hatim plan', () => {
    it('records daily activity and computes consecutive multi-day streak', () => {
        const dayMs = 24 * 60 * 60 * 1000;
        const now = Date.UTC(2026, 4, 15, 12, 0, 0);
        let stats = createDefaultStats();
        stats = recordActivity(stats, { ayahsDelta: 10 }, now - 2 * dayMs);
        stats = recordActivity(stats, { ayahsDelta: 15 }, now - dayMs);
        stats = recordActivity(stats, { ayahsDelta: 20 }, now);

        expect(stats.dailyLog[getTodayDateKey(now)].ayahs).toBe(20);
        expect(computeStreak(stats.dailyLog, now)).toBe(3);
    });

    it('computes remaining pages and 30-day Hatim pace accurately', () => {
        const fresh = computeHatimPlan(0, 20);
        expect(fresh.remainingAyahs).toBe(6236);
        expect(fresh.remainingPages).toBe(604);
        expect(fresh.pagesPerDayFor30Days).toBe(21);

        const done = computeHatimPlan(6236, 20);
        expect(done.estimatedDays).toBe(0);
        expect(done.remainingPages).toBe(0);
        expect(done.pagesPerDayFor30Days).toBe(0);
    });

    it('retains up to 366 days of reading activity and ignores invalid/non-finite deltas', () => {
        const dayMs = 24 * 60 * 60 * 1000;
        const now = Date.UTC(2026, 4, 15, 12, 0, 0);
        let stats = createDefaultStats();
        // Seed 380 days of logs
        for (let i = 0; i < 380; i++) {
            stats = recordActivity(stats, { ayahsDelta: 1 }, now - (379 - i) * dayMs);
        }
        expect(Object.keys(stats.dailyLog).length).toBe(366);
        stats = recordActivity(stats, { ayahsDelta: NaN, minutesDelta: -5 }, now);
        expect(stats.dailyLog[getTodayDateKey(now)].ayahs).toBe(1);
    });
});

describe('v3 — fullBackup validation', () => {
    it('builds and validates full backup payload cleanly', () => {
        const payload = buildFullBackupPayload({
            prefs: { theme: 'sepia' },
            notesEntries: [{ key: 'quran_note_1_1', value: { text: '#ders güzel' } }],
            playlistItems: [{ id: '1', name: 'Test', items: [] }]
        });
        const validated = validateBackupPayload(payload);
        expect(validated.valid).toBe(true);
        expect(validated.prefs.theme).toBe('sepia');
        expect(validated.notes).toHaveLength(1);
        expect(validated.playlists).toHaveLength(1);

        expect(validateBackupPayload(null).valid).toBe(false);
        expect(validateBackupPayload({ random: 123 }).valid).toBe(false);
    });

    it('merges same-ID playlists without duplicates (Option A) and rejects non-array playlist items', async () => {
        const bad = validateBackupPayload({
            app: 'kuran-talebesi',
            notes: [],
            playlists: [
                { id: 'bad1', name: 'Corrupt', items: 'not-an-array' },
                { id: 'ok1', name: 'Valid', items: [{ number: 1, surahNum: 1, numberInSurah: 1 }, { number: 99999 }] }
            ]
        });
        expect(bad.valid).toBe(true);
        expect(bad.playlists).toHaveLength(1);
        expect(bad.playlists[0].items).toHaveLength(1);

        // Same-ID playlist conflict merge (keeps existing items + appends non-duplicate backup items)
        const { playlists: dbPlaylists } = await import('../../src/lib/storage.js');
        const { importFullBackup } = await import('../../src/quran/fullBackup.js');
        const memPlaylists = new Map([
            ['pl-shared', {
                id: 'pl-shared',
                name: 'Dualarım',
                items: [
                    { number: 1, surahNum: 1, numberInSurah: 1 },
                    { number: 2, surahNum: 1, numberInSurah: 2 }
                ]
            }]
        ]);
        const origGetAll = dbPlaylists.getAll;
        const origSetAll = dbPlaylists.setAll;
        dbPlaylists.getAll = async () => [...memPlaylists.values()];
        dbPlaylists.setAll = async (list) => {
            memPlaylists.clear();
            for (const pl of list) memPlaylists.set(pl.id, pl);
        };
        try {
            await importFullBackup({
                app: 'dersprogramiv2',
                version: 3,
                prefs: {},
                notes: [],
                playlists: [
                    {
                        id: 'pl-shared',
                        name: 'Dualarım (Yedek)',
                        items: [
                            { number: 2, surahNum: 1, numberInSurah: 2 }, // duplicate
                            { number: 255, surahNum: 2, numberInSurah: 255 } // new
                        ]
                    }
                ]
            });
            const merged = memPlaylists.get('pl-shared');
            expect(merged.items.map(i => i.number)).toEqual([1, 2, 255]);
        } finally {
            dbPlaylists.getAll = origGetAll;
            dbPlaylists.setAll = origSetAll;
        }
    });
});

describe('v3 — wordByWord parser', () => {
    it('maps Quran.com v4 words while skipping end-of-ayah markers', () => {
        const map = parseWbwVersesResponse([
            {
                verse_number: 1,
                words: [
                    { char_type_name: 'word', text_uthmani: 'بِسْمِ', translation: { text: 'adıyla', language_name: 'turkish' }, transliteration: { text: "bis'mi" } },
                    { char_type_name: 'word', text_uthmani: 'ٱللَّهِ', translation: { text: "Allah'ın", language_name: 'turkish' }, transliteration: { text: 'l-lahi' } },
                    { char_type_name: 'end', text_uthmani: '١', translation: { text: '(1)' }, transliteration: null }
                ]
            }
        ]);
        expect(Object.keys(map[1])).toEqual(['1', '2']);
        expect(map[1][1]).toEqual({ ar: 'بِسْمِ', tr: 'adıyla', translit: "bis'mi" });
        expect(map[1][2].tr).toBe("Allah'ın");
    });

    it('replaces Quran.com English fallbacks with verified local Turkish WBW meanings and never leaks English', () => {
        const mapWithLocal = parseWbwVersesResponse(
            [
                {
                    verse_number: 1,
                    words: [
                        { char_type_name: 'word', text_uthmani: 'عَبْدِهِ', translation: { text: 'His slave', language_name: 'english' }, transliteration: { text: 'abdihi' } },
                        { char_type_name: 'word', text_uthmani: 'يَلِدْ', translation: { text: 'He begets', language_name: 'english' }, transliteration: { text: 'yalid' } }
                    ]
                }
            ],
            { 1: ['kulu(na)', 'doğur(ma)mıştır'] }
        );
        expect(mapWithLocal[1][1]).toEqual({ ar: 'عَبْدِهِ', tr: 'kulu(na)', translit: 'abdihi' });
        expect(mapWithLocal[1][2]).toEqual({ ar: 'يَلِدْ', tr: 'doğur(ma)mıştır', translit: 'yalid' });

        // Even without local fallback, non-Turkish API strings must never leak as Turkish meaning
        const mapWithoutLocal = parseWbwVersesResponse([
            {
                verse_number: 1,
                words: [
                    { char_type_name: 'word', text_uthmani: 'عَبْدِهِ', translation: { text: 'His slave', language_name: 'english' }, transliteration: { text: 'abdihi' } }
                ]
            }
        ]);
        expect(mapWithoutLocal[1][1].tr).toBe('');

        const localOnly = buildWbwFromLocalTr({ 3: ['doğur(ma)mıştır'] });
        expect(localOnly[3][1].tr).toBe('doğur(ma)mıştır');
    });

    it('does not pin degraded empty-Turkish WBW response into memoryCache when local JSON transiently fails', async () => {
        clearWbwMemoryCache();
        const { bigCache } = await import('../../src/lib/storage.js');
        const origGet = bigCache.get;
        const origSet = bigCache.set;
        const origRemove = bigCache.remove;
        const origFetch = globalThis.fetch;

        let localFail = true;
        bigCache.get = async () => null;
        bigCache.set = async () => {};
        bigCache.remove = async () => {};
        globalThis.fetch = async (url) => {
            if (String(url).includes('/data/wbw/tr/112.json')) {
                if (localFail) return { ok: false, status: 503 };
                return { ok: true, json: async () => ({ 1: ['De ki', 'O', 'Allah', 'tektir'] }) };
            }
            return {
                ok: true,
                json: async () => ({
                    verses: [{
                        verse_number: 1,
                        words: [
                            { char_type_name: 'word', text_uthmani: 'قُلْ', translation: { text: 'Say', language_name: 'english' }, transliteration: { text: 'qul' } }
                        ]
                    }],
                    pagination: { next_page: null }
                })
            };
        };

        try {
            const first = await fetchSurahWordByWord(112);
            expect(first[1][1].tr).toBe(''); // English stripped, not pinned in memoryCache

            // Once local JSON recovers, retry MUST fetch and merge 100% Turkish!
            localFail = false;
            const second = await fetchSurahWordByWord(112);
            expect(second[1][1].tr).toBe('De ki');
        } finally {
            clearWbwMemoryCache();
            bigCache.get = origGet;
            bigCache.set = origSet;
            bigCache.remove = origRemove;
            globalThis.fetch = origFetch;
        }
    });
});

describe('v3 — background / lockscreen audio recovery guards', () => {
    // Simulated 110-ayah Surah Kehf (~1870s total)
    const kehfSegments = Array.from({ length: 110 }, (_, i) => ({
        ayahNum: i + 1,
        from: i * 17,
        to: (i + 1) * 17
    }));

    it('detects premature stream-drop `ended` at Kehf 2 & Kehf 35 while allowing genuine end at Kehf 110', () => {
        expect(isPrematureSurahEnded({
            currentTime: 1.4,
            lastKnownTime: 1.4,
            currentAyahNum: 2,
            segments: kehfSegments,
            audioDuration: 1870
        })).toBe(true);

        expect(isPrematureSurahEnded({
            currentTime: 590,
            lastKnownTime: 590,
            currentAyahNum: 35,
            segments: kehfSegments,
            audioDuration: 1870
        })).toBe(true);

        expect(isPrematureSurahEnded({
            currentTime: 1869,
            lastKnownTime: 1869,
            currentAyahNum: 110,
            segments: kehfSegments,
            audioDuration: 1870
        })).toBe(false);
    });

    it('detects silent OS reset back to 0s mid-surah while honoring intentional seeks', () => {
        const now = 100000;
        expect(isUnexpectedResetToStart({
            currentTime: 0.2,
            lastKnownTime: 590,
            currentAyahNum: 35,
            segments: kehfSegments,
            audioDuration: 1870,
            intentionalSeekUntil: 0,
            now
        })).toBe(true);

        // Intentional scrub / Hıfz loop / repeat-all must NOT be blocked
        expect(isUnexpectedResetToStart({
            currentTime: 0.1,
            lastKnownTime: 590,
            currentAyahNum: 35,
            segments: kehfSegments,
            audioDuration: 1870,
            intentionalSeekUntil: now + 1500,
            now
        })).toBe(false);

        // Legitimate wrap at very end of surah must NOT be blocked
        expect(isUnexpectedResetToStart({
            currentTime: 0.1,
            lastKnownTime: 1865,
            currentAyahNum: 110,
            segments: kehfSegments,
            audioDuration: 1870,
            intentionalSeekUntil: 0,
            now
        })).toBe(false);

        expect(computeSurahResumeSec({
            lastKnownTime: 590.5,
            currentAyahNum: 35,
            segments: kehfSegments
        })).toBe(590);
    });

    it('filters malformed Quran.com word tuples and aligns Afasi early-word ayah boundaries', () => {
        const parsed = parseSurahAudioSegments([
            {
                verse_key: '18:1',
                timestamp_from: 0,
                timestamp_to: 11180,
                segments: [[1, 0, 5000], [2, 5000, 10600], [99]] // malformed 1-element tuple
            },
            {
                verse_key: '18:2',
                timestamp_from: 11180, // 475ms AFTER word #1 actually starts!
                timestamp_to: 25000,
                segments: [[1, 10705, 13000], [2, 13000, 24800], [14, 1215283]] // malformed 2-element tuple
            }
        ]);
        expect(parsed).toHaveLength(2);
        expect(parsed[0].words).toEqual([[1, 0, 5], [2, 5, 10.6]]);
        expect(parsed[1].words).toEqual([[1, 10.705, 13], [2, 13, 24.8]]);
        // Ayah 2 start & Ayah 1 end snapped cleanly to 10.705s (eliminating 475ms Afasi lag!)
        expect(parsed[0].to).toBe(10.705);
        expect(parsed[1].from).toBe(10.705);
    });

    it('parses natural Turkish search commands accurately without hijacking text queries', () => {
        expect(analyzeQuranQuery('kehf 35')).toEqual({ type: 'surah_ayah', surahId: 18, ayahNum: 35 });
        expect(analyzeQuranQuery('bakara 182')).toEqual({ type: 'surah_ayah', surahId: 2, ayahNum: 182 });
        expect(analyzeQuranQuery('kehf suresi 35')).toEqual({ type: 'surah_ayah', surahId: 18, ayahNum: 35 });
        expect(analyzeQuranQuery('bakara 182. ayet')).toEqual({ type: 'surah_ayah', surahId: 2, ayahNum: 182 });
        expect(analyzeQuranQuery('bakara suresi 182. ayet')).toEqual({ type: 'surah_ayah', surahId: 2, ayahNum: 182 });
        expect(analyzeQuranQuery('18. sure 35. ayet')).toEqual({ type: 'surah_ayah', surahId: 18, ayahNum: 35 });
        expect(analyzeQuranQuery('2:255')).toEqual({ type: 'surah_ayah', surahId: 2, ayahNum: 255 });
        expect(analyzeQuranQuery('amme 1')).toEqual({ type: 'surah_ayah', surahId: 78, ayahNum: 1 });
        expect(analyzeQuranQuery('tebareke 1')).toEqual({ type: 'surah_ayah', surahId: 67, ayahNum: 1 });
        expect(analyzeQuranQuery('cüz 30')).toEqual({ type: 'juz', juz: 30 });
        expect(analyzeQuranQuery('30. cüz')).toEqual({ type: 'juz', juz: 30 });
        expect(analyzeQuranQuery('sayfa 250')).toEqual({ type: 'page', page: 250 });
        expect(analyzeQuranQuery('250. sayfa')).toEqual({ type: 'page', page: 250 });
        expect(analyzeQuranQuery('bakara: sabır')).toMatchObject({ type: 'search', scopedSurahId: 2, terms: ['sabir'] });
        expect(analyzeQuranQuery('namaz 3').type).toBe('search');
        expect(analyzeQuranQuery('fatiha 0').type).toBe('search');
    });

    it('repairs single-word and double-word Quran.com glitches while preserving breath-pause repeats', () => {
        // Real Bakara 282 (Afasi/Satri: 34 -> 118 -> 36), Nisa 102 (7 -> 58 -> 9), Nur 35 (27 -> 8 -> 29)
        const bakara282Input = [
            [34, 7002.365, 7003.555],
            [118, 7003.585, 7004.785],
            [36, 7004.785, 7005.245]
        ];
        const bakara282Repaired = sanitizeWordSegments(bakara282Input);
        expect(bakara282Repaired).toEqual([
            [34, 7002.365, 7003.555],
            [35, 7003.585, 7004.785],
            [36, 7004.785, 7005.245]
        ]);
        // Non-mutating check
        expect(bakara282Input[1][0]).toBe(118);

        expect(sanitizeWordSegments([[7, 10, 11], [58, 11, 12], [9, 12, 13]]).map(w => w[0])).toEqual([7, 8, 9]);
        expect(sanitizeWordSegments([[27, 20, 21], [8, 21, 22], [29, 22, 23]]).map(w => w[0])).toEqual([27, 28, 29]);

        // Double-word spikes: Bakara 213 (45 -> 22 -> 23 -> 48), Satri Nisa 102 (12 -> 52 -> 53 -> 13)
        expect(sanitizeWordSegments([
            [45, 1, 2], [22, 2, 3], [23, 3, 4], [48, 4, 5]
        ]).map(w => w[0])).toEqual([45, 46, 47, 48]);
        expect(sanitizeWordSegments([
            [12, 1, 2], [52, 2, 3], [53, 3, 4], [13, 4, 5]
        ]).map(w => w[0])).toEqual([12, 12, 13, 13]);

        // Genuine breath-pause repeat (Sudeys Bakara 282: 47 -> 48 -> 43..49) must stay untouched
        const breathRepeat = [47, 48, 43, 44, 45, 46, 47, 48, 49].map((idx, i) => [idx, i, i + 1]);
        expect(sanitizeWordSegments(breathRepeat).map(w => w[0])).toEqual([47, 48, 43, 44, 45, 46, 47, 48, 49]);

        // parseSurahAudioSegments & sanitizeSurahSegments both normalize Bakara 282 automatically
        const parsed = parseSurahAudioSegments([{
            verse_key: '2:282',
            timestamp_from: 7000000,
            timestamp_to: 7006000,
            segments: [[34, 7002365, 7003555], [118, 7003585, 7004785], [36, 7004785, 7005245]]
        }]);
        expect(parsed[0].words.map(w => w[0])).toEqual([34, 35, 36]);

        const sanitizedCached = sanitizeSurahSegments([{ ayahNum: 282, from: 7000, to: 7006, words: bakara282Input }]);
        expect(sanitizedCached[0].words.map(w => w[0])).toEqual([34, 35, 36]);
    });
});
