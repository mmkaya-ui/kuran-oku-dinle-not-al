import { describe, it, expect } from 'vitest';
import {
    TAJWEED_RULES,
    TAJWEED_LEGEND,
    stripBismillahPrefix,
    parseTajweedTokens,
    splitVerseIntoWords,
    stripTajweedMarkup,
    findActiveWordIndex,
    toArabicDigits
} from '../../src/quran/tajweedParser.js';

describe('tajweedParser', () => {
    it('covers all 17 AlQuran Cloud tajweed rule codes and exposes legend', () => {
        const expectedCodes = ['a', 'b', 'c', 'd', 'f', 'g', 'h', 'i', 'l', 'm', 'n', 'o', 'p', 'q', 's', 'u', 'w'];
        expectedCodes.forEach(code => {
            expect(TAJWEED_RULES[code]).toBeDefined();
            expect(TAJWEED_RULES[code].label.length).toBeGreaterThan(0);
            expect(TAJWEED_RULES[code].className.length).toBeGreaterThan(0);
        });
        expect(TAJWEED_LEGEND.length).toBeGreaterThanOrEqual(6);
    });

    it('parses real Fatiha & Alak tajweed bracket markup cleanly', () => {
        const fatiha1 = 'بِسْمِ [h:1[ٱ]للَّهِ [h:2[ٱ][l[ل]رَّحْمَ[n[ـٰ]نِ [h:3[ٱ][l[ل]رَّح[p[ِي]مِ';
        const tokens = parseTajweedTokens(fatiha1);
        const reconstructed = tokens.map(t => t.text).join('');
        expect(reconstructed).toBe('بِسْمِ ٱللَّهِ ٱلرَّحْمَـٰنِ ٱلرَّحِيمِ');
        expect(tokens.some(t => t.code === 'h' && t.text === 'ٱ')).toBe(true);
        expect(tokens.some(t => t.code === 'l' && t.text === 'ل')).toBe(true);
        expect(tokens.some(t => t.code === 'n' && t.text === 'ـٰ')).toBe(true);
        expect(tokens.some(t => t.code === 'p' && t.text === 'ِي')).toBe(true);
    });

    it('strips Uthmani Bismillah with Farsi Yeh (U+06CC) and Alif Wasla (U+0671) cleanly on Surah 105 v1', () => {
        const uthmaniFil1 = 'بِسۡمِ ٱللَّهِ ٱلرَّحۡمَـٰنِ ٱلرَّحِیمِ أَلَمۡ تَرَ كَیۡفَ فَعَلَ رَبُّكَ بِأَصۡحَـٰبِ ٱلۡفِیلِ';
        const res = stripBismillahPrefix(uthmaniFil1, 105, 1);
        expect(res.bismillahShown).toBe(true);
        expect(res.text.startsWith('أَلَمۡ')).toBe(true);
        expect(res.text).not.toContain('بِسۡمِ');
    });

    it('strips leading Bismillah for simple/uthmani v1 and preserves tajweed v1 with bismillahShown=true', () => {
        // Fatiha v1 -> keep Bismillah as verse 1
        const f = stripBismillahPrefix('بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ', 1, 1);
        expect(f.bismillahShown).toBe(false);
        expect(f.text).toContain('بِسْمِ');

        // Tawbah v1 -> no Bismillah
        const t = stripBismillahPrefix('بَرَاءَةٌ مِنَ اللَّهِ', 9, 1);
        expect(t.bismillahShown).toBe(false);

        // Alak v1 (simple) -> strips Bismillah, leaves 5 words
        const alakSimple = stripBismillahPrefix(
            'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ اقْرَأْ بِاسْمِ رَبِّكَ الَّذِي خَلَقَ',
            96,
            1
        );
        expect(alakSimple.bismillahShown).toBe(true);
        expect(alakSimple.text).toBe('اقْرَأْ بِاسْمِ رَبِّكَ الَّذِي خَلَقَ');

        // Alak v1 (tajweed omits Bismillah natively) -> still sets bismillahShown=true
        const alakTajweed = stripBismillahPrefix(
            '[h:14394[ٱ][q:14395[قْ]رَأْ بِ[h:14396[ٱ]سْمِ رَبِّكَ [h:14397[ٱ][l[لَّ]ذِى خَلَ[q:14398[ق]َ',
            96,
            1
        );
        expect(alakTajweed.bismillahShown).toBe(true);
        expect(alakTajweed.text).toContain('[q:14395[قْ]');
    });

    it('splits verses into 1-based words aligned with Quran.com segments for both plain and tajweed text', () => {
        const plainWords = splitVerseIntoWords('اقْرَأْ بِاسْمِ رَبِّكَ الَّذِي خَلَقَ', { isTajweed: false });
        expect(plainWords).toHaveLength(5);
        expect(plainWords.map(w => w.wordIndex)).toEqual([1, 2, 3, 4, 5]);

        const tajweedStr = '[h:14394[ٱ][q:14395[قْ]رَأْ بِ[h:14396[ٱ]سْمِ رَبِّكَ [h:14397[ٱ][l[لَّ]ذِى خَلَ[q:14398[ق]َ';
        const tajweedWords = splitVerseIntoWords(tajweedStr, { isTajweed: true });
        expect(tajweedWords).toHaveLength(5);
        expect(tajweedWords[0].wordIndex).toBe(1);
        expect(tajweedWords[0].tokens.some(t => t.code === 'q')).toBe(true);
        expect(tajweedWords[4].wordIndex).toBe(5);

        // Leading Rub el Hizb marker ۞ MUST attach to Word #1 (fixes all 199 Hizb-start ayahs!)
        const hizbWords = splitVerseIntoWords('۞ وَتَرَى الشَّمْسَ إِذَا طَلَعَتْ', { isTajweed: false });
        expect(hizbWords).toHaveLength(4);
        expect(hizbWords[0].tokens.map(t => t.text).join('')).toBe('۞ وَتَرَى');

        // Standalone Imla'i vocative prefixes (يَا / وَيَا / هَا) MUST merge with following word to match Uthmani/Quran.com
        const vocWords = splitVerseIntoWords('يَا أَيُّهَا الَّذِينَ آمَنُوا وَيَا قَوْمِ هَا أَنْتُمْ', { isTajweed: false });
        expect(vocWords).toHaveLength(5);
        expect(vocWords[0].tokens.map(t => t.text).join('')).toBe('يَا أَيُّهَا');
        expect(vocWords[3].tokens.map(t => t.text).join('')).toBe('وَيَا قَوْمِ');
        expect(vocWords[4].tokens.map(t => t.text).join('')).toBe('هَا أَنْتُمْ');
    });

    it('binary-searches active word index accurately with exact [start, end) bounds and micro-gap bridging', () => {
        const segs = [
            [1, 6.025, 7.025],
            [2, 7.025, 7.885],
            [3, 7.915, 8.910], // 30ms micro-gap after word 2 (e.g. Shatri)
            [4, 8.910, 10.500]
        ];
        expect(findActiveWordIndex(segs, 5.0)).toBeNull();
        expect(findActiveWordIndex(segs, 6.010)).toBeNull(); // no premature early jump before word 1 starts!
        expect(findActiveWordIndex(segs, 6.025)).toBe(1);
        expect(findActiveWordIndex(segs, 7.020)).toBe(1); // still word 1 5ms before boundary (no early jump!)
        expect(findActiveWordIndex(segs, 7.025)).toBe(2); // exact transition at 7.025s
        expect(findActiveWordIndex(segs, 7.900)).toBe(2); // smoothly bridges 30ms micro-gap without flicker
        expect(findActiveWordIndex(segs, 7.915)).toBe(3);
        expect(findActiveWordIndex(segs, 10.0)).toBe(4);
        expect(findActiveWordIndex(segs, 12.0)).toBeNull();
        expect(findActiveWordIndex([], 6.5)).toBeNull();
        expect(findActiveWordIndex(null, NaN)).toBeNull();
    });

    it('never shows bracket codes: nested rules are coloured by the innermost rule', () => {
        const nested = 'سَبَق[o[ُوٓ[s[اْ]‌ۚ] إِ[g[نّ]َ';
        const tokens = parseTajweedTokens(nested);
        const text = tokens.map(t => t.text).join('');
        expect(text).not.toMatch(/[[\]a-z]/);
        expect(text).toBe(stripTajweedMarkup(nested));
        expect(tokens.map(t => t.code)).toEqual([null, 'o', 's', 'o', null, 'g', null]);
        expect(parseTajweedTokens('[b[لَّ]هُ')[0]).toMatchObject({ text: 'لَّ', code: 'b', label: 'İdgam' });
    });

    it('falls back to the plain verse when the markup is damaged', () => {
        for (const damaged of ['قُلْ [q[د', 'قُلْ ]د', '[q:12[د قُلْ', '[[قُلْ]']) {
            const text = parseTajweedTokens(damaged).map(t => t.text).join('');
            expect(text).not.toMatch(/[[\]a-z0-9:]/);
            expect(text).toContain('قُلْ');
        }
        expect(parseTajweedTokens('')).toEqual([]);
        expect(parseTajweedTokens(null)).toEqual([]);
    });

    it('counts words like the word meanings do in the verses with a split word', () => {
        const count = (text, verseKey, isTajweed = false) => splitVerseIntoWords(text, { verseKey, isTajweed }).length;
        const taha94 = 'قَالَ يَا ابْنَ أُمَّ لَا تَأْخُذْ بِلِحْيَتِي وَلَا بِرَأْسِي إِنِّي خَشِيتُ أَنْ تَقُولَ فَرَّقْتَ بَيْنَ بَنِي إِسْرَائِيلَ وَلَمْ تَرْقُبْ قَوْلِي';
        expect(count(taha94, '20:94')).toBe(18);
        expect(count(taha94, '20:93')).toBe(19); // no other verse is touched
        expect(count('سَلَامٌ عَلَىٰ إِلْ يَاسِينَ', '37:130')).toBe(3);
        expect(count('وَأَنْ لَوِ اسْتَقَامُوا عَلَى الطَّرِيقَةِ لَأَسْقَيْنَاهُمْ مَاءً غَدَقًا', '72:16')).toBe(7);
        const joined = splitVerseIntoWords('سَلَامٌ عَلَىٰ إِلْ يَاسِينَ', { verseKey: '37:130' });
        expect(joined.map(w => w.wordIndex)).toEqual([1, 2, 3]);
        expect(joined[2].tokens.map(t => t.text).join('')).toBe('إِلْ يَاسِينَ');
    });

    it('converts Western digits to Eastern Arabic-Indic digits', () => {
        expect(toArabicDigits(1)).toBe('١');
        expect(toArabicDigits(19)).toBe('١٩');
        expect(toArabicDigits(286)).toBe('٢٨٦');
        expect(toArabicDigits(0)).toBe('٠');
    });
});
