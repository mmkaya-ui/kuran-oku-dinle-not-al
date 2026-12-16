/**
 * Canonical Sajdah (Tilavet Secdesi) verses & curated Quran Dua / Topic collections.
 */
import { getGlobalAyahID } from '../lib/surahParser.js';

// 14 canonical Diyanet/Hanefi Sajdah ayahs + 22:77 (Shafi'i)
export const SAJDAH_VERSES = Object.freeze({
    '7:206':  'Secde Ayeti',
    '13:15':  'Secde Ayeti',
    '16:50':  'Secde Ayeti',
    '17:109': 'Secde Ayeti',
    '19:58':  'Secde Ayeti',
    '22:18':  'Secde Ayeti',
    '22:77':  'Secde Ayeti (Şafiî)',
    '25:60':  'Secde Ayeti',
    '27:26':  'Secde Ayeti',
    '32:15':  'Secde Ayeti',
    '38:24':  'Secde Ayeti',
    '41:38':  'Secde Ayeti',
    '53:62':  'Secde Ayeti',
    '84:21':  'Secde Ayeti',
    '96:19':  'Secde Ayeti'
});

export function getSajdahLabel(surahNumber, ayahNumber) {
    return SAJDAH_VERSES[`${Number(surahNumber)}:${Number(ayahNumber)}`] || null;
}

const makeRefs = (pairs) => pairs.map(([surahNumber, numberInSurah]) => ({
    number: getGlobalAyahID(surahNumber, numberInSurah),
    surahNumber,
    numberInSurah,
    isPartial: true
}));

export const CURATED_COLLECTIONS = Object.freeze([
    {
        id: 'curated_rabbena',
        name: 'Rabbena Duaları',
        desc: "Kur'an'da 'Rabbimiz' nidasıyla başlayan seçkin dualar",
        icon: 'fa-hands-praying',
        colorClass: 'emerald',
        items: makeRefs([
            [2, 201], [2, 250], [2, 286], [3, 8], [3, 16],
            [3, 193], [3, 194], [7, 23], [14, 40], [14, 41], [25, 74], [59, 10]
        ])
    },
    {
        id: 'curated_prophets',
        name: 'Peygamber Duaları',
        desc: 'Hz. Âdem, Nûh, İbrâhim, Mûsâ, Eyyûb ve Yûnus duaları',
        icon: 'fa-star-and-crescent',
        colorClass: 'amber',
        items: makeRefs([
            [7, 23], [11, 47], [14, 40], [20, 25], [20, 26],
            [21, 83], [21, 87], [21, 89], [26, 83], [28, 24]
        ])
    },
    {
        id: 'curated_patience',
        name: 'Sabır, Huzur & Tevekkül',
        desc: 'Gönül ferahlığı, zorlukta sabır ve Allah’a güven ayetleri',
        icon: 'fa-heart',
        colorClass: 'teal',
        items: makeRefs([
            [2, 153], [2, 286], [3, 173], [9, 51], [13, 28],
            [39, 53], [65, 3], [94, 5], [94, 6]
        ])
    },
    {
        id: 'curated_shifa',
        name: 'Şifa & Korunma Ayetleri',
        desc: 'Âyetü’l-Kürsî, şifa ayetleri ve Muavvizeteyn',
        icon: 'fa-shield-heart',
        colorClass: 'sky',
        items: makeRefs([
            [2, 255], [10, 57], [17, 82], [26, 80], [41, 44],
            [112, 1], [113, 1], [114, 1]
        ])
    },
    {
        id: 'curated_knowledge',
        name: 'İlim & Hikmet Ayetleri',
        desc: 'Okuma, tefekkür, ilim ve hikmet üzerine ayetler',
        icon: 'fa-graduation-cap',
        colorClass: 'indigo',
        items: makeRefs([
            [2, 269], [20, 114], [39, 9], [58, 11], [96, 1], [96, 4], [96, 5]
        ])
    },
    {
        id: 'curated_salah',
        name: 'Namaz & Zikir',
        desc: 'Namazın önemi ve kalpleri dirilten zikir ayetleri',
        icon: 'fa-mosque',
        colorClass: 'purple',
        items: makeRefs([
            [2, 45], [2, 152], [13, 28], [20, 14], [29, 45], [33, 41]
        ])
    }
]);
