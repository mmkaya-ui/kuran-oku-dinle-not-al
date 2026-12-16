import { describe, it, expect } from 'vitest';
import {
    AYAH_COUNTS,
    SURAH_NAMES_AR,
    SURAH_NAMES_TR,
    extractSurahReferences,
    getGlobalAyahID,
    getSurahNameAR,
    getSurahNameTR
} from '../../src/lib/surahParser.js';

describe('surahParser — metadata & global IDs', () => {
    it('contains all 114 surahs and exact 6236 total ayahs', () => {
        expect(SURAH_NAMES_TR).toHaveLength(114);
        expect(SURAH_NAMES_AR).toHaveLength(114);
        expect(AYAH_COUNTS).toHaveLength(114);
        const total = AYAH_COUNTS.reduce((acc, n) => acc + n, 0);
        expect(total).toBe(6236);
        expect(getGlobalAyahID(1, 1)).toBe(1);
        expect(getGlobalAyahID(2, 1)).toBe(8);
        expect(getGlobalAyahID(114, 6)).toBe(6236);
        expect(getSurahNameTR(96)).toBe('Alak');
        expect(getSurahNameAR(1)).toBe('الفاتحة');
        expect(getSurahNameTR(0)).toBe('');
        expect(getSurahNameTR(115)).toBe('');
    });
});

describe('extractSurahReferences — true positives', () => {
    it('parses Alak vs A’la without prefix collision and extracts ayah ranges', () => {
        expect(extractSurahReferences('Alak Suresi (İlk 5 Ayet)')).toEqual([
            { surahNumber: 96, surahName: 'Alak', ayahNumber: 1, endAyah: 5, label: 'Alak 1-5' }
        ]);
        expect(extractSurahReferences('Alak Suresi (11-15. Ayetler)')).toEqual([
            { surahNumber: 96, surahName: 'Alak', ayahNumber: 11, endAyah: 15, label: 'Alak 11-15' }
        ]);
        expect(extractSurahReferences("A'la Suresi Tefsiri")).toEqual([
            { surahNumber: 87, surahName: "A'lâ", ayahNumber: null, endAyah: null, label: "A'lâ Suresi" }
        ]);
    });

    it('parses Kalem ranges, Tevbe 128-129, and no-suresi ayah syntax', () => {
        expect(extractSurahReferences('Resulullah s.a.v. en çok neyi severdi? Kalem Suresi 38-43. ayetler')).toEqual([
            { surahNumber: 68, surahName: 'Kalem', ayahNumber: 38, endAyah: 43, label: 'Kalem 38-43' }
        ]);
        expect(extractSurahReferences('Tevbe Suresi 128-129. Ayetleri')).toEqual([
            { surahNumber: 9, surahName: 'Tevbe', ayahNumber: 128, endAyah: 129, label: 'Tevbe 128-129' }
        ]);
        expect(extractSurahReferences('Al-i İmran 18. Ayet ve Şehadet')).toEqual([
            { surahNumber: 3, surahName: 'Âl-i İmrân', ayahNumber: 18, endAyah: null, label: 'Âl-i İmrân 18. Ayet' }
        ]);
        expect(extractSurahReferences('Âl-i İmrân 18. Ayet ve 26. Ayet hikmeti')).toEqual([
            { surahNumber: 3, surahName: 'Âl-i İmrân', ayahNumber: 18, endAyah: null, label: 'Âl-i İmrân 18. Ayet' }
        ]);
    });

    it('parses multiple surahs in one lesson title and Turkish typo "süresinde/sürelerinde"', () => {
        expect(extractSurahReferences('Fatiha Suresi & İhlas Suresi').map(r => r.surahNumber)).toEqual([1, 112]);
        expect(extractSurahReferences('Tekvir Suresi & İnfitar Suresi 1-5. Ayetler')).toEqual([
            { surahNumber: 81, surahName: 'Tekvîr', ayahNumber: null, endAyah: null, label: 'Tekvîr Suresi' },
            { surahNumber: 82, surahName: 'İnfitâr', ayahNumber: 1, endAyah: 5, label: 'İnfitâr 1-5' }
        ]);
        expect(extractSurahReferences('Asr ve Nasr sürelerinde kendimizi ve toplumu iyileştirme yolu').map(r => r.surahNumber)).toEqual([103, 110]);
        expect(extractSurahReferences('Bakara ve Âl-i İmran suresinin ışığında').map(r => r.surahNumber)).toEqual([2, 3]);
        expect(extractSurahReferences('Vakıa süresinde zenginliği bulmak').map(r => r.surahNumber)).toEqual([56]);
        expect(extractSurahReferences("Kıyamet Suresi'nin tahlili").map(r => r.surahNumber)).toEqual([75]);
    });

    it('ignores invalid out-of-range ayah numbers safely', () => {
        // Fatiha only has 7 ayahs — 99 should be discarded while still keeping Surah 1
        expect(extractSurahReferences('Fatiha Suresi 99. Ayet')).toEqual([
            { surahNumber: 1, surahName: 'Fâtiha', ayahNumber: null, endAyah: null, label: 'Fâtiha Suresi' }
        ]);
    });
});

describe('extractSurahReferences — zero false positives', () => {
    const nonSurahTopics = [
        'Hz. Yunus (a.s.) Anlatımı',
        'Hz. İbrahim (a.s.) Anlatımı',
        'Nuh aleyhisselam bize ne anlatır?',
        'Hac İbadeti',
        'Kıyamet Alametleri ve Deccal',
        'İhlas ve İhsan Üzerine',
        'Kalbin edebi ve tesbih namazı? Duha namazı',
        'Kuran-ı Kerim Dersi',
        'Bedir Savaşı Anlatımı',
        ''
    ];

    it.each(nonSurahTopics)('returns empty array for "%s"', (subject) => {
        expect(extractSurahReferences(subject)).toEqual([]);
    });
});
