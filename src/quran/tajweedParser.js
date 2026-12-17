/**
 * Pure Tajweed markup parser, Bismillah stripper, and Word-by-Word timestamp matcher.
 * Supports AlQuran Cloud `quran-tajweed` bracket syntax: [code[:id][arabicText]]
 */
import { BISMILLAH_PREFIX } from './constants.js';

export const TAJWEED_RULES = Object.freeze({
    h: { label: 'Hemze-i Vasıl',       className: 'text-slate-400 dark:text-slate-500' },
    l: { label: 'Şemsî Lam (Okunmaz)', className: 'text-slate-400 dark:text-slate-500' },
    s: { label: 'Okunmayan Harf',      className: 'text-slate-400 dark:text-slate-500' },
    n: { label: 'Medd-i Tabiî (2)',    className: 'text-amber-600 dark:text-amber-400' },
    p: { label: 'Medd-i Caiz (2/4/6)', className: 'text-orange-600 dark:text-orange-400' },
    o: { label: 'Medd-i Muttasıl',     className: 'text-rose-600 dark:text-rose-400' },
    m: { label: 'Medd-i Lâzım (6)',    className: 'text-red-700 dark:text-red-400 font-semibold' },
    q: { label: 'Kalkale',             className: 'text-sky-600 dark:text-sky-400' },
    g: { label: 'Gunne',               className: 'text-emerald-600 dark:text-emerald-400' },
    a: { label: 'İdgam Meal Gunne',    className: 'text-green-600 dark:text-green-400' },
    w: { label: 'Dudak İdgamı',        className: 'text-green-600 dark:text-green-400' },
    u: { label: 'İdgam Bilâ Gunne',    className: 'text-purple-600 dark:text-purple-400' },
    d: { label: 'İdgam',               className: 'text-purple-600 dark:text-purple-400' },
    b: { label: 'İdgam',               className: 'text-purple-600 dark:text-purple-400' },
    f: { label: 'İhfâ',                className: 'text-fuchsia-600 dark:text-fuchsia-400' },
    c: { label: 'Dudak İhfâsı',        className: 'text-fuchsia-600 dark:text-fuchsia-400' },
    i: { label: 'İklâb',               className: 'text-teal-600 dark:text-teal-400' }
});

export const TAJWEED_LEGEND = Object.freeze([
    { label: 'Med (Uzatma)',     dotClass: 'bg-red-600 dark:bg-red-400' },
    { label: 'Kalkale',          dotClass: 'bg-sky-500' },
    { label: 'Gunne / İdgam',    dotClass: 'bg-emerald-500' },
    { label: 'İhfâ',             dotClass: 'bg-fuchsia-500' },
    { label: 'İklâb',            dotClass: 'bg-teal-500' },
    { label: 'Vasıl / Okunmaz',  dotClass: 'bg-slate-400' }
]);

const stripHarakat = (s) => String(s || '')
    .replace(/^\uFEFF/, '')
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u0671\u06CC\u0649]/g, (ch) => {
        if (ch === '\u0671') return '\u0627';
        if (ch === '\u06CC' || ch === '\u0649') return '\u064A';
        return '';
    })
    .trim();

/**
 * Strips leading Bismillah from verse 1 of surahs other than Fatiha (1) and Tawbah (9).
 * Works across quran-simple, quran-uthmani, and leaves quran-tajweed (already stripped by API) intact.
 */
export function stripBismillahPrefix(rawText, surahNumber, ayahNumber) {
    const clean = String(rawText || '').replace(/^\uFEFF/, '').trimStart();
    if (Number(ayahNumber) !== 1 || Number(surahNumber) === 1 || Number(surahNumber) === 9) {
        return { text: clean, bismillahShown: false };
    }
    const bareText = stripHarakat(clean);
    const barePrefix = stripHarakat(BISMILLAH_PREFIX);
    if (!bareText.startsWith(barePrefix)) {
        // quran-tajweed omits Bismillah on v1 of surahs 2..114 (except 9), so we still show Bismillah banner
        return { text: clean, bismillahShown: true };
    }
    let cut = 0;
    let stripped = 0;
    while (cut < clean.length && stripped < barePrefix.length) {
        const ch = clean[cut];
        if (!/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/.test(ch)) stripped++;
        cut++;
    }
    // Consume any trailing harakat/diacritics attached to the last character of Bismillah (e.g. kasra on مِ)
    while (cut < clean.length && /[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/.test(clean[cut])) cut++;
    while (cut < clean.length && /\s/.test(clean[cut])) cut++;
    return { text: clean.substring(cut), bismillahShown: true };
}

const TAJWEED_OPEN_TAG_RE = /\[(?:([a-z]+)(?::\d+)?\[)?/y;
const plainToken = (text) => ({ text, code: null, className: '', label: '' });

/** Verse text without any markup: the safety net for markup we cannot read. */
export const stripTajweedMarkup = (markup) => String(markup || '')
    .replace(/\[[a-z]+(?::\d+)?\[/g, '')
    .replace(/[[\]]/g, '');

/**
 * Parses AlQuran Cloud `quran-tajweed` markup like:
 *   بِسْمِ [h:1[ٱ]للَّهِ [h:2[ٱ][l[ل]رَّحْمَ[n[ـٰ]نِ
 * into flat segments: [{ text, code, className, label }]
 * Rules can be nested (`[o[ُوٓ[s[اْ]‌ۚ]`): the innermost rule colours the letter. No bracket or rule
 * code may ever reach the screen, so unbalanced markup falls back to the plain, uncoloured verse.
 */
export function parseTajweedTokens(markup) {
    const input = String(markup || '');
    const tokens = [];
    const stack = [];
    let buf = '';
    let i = 0;

    const currentCode = () => {
        for (let k = stack.length - 1; k >= 0; k--) if (stack[k]) return stack[k];
        return null;
    };
    const flush = () => {
        if (!buf) return;
        const code = currentCode();
        const rule = code ? TAJWEED_RULES[code] : null;
        tokens.push(code
            ? { text: buf, code, className: rule ? rule.className : '', label: rule ? rule.label : '' }
            : plainToken(buf));
        buf = '';
    };

    while (i < input.length) {
        const ch = input[i];
        if (ch === '[') {
            flush();
            TAJWEED_OPEN_TAG_RE.lastIndex = i;
            const open = TAJWEED_OPEN_TAG_RE.exec(input);
            stack.push(open[1] || null);
            i += open[0].length;
            continue;
        }
        if (ch === ']') {
            flush();
            if (stack.length === 0) return [plainToken(stripTajweedMarkup(input))];
            stack.pop();
            i++;
            continue;
        }
        buf += ch;
        i++;
    }
    flush();
    if (stack.length > 0) {
        const plain = stripTajweedMarkup(input);
        return plain ? [plainToken(plain)] : [];
    }
    return tokens;
}

const STANDALONE_WAQF_MARK_RE = /^[\u06D6-\u06ED\u06DE\u06E9]+$/;
const ATTACH_NEXT_PREFIX_RE = /^(?:و?يا|ها)$/;

/**
 * The only verses in the whole Quran where a script writes two words for what the word-by-word data
 * (and the recitation timings) count as one. `words`: our count before joining, `at`: word that takes the next one.
 * Applied only when the count matches exactly, so a different spelling is never touched.
 */
const VERSE_WORD_JOINS = Object.freeze({
    '8:6':    { words: 12, at: 4 }, // tajweed: بَعْدَ مَا   (uthmani: بَعْدَمَا)
    '20:94':  { words: 19, at: 2 }, // simple:  يَا ابْنَ أُمَّ (uthmani: يَبْنَؤُمَّ)
    '37:130': { words: 4,  at: 3 }, // all:     إِلْ يَاسِينَ
    '72:16':  { words: 8,  at: 1 }  // simple:  وَأَنْ لَوِ   (uthmani: وَأَلَّوِ)
});

const joinKnownWordPairs = (words, verseKey) => {
    const join = VERSE_WORD_JOINS[verseKey];
    if (!join || words.length !== join.words) return words;
    const first = words[join.at - 1];
    const second = words[join.at];
    const merged = { ...first, tokens: [...first.tokens, plainToken(' '), ...second.tokens] };
    return [...words.slice(0, join.at - 1), merged, ...words.slice(join.at + 1)]
        .map((word, idx) => ({ ...word, wordIndex: idx + 1 }));
};

/**
 * Splits a verse into 1-based words cleanly for BOTH plain Arabic (simple/uthmani)
 * and Tajweed-annotated Arabic, preserving Tajweed tokens within each word.
 * - Leading Rub el Hizb / waqf markers (e.g. `۞`) attach to Word #1.
 * - Trailing standalone Quranic pause/waqf signs attach to the preceding word.
 * - Standalone Imla'i vocative prefixes (`يَا`, `وَيَا`, `هَا`) attach to the following
 *   word so `quran-simple` matches Quran.com v4 Uthmani word indices (99.95% 1:1 across 6,236 ayahs).
 * Returns: Array<{ wordIndex: number (1-based), tokens: Array<{ text, code, className, label }> }>
 */
export function splitVerseIntoWords(text, { isTajweed = false, verseKey = '' } = {}) {
    const tokens = isTajweed
        ? parseTajweedTokens(text)
        : [{ text: String(text || ''), code: null, className: '', label: '' }];

    const words = [];
    let currentWordTokens = [];
    let pendingPrefixTokens = [];

    const pushCurrentWord = () => {
        if (currentWordTokens.length === 0) return;
        const combined = currentWordTokens.map(t => t.text).join('');
        if (STANDALONE_WAQF_MARK_RE.test(combined)) {
            if (words.length > 0 && pendingPrefixTokens.length === 0) {
                words[words.length - 1].tokens.push({ text: ' ', code: null, className: '', label: '' }, ...currentWordTokens);
            } else {
                if (pendingPrefixTokens.length > 0) pendingPrefixTokens.push({ text: ' ', code: null, className: '', label: '' });
                pendingPrefixTokens.push(...currentWordTokens);
            }
            currentWordTokens = [];
            return;
        }
        const bare = stripHarakat(combined);
        if (ATTACH_NEXT_PREFIX_RE.test(bare)) {
            if (pendingPrefixTokens.length > 0) pendingPrefixTokens.push({ text: ' ', code: null, className: '', label: '' });
            pendingPrefixTokens.push(...currentWordTokens);
            currentWordTokens = [];
            return;
        }
        const mergedTokens = pendingPrefixTokens.length > 0
            ? [...pendingPrefixTokens, { text: ' ', code: null, className: '', label: '' }, ...currentWordTokens]
            : currentWordTokens;
        pendingPrefixTokens = [];
        words.push({ wordIndex: words.length + 1, tokens: mergedTokens });
        currentWordTokens = [];
    };

    for (const tok of tokens) {
        const parts = tok.text.split(/(\s+)/);
        for (const part of parts) {
            if (!part) continue;
            if (/^\s+$/.test(part)) {
                pushCurrentWord();
            } else {
                currentWordTokens.push({ ...tok, text: part });
            }
        }
    }
    pushCurrentWord();

    // If a verse somehow ended with a buffered prefix/marker, attach cleanly so no glyphs are dropped
    if (pendingPrefixTokens.length > 0) {
        if (words.length > 0) {
            words[words.length - 1].tokens.push({ text: ' ', code: null, className: '', label: '' }, ...pendingPrefixTokens);
        } else {
            words.push({ wordIndex: 1, tokens: pendingPrefixTokens });
        }
    }
    return joinKnownWordPairs(words, verseKey);
}

/**
 * Finds the active 1-based word index for the given audio currentTime (in seconds)
 * from a verse's word segments array: Array<[wordIndex, startSec, endSec]>.
 * Uses exact [startSec, endSec) bounds (zero early-jump / overlap jitter) while
 * bridging tiny <=80ms inter-word micro-gaps smoothly.
 */
export function findActiveWordIndex(wordSegments, currentTimeSec) {
    if (!Array.isArray(wordSegments) || wordSegments.length === 0) return null;
    if (!Number.isFinite(currentTimeSec)) return null;

    // Binary search for the rightmost segment with startSec <= currentTimeSec
    let lo = 0;
    let hi = wordSegments.length - 1;
    let candidate = -1;
    while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (wordSegments[mid][1] <= currentTimeSec) {
            candidate = mid;
            lo = mid + 1;
        } else {
            hi = mid - 1;
        }
    }

    if (candidate === -1) return null;

    const [wordIdx, , endSec] = wordSegments[candidate];
    if (currentTimeSec < endSec) return wordIdx;

    // If we are inside a tiny <=80ms micro-gap before the next word starts, keep current word highlighted cleanly
    const nextSeg = wordSegments[candidate + 1];
    if (nextSeg && nextSeg[1] - endSec <= 0.08 && currentTimeSec < nextSeg[1]) {
        return wordIdx;
    }
    // Tiny 30ms tail grace only on the very last segment
    if (!nextSeg && currentTimeSec <= endSec + 0.03) {
        return wordIdx;
    }
    return null;
}

/**
 * Converts Western digits (123) to Eastern Arabic-Indic numerals (١٢٣) for Mushaf Reading Mode rosettes.
 */
export function toArabicDigits(num) {
    const map = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
    return String(num ?? '').replace(/\d/g, d => map[Number(d)]);
}
