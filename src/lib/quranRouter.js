/**
 * Standalone Quran Router & Unified Overlay Registry
 * - Manages mobile hardware Back-button closure order via `window.__overlayRegistry`
 * - Parses deep-link hashes (#quran, #quran/notes, #quran/playlists, #quran/<surah>[/<ayah>])
 *   and the ones behind the icon shortcuts (#quran/devam = last read verse, #quran/ara = search box)
 * - Syncs browser `popstate` and `hashchange` with `window.dispatchQuranNavigation`
 */

import { ensurePlaceKey } from './placeKey.js';

let initialized = false;

export const FOCUS_SEARCH_EVENT = 'quran_focus_search';

/** The verse marked "Son Okunan"; the plain reader when there is none. */
function lastReadRoute() {
    try {
        const saved = JSON.parse(localStorage.getItem('quran_bookmark') || 'null');
        const surahNumber = Number(saved?.surahNumber);
        const ayahNumber = Number(saved?.numberInSurah);
        if (surahNumber >= 1 && surahNumber <= 114 && ayahNumber >= 1) return { view: 'reader', surahNumber, ayahNumber };
    } catch {}
    return { view: 'reader' };
}

export function parseQuranHash(hashStr = (typeof window !== 'undefined' ? window.location.hash : '')) {
    const hash = String(hashStr || '');
    if (!hash.startsWith('#quran')) return null;

    const path = hash.replace(/^#quran\/?/, '').replace(/\/+$/, '');
    if (path === 'devam') return lastReadRoute();
    if (path === 'ara') return { view: 'reader', focusSearch: true };
    if (path === 'notes') return { view: 'my_notes' };
    if (path === 'playlists') return { view: 'playlists_list' };
    if (!path) return { view: 'reader' };

    const parts = path.split('/');
    const surahNum = parseInt(parts[0], 10);
    const parsedAyah = parts[1] ? parseInt(parts[1], 10) : NaN;
    const ayahNum = Number.isInteger(parsedAyah) && parsedAyah >= 1 ? parsedAyah : null;
    if (Number.isInteger(surahNum) && surahNum >= 1 && surahNum <= 114) {
        return { view: 'reader', surahNumber: surahNum, ayahNumber: ayahNum };
    }
    return { view: 'reader' };
}

export function initQuranRouter() {
    if (initialized || typeof window === 'undefined') return;
    initialized = true;

    const overlayStack = [];
    let ignoreOverlayPopCount = 0;
    let ignorePopResetTimer = null;
    let replaceNextHistoryNav = false;

    const cleanOverlayStateInPlace = (id) => {
        try {
            if (history.state?.__overlayId === id) {
                const cleaned = { ...history.state };
                delete cleaned.__overlayId;
                history.replaceState(Object.keys(cleaned).length ? cleaned : null, '', window.location.href);
            }
        } catch {}
    };

    window.__overlayRegistry = {
        push(id, closeFn) {
            if (!id || typeof closeFn !== 'function') return;
            const existingIdx = overlayStack.findIndex(e => e.id === id);
            if (existingIdx !== -1) {
                overlayStack[existingIdx].closeFn = closeFn;
                return;
            }
            let pushedHistory = false;
            try {
                // Reached with Back, its entry is the one open now (see leaveOpen)
                if (history.state?.__overlayId !== id) {
                    ensurePlaceKey();
                    history.pushState({ ...(history.state || {}), __overlayId: id }, '', window.location.href);
                }
                pushedHistory = true;
            } catch {}
            overlayStack.push({ id, closeFn, pushedHistory });
        },
        pop(id, { fromPopstate = false, skipHistoryBack = false } = {}) {
            const idx = overlayStack.findIndex(e => e.id === id);
            if (idx === -1) return false;
            const [entry] = overlayStack.splice(idx, 1);
            if (fromPopstate || !entry.pushedHistory) return true;
            if (skipHistoryBack) {
                cleanOverlayStateInPlace(id);
            } else {
                try {
                    if (history.state?.__overlayId === id) {
                        ignoreOverlayPopCount++;
                        clearTimeout(ignorePopResetTimer);
                        ignorePopResetTimer = setTimeout(() => { ignoreOverlayPopCount = 0; }, 500);
                        history.back();
                    }
                } catch {}
            }
            return true;
        },
        /** Something is opened on top of it: its entry stays in the history, and Back returns to it. */
        leaveOpen(id) {
            const idx = overlayStack.findIndex(e => e.id === id);
            if (idx === -1 || idx !== overlayStack.length - 1) return false;
            if (!overlayStack[idx].pushedHistory || history.state?.__overlayId !== id) return false;
            overlayStack.splice(idx, 1);
            return true;
        },
        consumeForNavigation(id) {
            const idx = overlayStack.findIndex(e => e.id === id);
            if (idx === -1) return false;
            const [entry] = overlayStack.splice(idx, 1);
            if (entry.pushedHistory && history.state?.__overlayId === id) {
                cleanOverlayStateInPlace(id);
                replaceNextHistoryNav = true;
            }
            return true;
        },
        consumeReplaceNavigation() {
            if (!replaceNextHistoryNav) return false;
            replaceNextHistoryNav = false;
            return true;
        },
        consumePopstate() {
            if (ignoreOverlayPopCount > 0) {
                ignoreOverlayPopCount--;
                if (ignoreOverlayPopCount === 0) clearTimeout(ignorePopResetTimer);
                return true;
            }
            if (overlayStack.length > 0) {
                const top = overlayStack.pop();
                try { top.closeFn(); } catch {}
                return true;
            }
            return false;
        },
        clearAll({ skipHistoryBack = true } = {}) {
            while (overlayStack.length > 0) {
                const entry = overlayStack.pop();
                try { entry.closeFn(); } catch {}
                if (skipHistoryBack && entry.pushedHistory) {
                    cleanOverlayStateInPlace(entry.id);
                }
            }
        }
    };

    const initialRoute = parseQuranHash();
    if (initialRoute) {
        window.__pendingQuranRoute = initialRoute;
    }

    // Every change of the address is reported twice: first "popstate", then "hashchange", on a slow phone long after it.
    // The second one is only for an address that the first has not dealt with
    let handledHash = null;
    window.addEventListener('popstate', (event) => {
        handledHash = window.location.hash;
        if (window.__overlayRegistry?.consumePopstate()) {
            return;
        }

        const state = event.state;
        const route = parseQuranHash();

        if ((state && state.quran) || route) {
            if (window.dispatchQuranNavigation) {
                const target = { ...state, quran: true, ...route, fromHistory: true };
                // The address is the same for "all lists" and "one open list"; only the saved state knows which
                if (state?.quran && state.view === 'playlist_view' && route?.view === 'playlists_list') {
                    target.view = 'playlist_view';
                }
                window.dispatchQuranNavigation(target);
                if (route?.focusSearch) window.dispatchEvent(new Event(FOCUS_SEARCH_EVENT));
            }
        } else {
            window.dispatchQuranNavigation?.({ ...state, quran: true, view: 'reader', fromHistory: true });
        }
    });

    window.addEventListener('hashchange', () => {
        if (window.location.hash === handledHash) return;
        const route = parseQuranHash();
        window.dispatchQuranNavigation?.({
            quran: true,
            ...(route || { view: 'reader' }),
            fromHistory: true
        });
        if (route?.focusSearch) window.dispatchEvent(new Event(FOCUS_SEARCH_EVENT));
    });
}

// Auto-initialize on module load before static React imports mount
if (typeof window !== 'undefined') {
    initQuranRouter();
}
