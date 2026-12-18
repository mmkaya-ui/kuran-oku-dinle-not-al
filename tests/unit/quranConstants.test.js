import { describe, it, expect } from 'vitest';
import {
    AYAH_COUNTS,
    JUZ_DATA,
    RECITERS,
    analyzeQuranQuery,
    combineAyahEditions,
    findSurahID,
    formatTime,
    getBoundedMapEntry,
    getGlobalAyahID,
    getReciterById,
    setBoundedMapEntry,
    sortMatches
} from '../../src/quran/constants.js';
import { SURAH_NAMES_TR } from '../../src/lib/surahParser.js';
import { splitVerseIntoWords } from '../../src/quran/tajweedParser.js';
import { computeStreak } from '../../src/quran/readingStats.js';
import { validateBackupPayload } from '../../src/quran/fullBackup.js';
import { shouldReloadOnControllerChange } from '../../src/sw-register.js';

describe('quran/constants — reciters, juz, helpers', () => {
    it('defines 6 valid reciters with HTTPS full-surah and 3-digit padded per-ayah URLs', () => {
        expect(RECITERS).toHaveLength(6);
        for (const r of RECITERS) {
            expect(r.getSurahUrl(96)).toMatch(/^https:\/\/download\.quranicaudio\.com\/.+\/96\.mp3$/);
            expect(r.getAyahUrl(96, 1)).toMatch(/^https:\/\/.+\/096001\.mp3$/);
        }
        expect(getReciterById(6).shortName).toBe('Husari');
        expect(getReciterById(9999).id).toBe(RECITERS[0].id);
    });

    it('contains all 30 Juz in strictly increasing Quran order with valid surah/ayah bounds', () => {
        expect(JUZ_DATA).toHaveLength(30);
        let prevGlobal = 0;
        JUZ_DATA.forEach((j, i) => {
            expect(j.juz).toBe(i + 1);
            expect(j.surah).toBeGreaterThanOrEqual(1);
            expect(j.surah).toBeLessThanOrEqual(114);
            expect(j.ayah).toBeGreaterThanOrEqual(1);
            expect(j.ayah).toBeLessThanOrEqual(AYAH_COUNTS[j.surah - 1]);
            const globalId = getGlobalAyahID(j.surah, j.ayah);
            expect(globalId).toBeGreaterThan(prevGlobal);
            prevGlobal = globalId;
        });
    });

    it('resolves surah IDs by number or Turkish name and sorts matches by Mushaf or Revelation order', () => {
        expect(findSurahID('96')).toBe(96);
        expect(findSurahID('bakara')).toBe(2);
        expect(findSurahID('Yasin')).toBe(36);
        expect(findSurahID('999')).toBeNull();

        const sample = [
            { surah: { number: 1 }, numberInSurah: 1 },  // rev order 5
            { surah: { number: 96 }, numberInSurah: 1 }, // rev order 1
            { surah: { number: 68 }, numberInSurah: 1 }  // rev order 2
        ];
        expect(sortMatches(sample, 'mushaf').map(m => m.surah.number)).toEqual([1, 68, 96]);
        expect(sortMatches(sample, 'revelation').map(m => m.surah.number)).toEqual([96, 68, 1]);
    });

    it('formats seconds cleanly as M:SS', () => {
        expect(formatTime(0)).toBe('0:00');
        expect(formatTime(65)).toBe('1:05');
        expect(formatTime(900)).toBe('15:00');
        expect(formatTime(NaN)).toBe('0:00');
        expect(formatTime(Infinity)).toBe('0:00');
        expect(formatTime(-10)).toBe('0:00');
    });

    it('coerces string inputs in getGlobalAyahID, rejects ayah 0 in analyzeQuranQuery, and preserves wordIndex across waqf marks', () => {
        expect(getGlobalAyahID('2', '5')).toBe(12); // Fatiha 7 + 5
        expect(getGlobalAyahID('0', '1')).toBe(1);  // out-of-range surah falls back safely to 1
        expect(getGlobalAyahID('999', '1')).toBe(1);
        expect(getGlobalAyahID('114', '999')).toBe(6236); // ayah clamped to surah max (6)

        // Ayah 0 must NOT trigger surah_ayah direct navigation
        expect(analyzeQuranQuery('Bakara 0').type).not.toBe('surah_ayah');
        expect(analyzeQuranQuery('2:0').type).not.toBe('surah_ayah');
        expect(analyzeQuranQuery('Bakara 255')).toMatchObject({ type: 'surah_ayah', surahId: 2, ayahNum: 255 });

        // Standalone Arabic pause/waqf mark (ۖ U+06D6) attaches to previous word without shifting subsequent wordIndex!
        const words = splitVerseIntoWords('ذَٰلِكَ ٱلْكِتَٰبُ ۖ لَا رَيْبَ');
        expect(words).toHaveLength(4);
        expect(words[0].wordIndex).toBe(1);
        expect(words[1].wordIndex).toBe(2);
        expect(words[1].tokens.map(t => t.text).join('')).toContain('\u06D6');
        expect(words[2].wordIndex).toBe(3);
        expect(words[3].wordIndex).toBe(4);
    });

    it('evicts least-recently-used entries in bounded Map cache without unbounded growth', () => {
        const cache = new Map();
        setBoundedMapEntry(cache, 'a', 1, 3);
        setBoundedMapEntry(cache, 'b', 2, 3);
        setBoundedMapEntry(cache, 'c', 3, 3);
        // Touch 'a' so 'b' becomes the oldest entry
        expect(getBoundedMapEntry(cache, 'a')).toBe(1);
        setBoundedMapEntry(cache, 'd', 4, 3);
        expect(cache.size).toBe(3);
        expect(cache.has('b')).toBe(false);
        expect([...cache.keys()]).toEqual(['c', 'a', 'd']);
    });

    it('keeps canonical quran-simple text from editionsData[0] in combineAyahEditions', () => {
        const metaAyahs = [{ number: 1, numberInSurah: 1, text: 'UTHMANI_TEXT_WITH_FARSI_YEH' }];
        const editionsData = [
            { ayahs: [{ text: 'SIMPLE_CANONICAL_TEXT' }] },
            { ayahs: [{ text: 'Bismillah' }] },
            { ayahs: [{ text: 'Diyanet' }] },
            { ayahs: [{ text: 'Yazir' }] },
            { ayahs: [{ text: 'Ates' }] },
            { ayahs: [{ text: 'Ozturk' }] },
            { ayahs: [{ text: 'Yildirim' }] },
            { ayahs: [{ text: 'Yuksel' }] },
            { ayahs: [{ audio: 'https://example.com/1.mp3' }] }
        ];
        const combined = combineAyahEditions(metaAyahs, editionsData, 1);
        expect(combined[0].text).toBe('SIMPLE_CANONICAL_TEXT');
        expect(combined[0].diyanet).toBe('Diyanet');
    });

    it('computes reading streaks accurately across DST calendar boundary transitions', () => {
        // March 29/30/31 2026 spans European DST spring-forward (23-hour day on Mar 29)
        const log = {
            '2026-03-28': { ayahs: 10, minutes: 5 },
            '2026-03-29': { ayahs: 15, minutes: 8 },
            '2026-03-30': { ayahs: 20, minutes: 10 }
        };
        const earlyMorningAfterDst = new Date(2026, 2, 30, 0, 15, 0).getTime();
        expect(computeStreak(log, earlyMorningAfterDst)).toBe(3);
    });

    it('strictly validates note key format in full backup payload (current and legacy format)', () => {
        for (const appId of ['kuran-talebesi', 'dersprogramiv2']) {
            const parsed = validateBackupPayload({
                app: appId,
                notes: [
                    { key: 'quran_note_2_255', value: { text: 'Valid' } },
                    { key: 'quran_note_malformed', value: { text: 'Bad' } },
                    { key: 'other_key', value: { text: 'Other' } }
                ],
                playlists: []
            });
            expect(parsed.valid).toBe(true);
            expect(parsed.notes).toHaveLength(1);
            expect(parsed.notes[0].key).toBe('quran_note_2_255');
        }
    });

    it('never triggers auto-reload on first-visit Service Worker activation (clients.claim guard)', () => {
        expect(shouldReloadOnControllerChange(false, false)).toBe(false);
        expect(shouldReloadOnControllerChange(true, false)).toBe(true);
        expect(shouldReloadOnControllerChange(false, true)).toBe(true);
        expect(shouldReloadOnControllerChange(true, true)).toBe(true);
    });
});

describe('surah names the way people type them', () => {
    const goesTo = (query) => {
        const found = analyzeQuranQuery(query);
        return found.type === 'surah_ayah' ? [found.surahId, found.ayahNum] : found.type;
    };

    it('finds Âl-i İmrân by "imran" alone, with or without circumflexes', () => {
        for (const name of ['imran', 'İmran', 'İMRAN', 'imrân', 'al imran', 'ali imran', 'Âl-i İmrân', 'ali umran', 'imran suresi']) {
            expect(goesTo(`${name} 193`), name).toEqual([3, 193]);
        }
    });

    it('knows common spellings and the Arabic article', () => {
        const typed = {
            elham: 1, bakare: 2, 'el bakara': 2, 'el-Bakara': 2, 'en nisa': 4, 'tövbe': 9, 'el kehf': 18, kehif: 18,
            feth: 48, 'er rahman': 55, 'er-Rahmân': 55, 'haşir': 59, 'eş şems': 91, 'ed duha': 93, 'et tin': 95, 'nasır': 110, 'en nas': 114
        };
        for (const [name, surah] of Object.entries(typed)) expect(goesTo(`${name} 3`), name).toEqual([surah, 3]);
    });

    it('still finds every surah by its own name', () => {
        SURAH_NAMES_TR.forEach((name, i) => {
            for (const typed of [name, name.toLocaleLowerCase('tr'), name.toLocaleUpperCase('tr')]) {
                expect(goesTo(`${typed} 1`), typed).toEqual([i + 1, 1]);
            }
        });
    });

    it('leaves ordinary words to the search', () => {
        for (const words of ['sabır', 'imran ailesi', 'tövbe eden', 'elçi', 'namaz 5', 'anne baba', 'adalet', 'ensar 4']) {
            expect(goesTo(words), words).toBe('search');
        }
    });
});
