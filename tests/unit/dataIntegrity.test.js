import { describe, expect, it } from 'vitest';
import {
    AYAH_COUNTS,
    EDITIONS,
    buildAyahFromEditions,
    buildSurahCatalog,
    combineAyahEditions,
    isCacheableSurah,
    isCompleteBulkEdition,
    isCompleteSurah
} from '../../src/quran/constants.js';
import { isUsableTafsir, pickTafsirHtml } from '../../src/quran/tafsirText.js';
import { resolveHifzRange, tidyHifzInput } from '../../src/quran/hifzRange.js';

const IDS = [EDITIONS.arabic, EDITIONS.transliteration, EDITIONS.tr_diyanet, EDITIONS.tr_yazir, EDITIONS.tr_ates,
    EDITIONS.tr_ozturk, EDITIONS.tr_yildirim, EDITIONS.tr_yuksel, EDITIONS.audio];
const edition = (id, count) => ({
    edition: { identifier: id },
    ayahs: Array.from({ length: count }, (_, i) => ({ number: 6231 + i, numberInSurah: i + 1, text: `${id} ${i + 1}`, audio: `${id}.mp3` }))
});

describe('surah data', () => {
    it('built-in surah list has 114 surahs and 6236 verses', () => {
        const catalog = buildSurahCatalog();
        expect(catalog).toHaveLength(114);
        expect(catalog.reduce((sum, s) => sum + s.numberOfAyahs, 0)).toBe(6236);
        expect(catalog[0]).toMatchObject({ number: 1, englishName: 'Fâtiha', revelationType: 'Meccan' });
        expect(catalog[1].revelationType).toBe('Medinan');
        expect(catalog.every(s => s.name && s.englishName)).toBe(true);
    });

    it('never shows one translation under another name, even if the server changes the order or drops one', () => {
        const full = IDS.map(id => edition(id, 6));
        const shuffled = [...full].reverse();
        const ayahs = combineAyahEditions(full[0].ayahs, shuffled, 114);
        expect(ayahs[2].diyanet).toBe(`${EDITIONS.tr_diyanet} 3`);
        expect(ayahs[2].yuksel).toBe(`${EDITIONS.tr_yuksel} 3`);
        expect(isCacheableSurah(ayahs, 114)).toBe(true);

        const withoutYazir = combineAyahEditions(full[0].ayahs, full.filter(e => e.edition.identifier !== EDITIONS.tr_yazir), 114);
        expect(withoutYazir[0].yazir).toBe('');
        expect(withoutYazir[0].ates).toBe(`${EDITIONS.tr_ates} 1`);
        expect(isCompleteSurah(withoutYazir, 114)).toBe(true);   // readable now...
        expect(isCacheableSurah(withoutYazir, 114)).toBe(false); // ...but not kept for good
    });

    it('recognises an incomplete surah and an incomplete bulk download', () => {
        const ayahs = edition(EDITIONS.arabic, 6).ayahs;
        expect(isCompleteSurah(ayahs, 114)).toBe(true);
        expect(isCompleteSurah(ayahs.slice(0, 5), 114)).toBe(false);
        expect(isCompleteSurah(ayahs.map((a, i) => (i === 2 ? { ...a, text: ' ' } : a)), 114)).toBe(false);
        expect(isCompleteSurah(null, 114)).toBe(false);
        const bulk = AYAH_COUNTS.map((n, i) => ({ number: i + 1, ayahs: Array.from({ length: n }, () => ({})) }));
        expect(isCompleteBulkEdition(bulk)).toBe(true);
        bulk[50] = { ...bulk[50], ayahs: bulk[50].ayahs.slice(1) };
        expect(isCompleteBulkEdition(bulk)).toBe(false);
        expect(isCompleteBulkEdition(undefined)).toBe(false);
    });

    it('builds one verse from the single-verse answer, or null when it is unusable', () => {
        const answer = IDS.map(id => ({ edition: { identifier: id }, number: 255, numberInSurah: 3, surah: { number: 2 }, text: id, audio: 'a.mp3' }));
        expect(buildAyahFromEditions(answer)).toMatchObject({ surahNumber: 2, numberInSurah: 3, diyanet: EDITIONS.tr_diyanet, audio: 'a.mp3' });
        expect(buildAyahFromEditions([])).toBeNull();
        expect(buildAyahFromEditions(undefined)).toBeNull();
    });
});

describe('tafsir text', () => {
    it('uses the shared explanation when a verse has only a database leftover (Bakara 123)', () => {
        const file = { 121: '<p>Başka bir açıklama</p>', 122: '<p>Bu iki âyetin açıklaması</p>', 123: '\\N' };
        expect(pickTafsirHtml(file, 123)).toEqual({ html: file[122], fromAyah: 122 });
        expect(pickTafsirHtml(file, 122)).toEqual({ html: file[122], fromAyah: 122 });
        expect(pickTafsirHtml({}, 5)).toBeNull();
        expect(pickTafsirHtml(null, 5)).toBeNull();
    });
    it('knows what is not a text', () => {
        for (const bad of ['', '\\N', '<p>\\N</p>', '<p>&nbsp;</p>', null, undefined]) expect(isUsableTafsir(bad)).toBe(false);
        expect(isUsableTafsir('<p>Açıklama</p>')).toBe(true);
    });
});

describe('memorization range', () => {
    it('always gives a playable range from what was typed', () => {
        expect(resolveHifzRange('1', '25', 286)).toEqual({ start: 1, end: 25 });
        expect(resolveHifzRange('', '', 7)).toEqual({ start: 1, end: 1 });
        expect(resolveHifzRange('3', '', 7)).toEqual({ start: 3, end: 3 });
        expect(resolveHifzRange('10', '5', 286)).toEqual({ start: 5, end: 10 });
        expect(resolveHifzRange('0', '999', 7)).toEqual({ start: 1, end: 7 });
        expect(resolveHifzRange('-3', 'abc', 7)).toEqual({ start: 1, end: 1 });
        expect(resolveHifzRange('2', '3', undefined)).toEqual({ start: 1, end: 1 });
    });
    it('tidies a box only after typing, and lets it stay empty', () => {
        expect(tidyHifzInput('025', 286)).toBe('25');
        expect(tidyHifzInput('999', 286)).toBe('286');
        expect(tidyHifzInput('', 286)).toBe('');
    });
});
