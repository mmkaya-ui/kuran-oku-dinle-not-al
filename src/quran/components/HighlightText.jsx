import React from 'react';
import { normalizeText } from '../constants.js';

const DIACRITIC_OR_PUNCT_RE = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u0300-\u036F'’‘`´ʿʾʼʻ\-\u2010\u2011\u2012\u2013\u2014\u2015]/;
const SPACE_LIKE_RE = /[\s.,;:!?()[\]{}"“”«»…،؛؟]/;

const FAST_CHAR_MAP = Object.freeze({
    'İ': 'i', 'I': 'i', 'ı': 'i', 'î': 'i', 'Î': 'i', 'ī': 'i', 'Ī': 'i',
    'ş': 's', 'Ş': 's', 'ṣ': 's', 'Ṣ': 's', 'ğ': 'g', 'Ğ': 'g', 'ġ': 'g', 'Ġ': 'g',
    'ü': 'u', 'Ü': 'u', 'û': 'u', 'Û': 'u', 'ū': 'u', 'Ū': 'u',
    'ö': 'o', 'Ö': 'o', 'ç': 'c', 'Ç': 'c',
    'â': 'a', 'Â': 'a', 'ā': 'a', 'Ā': 'a',
    'ḥ': 'h', 'Ḥ': 'h', 'ḳ': 'k', 'Ḳ': 'k', 'ḍ': 'd', 'Ḍ': 'd', 'ṭ': 't', 'Ṭ': 't', 'ẓ': 'z', 'Ẓ': 'z', 'ẕ': 'z', 'Ẕ': 'z',
    'أ': 'ا', 'إ': 'ا', 'آ': 'ا', 'ٱ': 'ا',
    'ة': 'ه', 'ى': 'ي', 'ی': 'ي', 'ؤ': 'و', 'ئ': 'ي', 'ک': 'ك'
});

const mapSingleChar = (ch) => {
    const direct = FAST_CHAR_MAP[ch];
    if (direct) return direct;
    const code = ch.charCodeAt(0);
    if (code >= 65 && code <= 90) return String.fromCharCode(code + 32);
    if (code < 128) return ch;
    return normalizeText(ch);
};

/**
 * Build a normalized string alongside a map from every emitted normalized character
 * back to its original character index in `source`, enabling diacritic-insensitive
 * highlighting for both Turkish (ş/ğ/ü/ö/ç/ı/İ/â/î/û) and Arabic (harakat/alif).
 */
function buildNormalizedIndexMap(source) {
    let norm = '';
    const origStarts = [];
    const origEnds = [];
    let prevWasSpace = true;

    for (let i = 0; i < source.length; i++) {
        const ch = source[i];
        if (SPACE_LIKE_RE.test(ch)) {
            if (!prevWasSpace) {
                norm += ' ';
                origStarts.push(i);
                origEnds.push(i + 1);
                prevWasSpace = true;
            }
            continue;
        }
        if (DIACRITIC_OR_PUNCT_RE.test(ch)) {
            if (origEnds.length > 0 && /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0300-\u036F]/.test(ch)) {
                origEnds[origEnds.length - 1] = i + 1;
            }
            continue;
        }
        const mapped = mapSingleChar(ch);
        if (!mapped) continue;
        for (let k = 0; k < mapped.length; k++) {
            norm += mapped[k];
            origStarts.push(i);
            origEnds.push(i + 1);
        }
        prevWasSpace = false;
    }

    if (norm.endsWith(' ')) {
        norm = norm.slice(0, -1);
        origStarts.pop();
        origEnds.pop();
    }
    return { norm, origStarts, origEnds };
}

export function computeHighlightRanges(text, terms) {
    if (!text || !Array.isArray(terms) || terms.length === 0) return [];
    const cleanTerms = terms.map(t => normalizeText(t)).filter(t => t.length >= 2);
    if (cleanTerms.length === 0) return [];

    const { norm, origStarts, origEnds } = buildNormalizedIndexMap(text);
    if (!norm) return [];

    const rawRanges = [];
    for (const term of cleanTerms) {
        let from = 0;
        while (from <= norm.length - term.length) {
            const idx = norm.indexOf(term, from);
            if (idx === -1) break;
            const start = origStarts[idx];
            const end = origEnds[idx + term.length - 1];
            if (start !== undefined && end !== undefined && end > start) {
                rawRanges.push([start, end]);
            }
            from = idx + term.length;
        }
    }

    if (rawRanges.length === 0) return [];
    rawRanges.sort((a, b) => a[0] - b[0] || b[1] - a[1]);

    const merged = [rawRanges[0]];
    for (let i = 1; i < rawRanges.length; i++) {
        const last = merged[merged.length - 1];
        const cur = rawRanges[i];
        if (cur[0] <= last[1]) {
            if (cur[1] > last[1]) last[1] = cur[1];
        } else {
            merged.push(cur);
        }
    }
    return merged;
}

export function renderHighlightedText(text, terms, keyPrefix = 'hl') {
    if (!text) return '';
    const ranges = computeHighlightRanges(text, terms);
    if (ranges.length === 0) return text;

    const nodes = [];
    let cursor = 0;
    ranges.forEach(([start, end], idx) => {
        if (start > cursor) nodes.push(text.slice(cursor, start));
        nodes.push(
            <mark
                key={`${keyPrefix}_${idx}`}
                className="search-mark bg-amber-200/85 dark:bg-amber-500/35 text-inherit rounded px-0.5 font-medium"
            >
                {text.slice(start, end)}
            </mark>
        );
        cursor = end;
    });
    if (cursor < text.length) nodes.push(text.slice(cursor));
    return nodes;
}

const HighlightText = ({ text, terms }) => <>{renderHighlightedText(text, terms)}</>;

export default HighlightText;
