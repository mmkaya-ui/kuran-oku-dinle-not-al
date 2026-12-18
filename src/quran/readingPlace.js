import { ensurePlaceKey } from '../lib/placeKey.js';
import { scrollMainTo } from './scrollUtils.js';

const places = new Map(); // key of the history entry -> { surahNumber, number, offset }
const MAX_PLACES = 60;
const mainScroll = () => document.getElementById('main-scroll');
const offsetIn = (main, el) => Math.round(el.getBoundingClientRect().top - main.getBoundingClientRect().top);

const GESTURES = ['touchstart', 'wheel', 'pointerdown', 'keydown', 'click'];

/**
 * Calls back at the first sign that the reader takes over, on the text or (anywhere) also on the tabs and menus.
 * Returns the function that stops waiting for it.
 */
export function onFirstGesture(callback, { anywhere = false } = {}) {
    const place = anywhere ? document : mainScroll();
    const options = { capture: true, passive: true }; // in this phase the press that led here is not heard any more
    const stop = () => GESTURES.forEach(ev => place?.removeEventListener(ev, onGesture, options));
    const onGesture = () => { stop(); callback(); };
    GESTURES.forEach(ev => place?.addEventListener(ev, onGesture, options));
    return stop;
}

/** The verse at the top of the screen and how far from the top it stands; null when no verse is shown. */
export function topCard() {
    const main = mainScroll();
    const card = main && [...main.querySelectorAll('[id^="ayah-"]')]
        .find(el => el.offsetParent && offsetIn(main, el) + el.getBoundingClientRect().height > 120);
    return card ? { number: Number(card.id.slice('ayah-'.length)), offset: offsetIn(main, card) } : null;
}

/**
 * Puts a verse back where it stood. Looks again a few times, because a smooth scroll that was still under way carries
 * on for a moment and cards above may still grow; a touch ends it at once. Returns the function that ends it.
 */
export function holdCard({ number, offset }, findCard) {
    const main = mainScroll();
    if (!main) return () => {};
    let timer = null;
    let looks = 0;
    const stop = () => {
        clearTimeout(timer);
        looks = Infinity;
        stopWaiting();
    };
    const stopWaiting = onFirstGesture(stop, { anywhere: true });
    const look = () => {
        const card = looks < 6 ? findCard(number) : null;
        if (!card) { stop(); return; }
        looks++;
        scrollMainTo(main.scrollTop + offsetIn(main, card) - offset, { behavior: 'auto', guardMs: 450 });
        timer = setTimeout(look, 120);
    };
    look();
    return stop;
}

/** Remembers the place in the open surah for the history entry that is open now. */
export function rememberReadingPlace(ayahs) {
    const surahNumber = Number(ayahs?.[0]?.surahNumber);
    const card = surahNumber ? topCard() : null;
    if (!card || !ayahs.some(a => a.number === card.number)) return;
    const key = ensurePlaceKey();
    if (!key) return;
    places.delete(key);
    places.set(key, { surahNumber, ...card });
    if (places.size > MAX_PLACES) places.delete(places.keys().next().value);
}

export const readingPlaceOf = (state) => (state?.placeKey ? places.get(state.placeKey) || null : null);
