import { describe, it, expect } from 'vitest';
import {
    RIBBON_SLOTS,
    analyzeQuranQuery,
    findSurahID,
    matchesSearchTerms,
    normalizeText,
    parseSearchQuery,
    parseSurahAyahCoord,
    stripArabicDiacritics
} from '../../src/quran/constants.js';
import { BACKUP_PREF_KEYS } from '../../src/quran/fullBackup.js';
import { computeHighlightRanges } from '../../src/quran/components/HighlightText.jsx';

describe('Quran Search Engine — non-hijacking, multi-term, quoted phrases & Arabic normalization', () => {
    it('resolves exact surah names and classical Turkish aliases without substring hijacking', () => {
        expect(findSurahID('bakara')).toBe(2);
        expect(findSurahID('Âl-i İmrân')).toBe(3);
        expect(findSurahID('aliimran')).toBe(3);
        expect(findSurahID('amme')).toBe(78);
        expect(findSurahID('mesed')).toBe(111);
        expect(findSurahID('tebbet')).toBe(111);
        expect(findSurahID('şerh')).toBe(94);
        expect(findSurahID('zelzele')).toBe(99);
        expect(findSurahID('tebareke')).toBe(67);
        expect(findSurahID('dehr')).toBe(76);

        // Real Turkish words must NEVER be hijacked via substring/prefix without opt-in
        expect(findSurahID('hak')).toBeNull();
        expect(findSurahID('mer')).toBeNull();
        expect(findSurahID('bak')).toBeNull();
        expect(findSurahID('kar')).toBeNull();
        expect(findSurahID('ara')).toBeNull();
        expect(findSurahID('dir')).toBeNull();
        expect(findSurahID('man')).toBeNull();

        // Opt-in prefix matching works for explicit coordinates ("bak 183") but NEVER arbitrary `.includes()`
        expect(findSurahID('bak', { allowPrefix: true })).toBe(2);
        expect(findSurahID('sin', { allowPrefix: true })).toBeNull();
        expect(findSurahID('dir', { allowPrefix: true })).toBeNull();
    });

    it('strips Arabic harakat and normalizes Alif/Ta-Marbuta for harakat-free Arabic search', () => {
        const arabic = 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ';
        const stripped = stripArabicDiacritics(arabic);
        expect(stripped).toBe('بسم الله الرحمن الرحيم');

        const hay = normalizeText(`${arabic} Rahmân ve Rahîm olan Allah'ın adıyla`);
        expect(matchesSearchTerms(hay, parseSearchQuery('الله الرحمن'))).toBe(true);
        expect(matchesSearchTerms(hay, parseSearchQuery('allah rahim'))).toBe(true);
    });

    it('supports multi-word AND matching and quoted exact phrases', () => {
        const verse = normalizeText('Sabır ve namaz ile Allah’tan yardım isteyin.');
        expect(matchesSearchTerms(verse, parseSearchQuery('namaz sabır'))).toBe(true);
        expect(matchesSearchTerms(verse, parseSearchQuery('sabir yardim namaz'))).toBe(true);
        expect(matchesSearchTerms(verse, parseSearchQuery('"sabır ve namaz" yardım'))).toBe(true);
        expect(matchesSearchTerms(verse, parseSearchQuery('"namaz ve sabır"'))).toBe(false);
    });

    it('classifies navigation commands vs non-hijacking word searches & scope offers accurately', () => {
        expect(analyzeQuranQuery('cüz 30')).toEqual({ type: 'juz', juz: 30 });
        expect(analyzeQuranQuery('sayfa 250')).toEqual({ type: 'page', page: 250 });
        expect(analyzeQuranQuery('s250')).toEqual({ type: 'page', page: 250 });

        expect(analyzeQuranQuery('Bakara 183')).toEqual({ type: 'surah_ayah', surahId: 2, ayahNum: 183 });
        expect(analyzeQuranQuery('2:255')).toEqual({ type: 'surah_ayah', surahId: 2, ayahNum: 255 });
        expect(analyzeQuranQuery('Amme 1')).toEqual({ type: 'surah_ayah', surahId: 78, ayahNum: 1 });
        expect(analyzeQuranQuery('bak 183')).toEqual({ type: 'surah_ayah', surahId: 2, ayahNum: 183 });

        expect(analyzeQuranQuery('Bakara suresi')).toEqual({ type: 'surah_direct', surahId: 2 });
        expect(analyzeQuranQuery('İnsan suresi')).toEqual({ type: 'surah_direct', surahId: 76 });

        // Pure number: never jumps mid-typing (debounce), jumps only on Enter submit
        const typingNum = analyzeQuranQuery('36', { isSubmit: false });
        expect(typingNum.type).toBe('search');
        expect(typingNum.suggestedSurahId).toBe(36);
        expect(analyzeQuranQuery('36', { isSubmit: true })).toEqual({ type: 'surah_direct', surahId: 36 });

        // Bare surah-homonym words show word search + quick-jump suggestion (even on submit!)
        const insan = analyzeQuranQuery('insan', { isSubmit: true });
        expect(insan.type).toBe('search');
        expect(insan.suggestedSurahId).toBe(76);
        expect(insan.scopedSurahId).toBeNull();

        const hak = analyzeQuranQuery('hak', { isSubmit: true });
        expect(hak.type).toBe('search');
        expect(hak.suggestedSurahId).toBeNull();

        // Explicit surah-scoped syntax with ":" or "/"
        const explicitScope = analyzeQuranQuery('bakara: namaz sabır');
        expect(explicitScope.type).toBe('search');
        expect(explicitScope.scopedSurahId).toBe(2);
        expect(explicitScope.terms).toEqual(['namaz', 'sabir']);

        // Space-separated phrases starting with a surah name search full Quran AND offer surah scope
        const bakaraNamaz = analyzeQuranQuery('bakara namaz');
        expect(bakaraNamaz.type).toBe('search');
        expect(bakaraNamaz.scopedSurahId).toBeNull();
        expect(bakaraNamaz.suggestedScope).toEqual({
            surahId: 2,
            remainder: 'namaz',
            terms: ['namaz']
        });

        const aliImran = analyzeQuranQuery('ali imran sabır');
        expect(aliImran.type).toBe('search');
        expect(aliImran.suggestedScope).toEqual({
            surahId: 3,
            remainder: 'sabır',
            terms: ['sabir']
        });
    });

    it('computes accurate highlight ranges across Turkish diacritics and Arabic harakat', () => {
        const tr = 'Sabır ve şükür ile namaz kılın.';
        const ranges = computeHighlightRanges(tr, ['sabir', 'sukur']);
        expect(ranges.map(([s, e]) => tr.slice(s, e))).toEqual(['Sabır', 'şükür']);

        const ar = 'بِسْمِ اللَّهِ الرَّحْمَٰنِ';
        const arRanges = computeHighlightRanges(ar, ['الله']);
        expect(arRanges).toHaveLength(1);
        expect(stripArabicDiacritics(ar.slice(arRanges[0][0], arRanges[0][1]))).toBe('الله');
    });

    it('exposes 3 ribbon bookmark slots (hatim, ezber, ders) and includes all user prefs in full backup keys', () => {
        expect(RIBBON_SLOTS.map(s => s.id)).toEqual(['hatim', 'ezber', 'ders']);
        expect(BACKUP_PREF_KEYS).toContain('quran_ribbons_v1');
        expect(BACKUP_PREF_KEYS).toContain('ui_scale');
        expect(BACKUP_PREF_KEYS).toContain('quran_autoscroll');
        expect(BACKUP_PREF_KEYS).toContain('quran_repeatMode');
    });

    it('parses Turkish uppercase İ/û coordinates, commas, trailing dots, and "<Surah> suresi: term" scoping cleanly', () => {
        expect(parseSurahAyahCoord('KEHF SURESİ 35')).toEqual({ surahId: 18, ayahNum: 35 });
        expect(parseSurahAyahCoord('BAKARA SÛRESİ 182. AYETİ')).toEqual({ surahId: 2, ayahNum: 182 });
        expect(parseSurahAyahCoord('kehf, 35')).toEqual({ surahId: 18, ayahNum: 35 });
        expect(parseSurahAyahCoord('kehf 35.')).toEqual({ surahId: 18, ayahNum: 35 });
        expect(parseSurahAyahCoord('2. sure 183. ayet')).toEqual({ surahId: 2, ayahNum: 183 });
        expect(parseSurahAyahCoord('Âl-i İmrân 18')).toEqual({ surahId: 3, ayahNum: 18 });

        // Non-coordinates must return null
        expect(parseSurahAyahCoord('35. ayet')).toBeNull();
        expect(parseSurahAyahCoord('namaz 2')).toBeNull();
        expect(parseSurahAyahCoord('bakara 183x')).toBeNull();

        expect(analyzeQuranQuery('KEHF SURESİ 35')).toEqual({ type: 'surah_ayah', surahId: 18, ayahNum: 35 });
        expect(analyzeQuranQuery('BAKARA SÛRESİ 182. AYETİ')).toEqual({ type: 'surah_ayah', surahId: 2, ayahNum: 182 });

        const scopedWithSuresi = analyzeQuranQuery('bakara suresi: namaz');
        expect(scopedWithSuresi.type).toBe('search');
        expect(scopedWithSuresi.scopedSurahId).toBe(2);
        expect(scopedWithSuresi.terms).toEqual(['namaz']);

        const scopedUpper = analyzeQuranQuery('Âl-i İmrân Sûresi: sabır');
        expect(scopedUpper.type).toBe('search');
        expect(scopedUpper.scopedSurahId).toBe(3);
        expect(scopedUpper.terms).toEqual(['sabir']);
    });

    it('ignores transliteration dotted Latin chars, backticks, combining accents, and punctuation in both search & highlighting', () => {
        const translit = "yâ eyyühe-llezîne âmenû lâ tüḥillû şe`âira-llâhi vele-şşehra-lḥarâme veḳur'ânim faṣṭâdû";
        const hay = normalizeText(translit);
        expect(matchesSearchTerms(hay, parseSearchQuery('seaira'))).toBe(true);
        expect(matchesSearchTerms(hay, parseSearchQuery('haram'))).toBe(true);
        expect(matchesSearchTerms(hay, parseSearchQuery('kuran'))).toBe(true);
        expect(matchesSearchTerms(hay, parseSearchQuery('fastadu'))).toBe(true);
        expect(matchesSearchTerms(hay, parseSearchQuery('tuhillu'))).toBe(true);

        // HighlightText maps normalized queries back to exact accented/punctuated spans
        const hlSpans = computeHighlightRanges(translit, ['seaira', 'kuran', 'fastadu']).map(([s, e]) => translit.slice(s, e));
        expect(hlSpans).toEqual(['şe`âira', "ḳur'ân", 'faṣṭâdû']);

        // Quoted exact phrase ignores intervening commas/semicolons/quotes in meals
        const meal = '“Namaz kılın, zekât verin; rükû edenlerle birlikte rükû edin.”';
        expect(matchesSearchTerms(normalizeText(meal), parseSearchQuery('"namaz kılın zekat"'))).toBe(true);
        const phraseSpans = computeHighlightRanges(meal, ['namaz kilin zekat']).map(([s, e]) => meal.slice(s, e));
        expect(phraseSpans).toEqual(['Namaz kılın, zekât']);
    });
});
