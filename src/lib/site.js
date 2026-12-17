/** The one main address of the app. Shared links, pictures and QR codes always use it. */
export const SITE_HOST = 'kurantalebesi.org';
export const SITE_URL = `https://${SITE_HOST}`;

/** Addresses the app had before: notes saved there are offered to be moved to the main address. */
const OLD_HOSTS = new Set(['kurantalebesi.com', 'www.kurantalebesi.com', `www.${SITE_HOST}`]);
export const isOldAddress = (host = window.location.hostname) => OLD_HOSTS.has(host);
export const isKnownAddress = (origin) => origin === SITE_URL || [...OLD_HOSTS].some(host => origin === `https://${host}`);

/** Opens the verse in the app; chat apps show a preview card for it (see api/ayet.js). */
export const verseLink = (surahNumber, ayahNumber) => `${SITE_URL}/a/${Number(surahNumber)}/${Number(ayahNumber)}`;
export const withoutProtocol = (url) => String(url).replace(/^https?:\/\//, '');
