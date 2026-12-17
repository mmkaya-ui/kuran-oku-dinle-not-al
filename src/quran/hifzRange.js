/**
 * Turns what the user typed in the "start / end verse" boxes into a range that is always playable.
 * The boxes hold free text while typing ("", "2", "25"), so nothing is corrected under the user's fingers.
 */
const toAyahNumber = (text, max) => {
    const digits = String(text ?? '').trim();
    if (!/^\d+$/.test(digits)) return null;
    return Math.min(max, Math.max(1, parseInt(digits, 10)));
};

export function resolveHifzRange(startText, endText, maxAyah) {
    const max = Math.max(1, Math.floor(Number(maxAyah)) || 1);
    const start = toAyahNumber(startText, max) ?? 1;
    const end = toAyahNumber(endText, max) ?? start;
    // "10 to 5" is read as "5 to 10"
    return start <= end ? { start, end } : { start: end, end: start };
}

/** Corrects one box after the user leaves it; an empty box stays empty. */
export function tidyHifzInput(text, maxAyah) {
    const n = toAyahNumber(text, Math.max(1, Math.floor(Number(maxAyah)) || 1));
    return n === null ? '' : String(n);
}
