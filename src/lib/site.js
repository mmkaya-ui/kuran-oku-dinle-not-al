/** The one main address of the app. Shared links and pictures always use it. */
export const SITE_HOST = 'kurantalebesi.org';
export const SITE_URL = `https://${SITE_HOST}`;

/** Addresses the app had before: notes saved there are offered to be moved to the main address. */
const OLD_HOSTS = new Set(['kurantalebesi.com', 'www.kurantalebesi.com', `www.${SITE_HOST}`]);
export const isOldAddress = (host = window.location.hostname) => OLD_HOSTS.has(host);
export const isKnownAddress = (origin) => origin === SITE_URL || [...OLD_HOSTS].some(host => origin === `https://${host}`);

export const DEFAULT_THEME = 'emerald';
export const DEFAULT_MEAL = 'diyanet';

/** "?renk=ocean&meal=yazir": colour and translation of the preview picture; empty for the usual ones. */
export function previewChoices({ renk = DEFAULT_THEME, meal = DEFAULT_MEAL } = {}) {
    const query = new URLSearchParams();
    if (renk !== DEFAULT_THEME) query.set('renk', renk);
    if (meal !== DEFAULT_MEAL) query.set('meal', meal);
    return query.toString();
}

/** Opens the verse in the app; chat apps show a preview card for it (see api/ayet.js). */
export function verseLink(surahNumber, ayahNumber, choices) {
    const query = previewChoices(choices);
    return `${SITE_URL}/a/${Number(surahNumber)}/${Number(ayahNumber)}${query ? `?${query}` : ''}`;
}

/** The picture in that preview card: the verse itself (see api/kart.js). */
export function previewImage(surahNumber, ayahNumber, choices) {
    const query = previewChoices(choices);
    return `${SITE_URL}/api/kart?sure=${Number(surahNumber)}&ayet=${Number(ayahNumber)}${query ? `&${query}` : ''}`;
}

export const withoutProtocol = (url) => String(url).replace(/^https?:\/\//, '');
