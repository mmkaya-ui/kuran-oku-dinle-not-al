/** Shared by api/ayet.js and api/kart.js. (Files that start with "_" are not web addresses of their own.) */
import { AYAH_COUNTS } from '../src/lib/surahParser.js';
import { DEFAULT_MEAL, DEFAULT_THEME } from '../src/lib/site.js';
import { TRANSLATIONS_META } from '../src/quran/constants.js';
import { SHARE_CARD_THEMES } from '../src/quran/shareCardGenerator.js';

/** { surah, ayah, renk, meal } from the address; null when there is no such verse. Unknown choices become the usual ones. */
export function readRequest(query) {
    const surah = Number(query?.sure);
    const ayah = Number(query?.ayet);
    if (!Number.isInteger(surah) || !Number.isInteger(ayah) || !(ayah >= 1 && ayah <= (AYAH_COUNTS[surah - 1] || 0))) return null;
    return {
        surah,
        ayah,
        renk: typeof query.renk === 'string' && Object.hasOwn(SHARE_CARD_THEMES, query.renk) ? query.renk : DEFAULT_THEME,
        meal: TRANSLATIONS_META.some(t => t.key === query.meal) ? query.meal : DEFAULT_MEAL
    };
}

export const mealName = (key) => `${TRANSLATIONS_META.find(t => t.key === key).label} Meali`;

/** The verse from our own text files: { arabic, meal }, or null when the file cannot be read. */
export async function readVerse(host, { surah, ayah, meal }) {
    if (!/^[a-z0-9.-]+$/i.test(host || '')) return null;
    try {
        const res = await fetch(`https://${host}/data/kuran/${surah}.json`, { signal: AbortSignal.timeout(3000) });
        if (!res.ok || !/json/.test(res.headers.get('content-type') || '')) return null;
        const texts = (await res.json())?.t;
        const arabic = texts?.text?.[ayah - 1];
        const mealText = texts?.[meal]?.[ayah - 1];
        return arabic && mealText ? { arabic, meal: mealText } : null;
    } catch {
        return null;
    }
}
