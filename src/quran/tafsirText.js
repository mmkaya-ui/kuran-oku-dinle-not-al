/**
 * Picks the Diyanet "Kur'an Yolu" commentary of one verse from a surah file.
 * A few verses are explained together with the verse before them; if a verse has no text of its own
 * (or the file holds a database leftover such as "\\N"), the group's text is used instead of showing nonsense.
 */
const plainText = (html) => String(html ?? '')
    .replace(/<[^>]*>/g, '')
    .replace(/&nbsp;/g, ' ')
    .trim();

export const isUsableTafsir = (html) => {
    const text = plainText(html);
    return text.length > 3 && !/^(?:\\+N|null|undefined)$/i.test(text);
};

export function pickTafsirHtml(surahJson, ayahNumber) {
    if (!surahJson || typeof surahJson !== 'object') return null;
    for (let n = Number(ayahNumber); n >= 1; n--) {
        if (isUsableTafsir(surahJson[n])) {
            return { html: String(surahJson[n]), fromAyah: n };
        }
    }
    return null;
}
