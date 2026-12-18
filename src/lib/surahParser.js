/**
 * Shared Surah metadata & Turkish lesson-title <-> Quran reference parser.
 * Zero React dependencies so the vanilla schedule bundle stays tiny.
 */

export const SURAH_NAMES_AR = [
    "الفاتحة","البقرة","آل عمران","النساء","المائدة","الأنعام","الأعراف","الأنفال","التوبة","يونس",
    "هود","يوسف","الرعد","إبراهيم","الحجر","النحل","الإسراء","الكهف","مريم","طه",
    "الأنبياء","الحج","المؤمنون","النور","الفرقان","الشعراء","النمل","القصص","العنكبوت","الروم",
    "لقمان","السجدة","الأحزاب","سبأ","فاطر","يس","الصافات","ص","الزمر","غافر",
    "فصلت","الشورى","الزخرف","الدخان","الجاثية","الأحقاف","محمد","الفتح","الحجرات","ق",
    "الذاريات","الطور","النجم","القمر","الرحمن","الواقعة","الحديد","المجادلة","الحشر","الممتحنة",
    "الصف","الجمعة","المنافقون","التغابن","الطلاق","التحريم","الملك","القلم","الحاقة","المعارج",
    "نوح","الجن","المزمل","المدثر","القيامة","الإنسان","المرسلات","النبأ","النازعات","عبس",
    "التكوير","الانفطار","المطففين","الانشقاق","البروج","الطارق","الأعلى","الغاشية","الفجر","البلد",
    "الشمس","الليل","الضحى","الشرح","التين","العلق","القدر","البينة","الزلزلة","العاديات",
    "القارعة","التكاثر","العصر","الهمزة","الفيل","قريش","الماعون","الكوثر","الكافرون","النصر",
    "المسد","الإخلاص","الفلق","الناس"
];

export const SURAH_NAMES_TR = [
    "Fâtiha", "Bakara", "Âl-i İmrân", "Nisâ", "Mâide", "En'âm", "A'râf", "Enfâl", "Tevbe", "Yûnus",
    "Hûd", "Yûsuf", "Ra'd", "İbrâhîm", "Hicr", "Nahl", "İsrâ", "Kehf", "Meryem", "Tâhâ",
    "Enbiyâ", "Hac", "Mü'minûn", "Nûr", "Furkân", "Şu'arâ", "Neml", "Kasas", "Ankebût", "Rûm",
    "Lokmân", "Secde", "Ahzâb", "Sebe'", "Fâtır", "Yâsîn", "Sâffât", "Sâd", "Zümer", "Mü'min",
    "Fussilet", "Şûrâ", "Zuhruf", "Duhân", "Câsiye", "Ahkâf", "Muhammed", "Fetih", "Hucurât", "Kâf",
    "Zâriyât", "Tûr", "Necm", "Kamer", "Rahmân", "Vâkıa", "Hadîd", "Mücâdele", "Haşr", "Mümtehine",
    "Saff", "Cum'a", "Münâfikûn", "Teğâbün", "Talâk", "Tahrîm", "Mülk", "Kalem", "Hâkka", "Meâric",
    "Nûh", "Cin", "Müzzemmil", "Müddessir", "Kıyâme", "İnsân", "Mürselât", "Nebe'", "Nâziât", "Abese",
    "Tekvîr", "İnfitâr", "Mutaffifîn", "İnşikâk", "Burûc", "Târık", "A'lâ", "Gâşiye", "Fecr", "Beled",
    "Şems", "Leyl", "Duhâ", "İnşirah", "Tîn", "Alak", "Kadir", "Beyyine", "Zilzâl", "Âdiyât",
    "Kâria", "Tekâsür", "Asr", "Hümeze", "Fîl", "Kureyş", "Mâûn", "Kevser", "Kâfirûn", "Nasr",
    "Tebbet", "İhlâs", "Felak", "Nâs"
];

export const AYAH_COUNTS = [
    7, 286, 200, 176, 120, 165, 206, 75, 129, 109,
    123, 111, 43, 52, 99, 128, 111, 110, 98, 135,
    112, 78, 118, 64, 77, 227, 93, 88, 69, 60,
    34, 30, 73, 54, 45, 83, 182, 88, 75, 85,
    54, 53, 89, 59, 37, 35, 38, 29, 18, 45,
    60, 49, 62, 55, 78, 96, 29, 22, 24, 13,
    14, 11, 11, 18, 12, 12, 30, 52, 52, 44,
    28, 28, 20, 56, 40, 31, 50, 40, 46, 42,
    29, 19, 36, 25, 22, 17, 19, 26, 30, 20,
    15, 21, 11, 8, 8, 19, 5, 8, 8, 11,
    11, 8, 3, 9, 5, 4, 7, 3, 6, 3,
    5, 4, 5, 6
];

export const REVELATION_ORDER_MAP = {
    1: 5, 2: 87, 3: 89, 4: 92, 5: 112, 6: 55, 7: 39, 8: 88, 9: 113, 10: 51,
    11: 52, 12: 53, 13: 96, 14: 72, 15: 54, 16: 70, 17: 50, 18: 69, 19: 44, 20: 45,
    21: 73, 22: 103, 23: 74, 24: 102, 25: 42, 26: 47, 27: 48, 28: 49, 29: 85, 30: 84,
    31: 57, 32: 75, 33: 90, 34: 58, 35: 43, 36: 41, 37: 56, 38: 38, 39: 59, 40: 60,
    41: 61, 42: 62, 43: 63, 44: 64, 45: 65, 46: 66, 47: 95, 48: 111, 49: 106, 50: 34,
    51: 67, 52: 76, 53: 23, 54: 37, 55: 97, 56: 46, 57: 94, 58: 105, 59: 101, 60: 91,
    61: 109, 62: 110, 63: 104, 64: 108, 65: 99, 66: 107, 67: 77, 68: 2, 69: 78, 70: 79,
    71: 71, 72: 40, 73: 3, 74: 4, 75: 31, 76: 98, 77: 33, 78: 80, 79: 81, 80: 24,
    81: 7, 82: 82, 83: 86, 84: 83, 85: 27, 86: 36, 87: 8, 88: 68, 89: 10, 90: 35,
    91: 26, 92: 9, 93: 11, 94: 12, 95: 28, 96: 1, 97: 25, 98: 100, 99: 93, 100: 14,
    101: 30, 102: 16, 103: 13, 104: 32, 105: 19, 106: 29, 107: 17, 108: 15, 109: 18, 110: 114,
    111: 6, 112: 22, 113: 20, 114: 21
};

export const getSurahNameAR = (number) => (number < 1 || number > 114) ? "" : SURAH_NAMES_AR[number - 1];
export const getSurahNameTR = (number) => (number < 1 || number > 114) ? "" : SURAH_NAMES_TR[number - 1];

export const getGlobalAyahID = (surahNum, ayahNumInSurah) => {
    const s = Number(surahNum);
    const a = Number(ayahNumInSurah);
    if (!Number.isInteger(s) || s < 1 || s > 114 || !Number.isInteger(a) || a < 1) return 1;
    const clampedA = Math.min(a, AYAH_COUNTS[s - 1]);
    let count = 0;
    for (let i = 0; i < s - 1; i++) count += AYAH_COUNTS[i];
    return count + clampedA;
};

export const normalizeTr = (text) => {
    if (!text) return "";
    const trMap = {
        'İ': 'i', 'I': 'i', 'ı': 'i',
        'ş': 's', 'Ş': 's', 'ğ': 'g', 'Ğ': 'g',
        'ü': 'u', 'Ü': 'u', 'ö': 'o', 'Ö': 'o',
        'ç': 'c', 'Ç': 'c',
        'â': 'a', 'Â': 'a', 'î': 'i', 'Î': 'i', 'û': 'u', 'Û': 'u'
    };
    return String(text)
        .replace(/[İIışŞğĞüÜöÖçÇâÂîÎûÛ]/g, c => trMap[c] || c)
        .toLowerCase()
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '');
};

// Extra Turkish spelling variants / classical aliases mapped to Surah number (1..114)
export const SURAH_ALIASES = {
    'elham': 1,
    'bakare': 2,
    'baqara': 2,
    'imran': 3,
    'ali umran': 3,
    'ali imran': 3,
    'al i imran': 3,
    'aliimran': 3,
    'enam': 6,
    'en am': 6,
    'araf': 7,
    'a raf': 7,
    'berae': 9,
    'tovbe': 9,
    'rad': 13,
    'ra d': 13,
    'beni israil': 17,
    'kehif': 18,
    'muminun': 23,
    'mu minun': 23,
    'suara': 26,
    'su ara': 26,
    'sebe': 34,
    'gafir': 40,
    'mumin': 40,
    'feth': 48,
    'hasir': 59,
    'cuma': 62,
    'cum a': 62,
    'tegabun': 64,
    'tebareke': 67,
    'kiyamet': 75,
    'kiyame': 75,
    'dehr': 76,
    'insan': 76,
    'amme': 78,
    'nebe': 78,
    'ala': 87,
    'a la': 87,
    'serh': 94,
    'insirah': 94,
    'kadr': 97,
    'zelzele': 99,
    'zilzal': 99,
    'nasir': 110,
    'tebbet': 111,
    'mesed': 111,
    'leheb': 111,
    'kureys': 106,
    'vakia': 56
};

// Reverse map: surahNumber -> normalized canonical + classical alias tokens (for Schedule & Quran search)
const SURAH_ALIASES_BY_NUM = (() => {
    const map = new Map();
    const add = (num, label) => {
        const clean = normalizeTr(label).replace(/['’‘\-]/g, ' ').replace(/\s+/g, ' ').trim();
        if (!clean) return;
        if (!map.has(num)) map.set(num, new Set());
        map.get(num).add(clean);
    };
    SURAH_NAMES_TR.forEach((name, idx) => add(idx + 1, name));
    Object.entries(SURAH_ALIASES).forEach(([alias, num]) => add(num, alias));
    return map;
})();

export const getSurahAliasesForNumber = (surahNumber) => {
    const set = SURAH_ALIASES_BY_NUM.get(Number(surahNumber));
    return set ? Array.from(set) : [];
};

// Build lookup map of normalized token -> surah number
const SURAH_LOOKUP = (() => {
    const map = new Map();
    SURAH_NAMES_TR.forEach((name, idx) => {
        const num = idx + 1;
        const clean = normalizeTr(name).replace(/['’‘\-]/g, ' ').replace(/\s+/g, ' ').trim();
        const compact = normalizeTr(name).replace(/['’‘\-\s]/g, '');
        if (clean) map.set(clean, num);
        if (compact) map.set(compact, num);
    });
    Object.entries(SURAH_ALIASES).forEach(([alias, num]) => {
        const clean = normalizeTr(alias).replace(/['’‘\-]/g, ' ').replace(/\s+/g, ' ').trim();
        const compact = clean.replace(/\s+/g, '');
        if (clean) map.set(clean, num);
        if (compact) map.set(compact, num);
    });
    return map;
})();

// Sort alias keys longest-first (compact length) so "ali imran" matches before shorter names
const SORTED_SURAH_KEYS = Array.from(SURAH_LOOKUP.keys())
    .filter(k => k.length >= 2)
    .sort((a, b) => b.replace(/\s+/g, '').length - a.replace(/\s+/g, '').length || b.length - a.length);

const ESCAPED_KEYS_PATTERN = SORTED_SURAH_KEYS
    .map(k => k.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '[\\s\\-\'’‘]*'))
    .join('|');

// Match "<Surah1> (ve|&|, <Surah2>)? sure/süre..." WITHOUT consuming trailing text
// so multiple surahs in one title (e.g. "Fatiha Suresi & İhlas Suresi") are all captured!
const PATTERN_WITH_SURE = new RegExp(
    `(?:^|[^a-z0-9])((?:${ESCAPED_KEYS_PATTERN})(?:\\s*(?:ve|&|,)\\s*(?:${ESCAPED_KEYS_PATTERN}))*)\\s+sure(?:si|sinin|sinde|sine|sini|ler|leri|lerinde|lerinin|lerde|lerden|ye|yi)?(?:'?[a-z]{0,6})?(?=$|[^a-z0-9])`,
    'gi'
);

// Match "<Surah> <num>(-<num2>)?[.]? ayet..." WITHOUT requiring the word "suresi"
// e.g. "Al-i İmran 18. Ayet ve Şehadet", "Âl-i İmrân 18. Ayet ve 26. Ayet hikmeti"
const PATTERN_SURAH_AYAH = new RegExp(
    `(?:^|[^a-z0-9])(${ESCAPED_KEYS_PATTERN})\\s*\\(?\\s*(?:(ilk)\\s+)?(\\d{1,3})(?:\\s*[-–]\\s*(\\d{1,3}))?\\s*\\.?\\s*ayet`,
    'gi'
);

function lookupSurahNum(raw) {
    const clean = normalizeTr(raw).replace(/['’‘\-]/g, ' ').replace(/\s+/g, ' ').trim();
    if (SURAH_LOOKUP.has(clean)) return SURAH_LOOKUP.get(clean);
    const compact = clean.replace(/\s+/g, '');
    if (SURAH_LOOKUP.has(compact)) return SURAH_LOOKUP.get(compact);
    return null;
}

function parseAyahRangeFromTail(tail, maxAyahs) {
    if (!tail) return { ayahNumber: null, endAyah: null };
    // Stop before next sentence/clause break (? ! ; &) so we don't bleed into a second surah
    const clause = normalizeTr(tail).split(/[?!;&]/)[0];

    // "(ilk 5 ayet)" / "ilk 10 ayet" / "ilk on ayet"
    const ilkMatch = clause.match(/^\s*[\(\[:,-]?\s*ilk\s+(\d{1,3}|on|bes)\s*\.?\s*ayet/);
    if (ilkMatch) {
        const wordMap = { on: 10, bes: 5 };
        const end = wordMap[ilkMatch[1]] || parseInt(ilkMatch[1], 10);
        if (end >= 1 && end <= maxAyahs) {
            return { ayahNumber: 1, endAyah: end };
        }
    }

    // "(11-15. ayetler)" or "128-129. ayetleri" or "38-43. ayetler" or "18. ayet"
    const rangeMatch = clause.match(/^\s*[\(\[:,-]?\s*(\d{1,3})(?:\s*[-–]\s*(\d{1,3}))?\s*\.?\s*ayet/);
    if (rangeMatch) {
        const start = parseInt(rangeMatch[1], 10);
        const end = rangeMatch[2] ? parseInt(rangeMatch[2], 10) : null;
        if (start >= 1 && start <= maxAyahs) {
            return {
                ayahNumber: start,
                endAyah: (end && end >= start && end <= maxAyahs) ? end : null
            };
        }
    }

    return { ayahNumber: null, endAyah: null };
}

/**
 * Extract Quran Surah (and optional Ayah / range) references from a Turkish lesson title.
 * Requires explicit "sure/süre" context OR "<Surah> <N>. ayet" syntax to avoid false positives
 * on prophet biographies ("Hz. Yunus (a.s.)") or general topics ("Hac İbadeti", "Kıyamet Alametleri").
 *
 * @param {string} subject
 * @returns {Array<{ surahNumber: number, surahName: string, ayahNumber: number|null, endAyah: number|null, label: string }>}
 */
export function extractSurahReferences(subject) {
    if (!subject || typeof subject !== 'string') return [];

    // Normalize while keeping word boundaries clean
    const normalized = normalizeTr(subject)
        .replace(/['’‘]/g, '')
        .replace(/[–—]/g, '-');

    const resultsBySurah = new Map();

    const record = (surahNumber, ayahNumber = null, endAyah = null) => {
        if (!surahNumber || surahNumber < 1 || surahNumber > 114) return;
        const maxAyahs = AYAH_COUNTS[surahNumber - 1];
        const validStart = (ayahNumber && ayahNumber >= 1 && ayahNumber <= maxAyahs) ? ayahNumber : null;
        const validEnd = (validStart && endAyah && endAyah >= validStart && endAyah <= maxAyahs) ? endAyah : null;

        const existing = resultsBySurah.get(surahNumber);
        // Prefer an entry with specific ayah coordinates over a bare surah reference
        if (existing && (existing.ayahNumber || !validStart)) return;

        const surahName = getSurahNameTR(surahNumber);
        let label = `${surahName} Suresi`;
        if (validStart && validEnd) label = `${surahName} ${validStart}-${validEnd}`;
        else if (validStart) label = `${surahName} ${validStart}. Ayet`;

        resultsBySurah.set(surahNumber, {
            surahNumber,
            surahName,
            ayahNumber: validStart,
            endAyah: validEnd,
            label
        });
    };

    // Pass 1: Explicit "sure/süre" phrases (supports multiple surahs like "Bakara ve Al-i Imran suresinin")
    PATTERN_WITH_SURE.lastIndex = 0;
    let m;
    while ((m = PATTERN_WITH_SURE.exec(normalized)) !== null) {
        const namesChunk = m[1];
        const afterIdx = m.index + m[0].length;
        const tail = normalized.slice(afterIdx, afterIdx + 45);

        const parts = namesChunk.split(/\s*(?:ve|&|,)\s*/).filter(Boolean);
        const foundNums = [];
        parts.forEach(part => {
            const num = lookupSurahNum(part);
            if (num && !foundNums.includes(num)) foundNums.push(num);
        });

        foundNums.forEach((sNum, idx) => {
            if (idx === foundNums.length - 1) {
                const { ayahNumber, endAyah } = parseAyahRangeFromTail(tail, AYAH_COUNTS[sNum - 1]);
                record(sNum, ayahNumber, endAyah);
            } else {
                record(sNum, null, null);
            }
        });
    }

    // Pass 2: "<Surah> <N>. ayet" without the word "suresi" (e.g. "Al-i Imran 18. Ayet")
    PATTERN_SURAH_AYAH.lastIndex = 0;
    while ((m = PATTERN_SURAH_AYAH.exec(normalized)) !== null) {
        const sNum = lookupSurahNum(m[1]);
        if (!sNum) continue;
        const isIlk = Boolean(m[2]);
        const n1 = parseInt(m[3], 10);
        const n2 = m[4] ? parseInt(m[4], 10) : null;
        if (isIlk) {
            record(sNum, 1, n1);
        } else {
            record(sNum, n1, n2);
        }
    }

    return Array.from(resultsBySurah.values());
}
