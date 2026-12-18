/**
 * Quran App constants, verified reciters, Juz starts, view presets & shared helpers.
 */
export {
    SURAH_NAMES_AR,
    SURAH_NAMES_TR,
    SURAH_ALIASES,
    AYAH_COUNTS,
    REVELATION_ORDER_MAP,
    getSurahNameAR,
    getSurahNameTR,
    getSurahAliasesForNumber,
    getGlobalAyahID
} from '../lib/surahParser.js';

export { BULK_TIMEOUT_MS, fetchJsonWithRetry, fetchWithRetry, withTimeout } from '../lib/net.js';

import { AYAH_COUNTS, SURAH_NAMES_AR, SURAH_NAMES_TR, SURAH_ALIASES, REVELATION_ORDER_MAP, getSurahNameTR } from '../lib/surahParser.js';

export const API_BASE = "https://api.alquran.cloud/v1";
export const AUDIO_CACHE_NAME = 'quran-audio-v2';
export const TAFSIR_CACHE_NAME = 'quran-tafsir-v1';
export const BISMILLAH_PREFIX = "بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ ";

export const EDITIONS = {
    arabic: "quran-simple",
    audio: "ar.alafasy",
    transliteration: "tr.transliteration",
    tr_diyanet: "tr.vakfi",
    tr_yazir: "tr.yazir",
    tr_ates: "tr.ates",
    tr_ozturk: "tr.ozturk",
    tr_yildirim: "tr.yildirim",
    tr_yuksel: "tr.yuksel"
};

/** The header's colour in each theme; the phone's status bar takes the same one (also set in index.html) */
export const HEADER_COLORS = { light: '#047857', dark: '#064e3b', sepia: '#3d2e1e' };

// All 6 Turkish translations available for customizable display
export const TRANSLATIONS_META = [
    { key: 'diyanet',  label: 'Diyanet Vakfı',       short: 'Diyanet',   featured: true },
    { key: 'yazir',    label: 'Elmalılı Hamdi Yazır', short: 'Elmalılı',  featured: false },
    { key: 'ates',     label: 'Süleyman Ateş',        short: 'S. Ateş',   featured: false },
    { key: 'ozturk',   label: 'Yaşar Nuri Öztürk',    short: 'Y. Nuri',   featured: false },
    { key: 'yildirim', label: 'Suat Yıldırım',        short: 'S. Yıldırım', featured: false },
    { key: 'yuksel',   label: 'Edip Yüksel',          short: 'E. Yüksel', featured: false }
];

export const ARABIC_SCRIPTS = [
    { id: 'simple',  edition: 'quran-simple',  label: 'Sade İmlâî',    desc: 'Standart net yazı' },
    { id: 'uthmani', edition: 'quran-uthmani', label: 'Osmanî Hat',    desc: 'Klasik Mushaf hattı' },
    { id: 'tajweed', edition: 'quran-tajweed', label: 'Renkli Tecvid', desc: 'Tecvid kuralları renkli' }
];

export const THEME_MODES = [
    { id: 'light', label: 'Açık',          desc: 'Parlak gündüz',  icon: 'fa-sun' },
    { id: 'sepia', label: 'Sepya Mushaf',  desc: 'Göz dostu kâğıt', icon: 'fa-book-open' },
    { id: 'dark',  label: 'Koyu OLED',     desc: 'Gece modu',      icon: 'fa-moon' }
];

export const UI_SCALES = [
    { id: 'sm', label: 'Küçük',     pct: '%92',  previewCls: 'text-xs' },
    { id: 'md', label: 'Normal',    pct: '%100', previewCls: 'text-sm' },
    { id: 'lg', label: 'Büyük',     pct: '%112', previewCls: 'text-base' },
    { id: 'xl', label: 'Çok Büyük', pct: '%125', previewCls: 'text-lg' }
];

export const RIBBON_SLOTS = [
    { id: 'hatim', label: 'Hatim', icon: 'fa-book-quran', dotClass: 'bg-emerald-500', badgeClass: 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60' },
    { id: 'ezber', label: 'Ezber', icon: 'fa-brain',      dotClass: 'bg-amber-500',   badgeClass: 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/60' },
    { id: 'ders',  label: 'Ders',  icon: 'fa-chalkboard', dotClass: 'bg-sky-500',     badgeClass: 'bg-sky-50 dark:bg-sky-950/50 text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-800/60' }
];

export const ARABIC_FONTS = [
    {
        id: 'amiri',
        label: 'Amiri',
        desc: 'Klasik Mushaf',
        fontFamily: "'Amiri', serif",
        cssUrl: null
    },
    {
        id: 'scheherazade',
        label: 'Scheherazade',
        desc: 'Geniş harekeli',
        fontFamily: "'Scheherazade New', 'Amiri', serif",
        cssUrl: './fonts/scheherazade.css'
    },
    {
        id: 'naskh',
        label: 'Noto Naskh',
        desc: 'Modern okunaklı',
        fontFamily: "'Noto Naskh Arabic', 'Amiri', serif",
        cssUrl: './fonts/naskh.css'
    }
];

export const getArabicFontMeta = (id) => ARABIC_FONTS.find(f => f.id === id) || ARABIC_FONTS[0];

export const DEFAULT_VIEW_PREFS = {
    readingMode: 'card',       // 'card' | 'flow'
    flowShowMeal: true,        // Show primary meal in Flow Reading Mode
    arabicScript: 'simple',    // 'simple' | 'uthmani' | 'tajweed'
    arabicFont: 'amiri',       // 'amiri' | 'scheherazade' | 'naskh'
    wordHighlight: true,       // Word-by-word audio follow highlight
    hifzBlurMode: false,       // Ezber Testi (blur Arabic words until tapped)
    wbwTooltip: true,          // Tap Arabic word -> Turkish meaning tooltip
    showArabic: true,
    showTransliteration: true,
    translations: {
        diyanet: true,
        yazir: true,
        ates: true,
        ozturk: false,
        yildirim: false,
        yuksel: false
    }
};

export const VIEW_PRESETS = [
    {
        id: 'simple',
        label: 'Sade',
        desc: 'Arapça + Diyanet',
        prefs: {
            showArabic: true,
            showTransliteration: false,
            translations: { diyanet: true, yazir: false, ates: false, ozturk: false, yildirim: false, yuksel: false }
        }
    },
    {
        id: 'default',
        label: 'Standart',
        desc: 'Arapça + Okunuş + 3 Meal',
        prefs: DEFAULT_VIEW_PREFS
    },
    {
        id: 'meal_only',
        label: 'Sadece Meal',
        desc: 'Diyanet + Elmalılı',
        prefs: {
            showArabic: false,
            showTransliteration: false,
            translations: { diyanet: true, yazir: true, ates: false, ozturk: false, yildirim: false, yuksel: false }
        }
    },
    {
        id: 'all',
        label: 'Tümü (6 Meal)',
        desc: 'Tüm mealler açık',
        prefs: {
            showArabic: true,
            showTransliteration: true,
            translations: { diyanet: true, yazir: true, ates: true, ozturk: true, yildirim: true, yuksel: true }
        }
    }
];

const pad3 = (n) => String(parseInt(n, 10)).padStart(3, '0');

// Verified live against api.quran.com/api/v4/chapter_recitations/{id}/{surah}?segments=true
// + HTTP 200, ACAO: *, Accept-Ranges: bytes on BOTH full-surah & per-ayah URLs.
// totalMB: real size of the 114 recordings together (added up from the server's answers, December 2026)
export const RECITERS = [
    {
        id: 7,
        name: 'Mişari Raşid el-Afasi',
        shortName: 'Afasi',
        totalMB: 1603,
        style: 'Murattal',
        getSurahUrl: (s) => `https://download.quranicaudio.com/qdc/mishari_al_afasy/murattal/${parseInt(s, 10)}.mp3`,
        getAyahUrl: (s, a) => `https://verses.quran.com/Alafasy/mp3/${pad3(s)}${pad3(a)}.mp3`
    },
    {
        id: 6,
        name: 'Mahmud Halil el-Husari',
        shortName: 'Husari',
        totalMB: 1169,
        style: 'Tecvid / Murattal',
        getSurahUrl: (s) => `https://download.quranicaudio.com/qdc/khalil_al_husary/murattal/${parseInt(s, 10)}.mp3`,
        getAyahUrl: (s, a) => `https://mirrors.quranicaudio.com/everyayah/Husary_64kbps/${pad3(s)}${pad3(a)}.mp3`
    },
    {
        id: 2,
        name: 'Abdülbasit Abdüssamed',
        shortName: 'Abdülbasit',
        totalMB: 2464,
        style: 'Murattal',
        getSurahUrl: (s) => `https://download.quranicaudio.com/qdc/abdul_baset/murattal/${parseInt(s, 10)}.mp3`,
        getAyahUrl: (s, a) => `https://verses.quran.com/AbdulBaset/Murattal/mp3/${pad3(s)}${pad3(a)}.mp3`
    },
    {
        id: 9,
        name: 'Muhammed Sıddık el-Minşavi',
        shortName: 'Minşavi',
        totalMB: 1589,
        style: 'Murattal',
        getSurahUrl: (s) => `https://download.quranicaudio.com/qdc/siddiq_minshawi/murattal/${parseInt(s, 10)}.mp3`,
        getAyahUrl: (s, a) => `https://verses.quran.com/Minshawi/Murattal/mp3/${pad3(s)}${pad3(a)}.mp3`
    },
    {
        id: 3,
        name: 'Abdurrahman es-Sudeys',
        shortName: 'Sudeys',
        totalMB: 1620,
        style: 'Harem-i Şerif',
        getSurahUrl: (s) => `https://download.quranicaudio.com/qdc/abdurrahmaan_as_sudais/murattal/${parseInt(s, 10)}.mp3`,
        getAyahUrl: (s, a) => `https://verses.quran.com/Sudais/mp3/${pad3(s)}${pad3(a)}.mp3`
    },
    {
        id: 4,
        name: 'Ebu Bekir eş-Şatri',
        shortName: 'Şatri',
        totalMB: 1355,
        style: 'Murattal',
        getSurahUrl: (s) => `https://download.quranicaudio.com/qdc/abu_bakr_shatri/murattal/${parseInt(s, 10)}.mp3`,
        getAyahUrl: (s, a) => `https://verses.quran.com/Shatri/mp3/${pad3(s)}${pad3(a)}.mp3`
    }
];

export const getReciterById = (id) => RECITERS.find(r => r.id === Number(id)) || RECITERS[0];

// Same ayah can exist in several Keep-Alive views (Reader / Search / Playlist / Notes) with identical ids.
// Always resolve the copy that is actually visible on screen.
export const findVisibleAyahElement = (ayahNumber) => {
    if (typeof document === 'undefined') return null;
    const els = document.querySelectorAll(`[id="ayah-${ayahNumber}"]`);
    for (const el of els) {
        if (el.getClientRects().length > 0) return el;
    }
    return null;
};

export const viewToPlaybackContext = (viewMode) => {
    if (viewMode === 'playlist_view') return 'playlist';
    if (viewMode === 'search' || viewMode === 'my_notes') return viewMode;
    return 'reader';
};

// Canonical 30 Juz starting coordinates (verified from api.alquran.cloud/v1/meta)
export const JUZ_DATA = [
    { juz: 1,  surah: 1,  ayah: 1   },
    { juz: 2,  surah: 2,  ayah: 142 },
    { juz: 3,  surah: 2,  ayah: 253 },
    { juz: 4,  surah: 3,  ayah: 93  },
    { juz: 5,  surah: 4,  ayah: 24  },
    { juz: 6,  surah: 4,  ayah: 148 },
    { juz: 7,  surah: 5,  ayah: 82  },
    { juz: 8,  surah: 6,  ayah: 111 },
    { juz: 9,  surah: 7,  ayah: 88  },
    { juz: 10, surah: 8,  ayah: 41  },
    { juz: 11, surah: 9,  ayah: 93  },
    { juz: 12, surah: 11, ayah: 6   },
    { juz: 13, surah: 12, ayah: 53  },
    { juz: 14, surah: 15, ayah: 1   },
    { juz: 15, surah: 17, ayah: 1   },
    { juz: 16, surah: 18, ayah: 75  },
    { juz: 17, surah: 21, ayah: 1   },
    { juz: 18, surah: 23, ayah: 1   },
    { juz: 19, surah: 25, ayah: 21  },
    { juz: 20, surah: 27, ayah: 56  },
    { juz: 21, surah: 29, ayah: 46  },
    { juz: 22, surah: 33, ayah: 31  },
    { juz: 23, surah: 36, ayah: 28  },
    { juz: 24, surah: 39, ayah: 32  },
    { juz: 25, surah: 41, ayah: 47  },
    { juz: 26, surah: 46, ayah: 1   },
    { juz: 27, surah: 51, ayah: 31  },
    { juz: 28, surah: 58, ayah: 1   },
    { juz: 29, surah: 67, ayah: 1   },
    { juz: 30, surah: 78, ayah: 1   }
];

export const safeStorage = {
    setItem: (key, value) => {
        try {
            localStorage.setItem(key, value);
            return true;
        } catch (e) {
            if (e?.name === 'QuotaExceededError' || e?.name === 'NS_ERROR_DOM_QUOTA_REACHED' || e?.code === 22 || e?.code === 1014) {
                console.warn(`[Storage] Quota exceeded for ${key}`);
                window.dispatchEvent(new Event('quran_storage_full'));
            }
            return false;
        }
    },
    getItem: (key) => { try { return localStorage.getItem(key); } catch (e) { return null; } },
    removeItem: (key) => { try { localStorage.removeItem(key); } catch (e) {} }
};

// Strip Arabic harakat (tashkeel), Quranic annotation marks, tatweel and unify Alef/Ta-Marbuta/Alef-Maqsura/Kaf
export const stripArabicDiacritics = (text) => {
    if (!text) return '';
    return String(text)
        .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, '')
        .replace(/[أإآٱ]/g, 'ا')
        .replace(/ة/g, 'ه')
        .replace(/[ىيی]/g, 'ي')
        .replace(/ؤ/g, 'و')
        .replace(/ئ/g, 'ي')
        .replace(/ک/g, 'ك');
};

export const normalizeText = (text) => {
    if (!text) return "";
    return stripArabicDiacritics(text)
        .toLocaleLowerCase('tr')
        .replace(/[İIı]/g, 'i')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/['’‘`´ʿʾʼʻ\-\u2010\u2011\u2012\u2013\u2014\u2015]/g, '')
        .replace(/[.,;:!?()[\]{}"“”«»…،؛؟]+/g, ' ')
        .replace(/\s+/g, ' ').trim();
};

const EXACT_SURAH_INDEX = (() => {
    const map = new Map();
    const register = (raw, num) => {
        const norm = normalizeText(raw);
        if (!norm) return;
        map.set(norm, num);
        const compact = norm.replace(/\s+/g, '');
        if (compact) map.set(compact, num);
    };
    SURAH_NAMES_TR.forEach((name, idx) => register(name, idx + 1));
    Object.entries(SURAH_ALIASES).forEach(([alias, num]) => register(alias, num));
    return map;
})();

const PREFIX_SURAH_ENTRIES = (() => {
    const seen = new Set();
    const list = [];
    const push = (raw, id) => {
        const norm = normalizeText(raw);
        const compact = norm.replace(/\s+/g, '');
        const key = `${id}:${compact}`;
        if (!norm || seen.has(key)) return;
        seen.add(key);
        list.push({ id, norm, compact });
    };
    SURAH_NAMES_TR.forEach((name, idx) => push(name, idx + 1));
    Object.entries(SURAH_ALIASES).forEach(([alias, id]) => push(alias, id));
    return list;
})();

/**
 * Resolve Surah ID (1..114) by number, exact Turkish name, or classical alias.
 * Never uses arbitrary substring `.includes()` (which wrongly hijacked Turkish words like "hak", "kar", "ara", "dir").
 * Prefix matching is opt-in (`allowPrefix: true`, min 3 chars) strictly for explicit coordinate/scope queries like "bak 183" or "bak: namaz".
 */
export const findSurahID = (q, { allowPrefix = false } = {}) => {
    const nQ = normalizeText(q);
    if (!nQ) return null;
    if (/^\d+$/.test(nQ)) {
        const n = parseInt(nQ, 10);
        return (n >= 1 && n <= 114) ? n : null;
    }
    if (EXACT_SURAH_INDEX.has(nQ)) return EXACT_SURAH_INDEX.get(nQ);
    const compactQ = nQ.replace(/\s+/g, '');
    if (EXACT_SURAH_INDEX.has(compactQ)) return EXACT_SURAH_INDEX.get(compactQ);

    // With the Arabic article: "el-Bakara", "en nisa", "er-Rahmân", "eş-Şems", "al imran"
    const withoutArticle = compactQ.replace(/^[ea][ldnrstz](?=.{3})/, '');
    if (withoutArticle !== compactQ && EXACT_SURAH_INDEX.has(withoutArticle)) return EXACT_SURAH_INDEX.get(withoutArticle);

    if (allowPrefix && compactQ.length >= 3) {
        let bestID = null;
        let bestLen = Infinity;
        for (const entry of PREFIX_SURAH_ENTRIES) {
            if (entry.norm.startsWith(nQ) || entry.compact.startsWith(compactQ)) {
                if (entry.compact.length < bestLen) {
                    bestLen = entry.compact.length;
                    bestID = entry.id;
                }
            }
        }
        return bestID;
    }
    return null;
};

/**
 * Parse a search query into normalized AND-terms supporting quoted exact phrases.
 * Examples:
 *   'namaz sabır' -> ['namaz', 'sabir']
 *   '"sabır ve namaz" yardım' -> ['sabir ve namaz', 'yardim']
 */
export const parseSearchQuery = (rawQuery) => {
    if (!rawQuery || typeof rawQuery !== 'string') return [];
    const terms = [];
    const seen = new Set();
    const pushTerm = (raw) => {
        const norm = normalizeText(raw);
        if (norm && !seen.has(norm)) {
            seen.add(norm);
            terms.push(norm);
        }
    };

    const stripped = rawQuery.replace(/"([^"]+)"/g, (_, phrase) => {
        pushTerm(phrase);
        return ' ';
    });

    stripped.split(/\s+/).forEach(token => {
        const cleaned = token.replace(/^["'`.,;!?()\[\]]+|["'`.,;!?()\[\]]+$/g, '');
        if (cleaned) pushTerm(cleaned);
    });
    return terms;
};

export const matchesSearchTerms = (normalizedHaystack, terms) => {
    if (!normalizedHaystack || !Array.isArray(terms) || terms.length === 0) return false;
    return terms.every(term => normalizedHaystack.includes(term));
};

/**
 * Parse natural Turkish / numeric Surah+Ayah coordinate strings such as:
 *   "Bakara 183", "bakara:183", "2:255", "18 10", "Amme 1", "bak 183",
 *   "kehf suresi 35", "KEHF SURESİ 35", "BAKARA SÛRESİ 182. AYETİ",
 *   "kehf, 35", "kehf 35.", "2. sure 183. ayet"
 * Handles Turkish locale case ('İ' -> 'i') and circumflexes ('û' -> 'u') cleanly.
 */
export const parseSurahAyahCoord = (raw) => {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return null;
    const folded = stripArabicDiacritics(trimmed)
        .toLocaleLowerCase('tr')
        .replace(/[İIı]/g, 'i')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/['’‘`´ʿʾʼʻ]/g, '');

    const coordMatch = folded.match(/^(.+?)[\s:/\-,]+(\d{1,3})(?:\.?(?:\s*ayeti?)?)?$/);
    if (!coordMatch) return null;
    const rawSurahPart = coordMatch[1].replace(/\.?\s*sure(?:si)?$/, '').trim();
    if (!rawSurahPart) return null;
    const surahId = findSurahID(rawSurahPart, { allowPrefix: true });
    const ayahNum = parseInt(coordMatch[2], 10);
    if (!surahId || !(ayahNum >= 1)) return null;
    return { surahId, ayahNum };
};

/**
 * Classify a Quran search bar input cleanly into explicit navigation commands vs full-text search
 * (with non-hijacking quick-jump & surah-scope offers).
 */
export const analyzeQuranQuery = (queryRaw, { isSubmit = false } = {}) => {
    const trimmed = String(queryRaw || '').trim();
    if (!trimmed) return { type: 'empty' };

    const normDirect = normalizeText(trimmed);

    // 1. Explicit Juz command: "cüz 30" / "cuz 15" / "30. cüz"
    const juzCmd = normDirect.match(/^cuz\s*(\d{1,2})$/) || normDirect.match(/^(\d{1,2})\.?\s*cuz$/);
    if (juzCmd) {
        const juz = parseInt(juzCmd[1], 10);
        if (juz >= 1 && juz <= 30) return { type: 'juz', juz };
    }

    // 2. Explicit Page command: "sayfa 250" / "s 250" / "s250" / "250. sayfa"
    const pageCmd = normDirect.match(/^(?:sayfa|s)\s*(\d{1,3})$/) || normDirect.match(/^(\d{1,3})\.?\s*sayfa$/);
    if (pageCmd) {
        const page = parseInt(pageCmd[1], 10);
        if (page >= 1 && page <= 604) return { type: 'page', page };
    }

    // 3. Explicit Surah + Ayah coordinate:
    //    "Bakara 183", "bakara:183", "2:255", "18 10", "Amme 1", "bak 183",
    //    "kehf suresi 35", "KEHF SURESİ 35", "kehf 35. ayet", "bakara suresi 182. ayeti"
    const parsedCoord = parseSurahAyahCoord(trimmed);
    if (parsedCoord) {
        return { type: 'surah_ayah', surahId: parsedCoord.surahId, ayahNum: parsedCoord.ayahNum };
    }

    // 4. Explicit "<Surah> suresi" / "<Surah> sure": e.g. "Bakara suresi", "İnsan suresi", "Amme suresi"
    const explicitSurahMatch = normDirect.match(/^(.+?)\s+sure(?:si)?$/);
    if (explicitSurahMatch) {
        const surahId = findSurahID(explicitSurahMatch[1], { allowPrefix: true });
        if (surahId) return { type: 'surah_direct', surahId };
    }

    // 5. Pure number (1..114): navigate ONLY on explicit Enter submit so typing "18 10" never jumps on "18"
    if (/^\d{1,3}$/.test(normDirect)) {
        const num = parseInt(normDirect, 10);
        if (num >= 1 && num <= 114) {
            if (isSubmit) return { type: 'surah_direct', surahId: num };
            return {
                type: 'search',
                searchText: trimmed,
                terms: parseSearchQuery(trimmed),
                scopedSurahId: null,
                suggestedSurahId: num,
                suggestedScope: null
            };
        }
    }

    // 6. Explicit Surah-scoped text search: "bakara: namaz", "bakara suresi: namaz", "bakara/namaz", "2: namaz"
    const scopeMatch = trimmed.match(/^([^:"/]+?)\s*[:/]\s*(.+)$/);
    if (scopeMatch) {
        const scopeSurahRaw = normalizeText(scopeMatch[1]).replace(/\.?\s*sure(?:si)?$/, '').trim();
        const surahId = findSurahID(scopeSurahRaw, { allowPrefix: true });
        const remainder = scopeMatch[2].trim();
        if (surahId && remainder && !/^\d+$/.test(remainder)) {
            return {
                type: 'search',
                searchText: remainder,
                terms: parseSearchQuery(remainder),
                scopedSurahId: surahId,
                suggestedSurahId: surahId,
                suggestedScope: null
            };
        }
    }

    // 7. General full-Quran search (NEVER hijacks word searches like "insan", "hak", "nur", "cuma namazı", "bakara namaz")
    const suggestedSurahId = !trimmed.includes('"') ? findSurahID(trimmed, { allowPrefix: false }) : null;

    // Detect if the leading 1-2 words name a Surah so we can OFFER a 1-tap surah-scoped search chip
    // e.g. "bakara namaz" -> offers "Bakara Suresi içinde 'namaz' ara"
    //      "ali imran sabır" -> offers "Âl-i İmrân Suresi içinde 'sabır' ara"
    let suggestedScope = null;
    if (!suggestedSurahId && !trimmed.startsWith('"')) {
        const rawWords = trimmed.split(/\s+/).filter(Boolean);
        if (rawWords.length >= 2) {
            for (const prefixLen of [2, 1]) {
                if (rawWords.length <= prefixLen) continue;
                const candidatePrefix = rawWords.slice(0, prefixLen).join(' ');
                const candidateSurahId = findSurahID(candidatePrefix, { allowPrefix: false });
                if (candidateSurahId) {
                    const remainder = rawWords.slice(prefixLen).join(' ').trim();
                    const remTerms = parseSearchQuery(remainder);
                    if (remainder && remTerms.length > 0) {
                        suggestedScope = { surahId: candidateSurahId, remainder, terms: remTerms };
                        break;
                    }
                }
            }
        }
    }

    return {
        type: 'search',
        searchText: trimmed,
        terms: parseSearchQuery(trimmed),
        scopedSurahId: null,
        suggestedSurahId,
        suggestedScope
    };
};

export const sortMatches = (matches, type) => {
    return [...matches].sort((a, b) => {
        if (type === 'mushaf') return (a.surah.number - b.surah.number) || (a.numberInSurah - b.numberInSurah);
        const orderA = REVELATION_ORDER_MAP[a.surah.number] || 999;
        const orderB = REVELATION_ORDER_MAP[b.surah.number] || 999;
        return (orderA - orderB) || (a.numberInSurah - b.numberInSurah);
    });
};

export const formatTime = (time) => {
    if (!Number.isFinite(time) || time < 0) return "0:00";
    const minutes = Math.floor(time / 60);
    const seconds = Math.floor(time % 60);
    return `${minutes}:${seconds < 10 ? '0' : ''}${seconds}`;
};

export const getBoundedMapEntry = (map, key) => {
    if (!(map instanceof Map) || !map.has(key)) return undefined;
    const value = map.get(key);
    // Refresh insertion order for true LRU eviction
    map.delete(key);
    map.set(key, value);
    return value;
};

export const setBoundedMapEntry = (map, key, value, maxSize = 50) => {
    if (!(map instanceof Map)) return;
    if (map.has(key)) map.delete(key);
    map.set(key, value);
    while (map.size > maxSize) {
        const oldestKey = map.keys().next().value;
        map.delete(oldestKey);
    }
};

// The order in which editions are requested from (and expected back from) AlQuran Cloud.
const EDITION_ORDER = [
    { field: 'text',            id: EDITIONS.arabic },
    { field: 'transliteration', id: EDITIONS.transliteration },
    { field: 'diyanet',         id: EDITIONS.tr_diyanet },
    { field: 'yazir',           id: EDITIONS.tr_yazir },
    { field: 'ates',            id: EDITIONS.tr_ates },
    { field: 'ozturk',          id: EDITIONS.tr_ozturk },
    { field: 'yildirim',        id: EDITIONS.tr_yildirim },
    { field: 'yuksel',          id: EDITIONS.tr_yuksel },
    { field: 'audio',           id: EDITIONS.audio }
];
export const TEXT_FIELDS = EDITION_ORDER.filter(e => e.field !== 'audio').map(e => e.field);

export const EDITIONS_PARAM = EDITION_ORDER.map(e => e.id).join(',');

/**
 * Puts the returned editions in our own order. When the API names each edition, we match by that name,
 * so a missing or re-ordered edition can never show one author's translation under another's name.
 */
export const orderEditions = (editionsData) => {
    if (!Array.isArray(editionsData)) return [];
    const named = editionsData.length > 0 && editionsData.every(e => typeof e?.edition?.identifier === 'string');
    if (!named) return EDITION_ORDER.map((_, idx) => editionsData[idx]);
    const byId = new Map(editionsData.map(e => [e.edition.identifier, e]));
    return EDITION_ORDER.map(e => byId.get(e.id));
};

export const combineAyahEditions = (metaAyahs, editionsData, surahNumber) => {
    const ordered = orderEditions(editionsData);
    return (Array.isArray(metaAyahs) ? metaAyahs : []).map((ayah, index) => {
        const combined = { ...ayah, surahName: getSurahNameTR(surahNumber), surahNumber };
        EDITION_ORDER.forEach(({ field }, i) => {
            combined[field] = ordered[i]?.ayahs?.[index]?.[field === 'audio' ? 'audio' : 'text'] || '';
        });
        // Always prefer EDITIONS.arabic (quran-simple) so direct loads, prefetches, and offline packs
        // render the exact same canonical script.
        if (!combined.text) combined.text = ayah?.text || '';
        return combined;
    });
};

/** Builds one verse object from the `/ayah/{s}:{a}/editions/...` answer; null when it is unusable. */
export const buildAyahFromEditions = (editionsData, surahNumber) => {
    const ordered = orderEditions(editionsData);
    const base = ordered[0];
    const number = Number(base?.number);
    const numberInSurah = Number(base?.numberInSurah);
    const sNum = Number(surahNumber || base?.surah?.number);
    if (!(number >= 1) || !(numberInSurah >= 1) || !(sNum >= 1 && sNum <= 114) || !base?.text) return null;
    const ayah = { number, numberInSurah, surahName: getSurahNameTR(sNum), surahNumber: sNum };
    EDITION_ORDER.forEach(({ field }, i) => {
        ayah[field] = ordered[i]?.[field === 'audio' ? 'audio' : 'text'] || '';
    });
    return ayah;
};

/** True only when every verse of the surah is there with its Arabic text, in order. */
export const isCompleteSurah = (ayahList, surahNumber) => {
    const expected = AYAH_COUNTS[Number(surahNumber) - 1];
    return !!expected
        && Array.isArray(ayahList)
        && ayahList.length === expected
        && ayahList.every((a, idx) => Number(a?.numberInSurah) === idx + 1 && typeof a.text === 'string' && a.text.trim().length > 0);
};

/** True when, on top of the Arabic, every translation is filled in. Only such surahs are stored permanently. */
export const isCacheableSurah = (ayahList, surahNumber) => isCompleteSurah(ayahList, surahNumber)
    && ayahList.every(a => TEXT_FIELDS.every(field => typeof a[field] === 'string' && a[field].trim().length > 0));

/** Validator for the bulk `/quran/{edition}` answer: 114 surahs, each with all of its verses. */
export const isCompleteBulkEdition = (surahList) => Array.isArray(surahList)
    && surahList.length === 114
    && surahList.every((s, idx) => Number(s?.number) === idx + 1 && Array.isArray(s.ayahs) && s.ayahs.length === AYAH_COUNTS[idx]);

// Same Meccan / Medinan classification as AlQuran Cloud
const MEDINAN_SURAHS = new Set([
    2, 3, 4, 5, 8, 9, 13, 22, 24, 33, 47, 48, 49, 55, 57, 58, 59, 60, 61, 62, 63, 64, 65, 66, 76, 98, 99, 110
]);

/** Built-in list of the 114 surahs, so opening the app never depends on a server. */
export const buildSurahCatalog = () => SURAH_NAMES_TR.map((trName, idx) => ({
    number: idx + 1,
    name: SURAH_NAMES_AR[idx] || trName,
    englishName: trName,
    numberOfAyahs: AYAH_COUNTS[idx],
    revelationType: MEDINAN_SURAHS.has(idx + 1) ? 'Medinan' : 'Meccan'
}));
