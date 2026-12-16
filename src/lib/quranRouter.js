/**
 * Standalone Quran Router & Unified Overlay Registry
 * - Manages mobile hardware Back-button closure order via `window.__overlayRegistry`
 * - Parses deep-link hashes (#quran, #quran/notes, #quran/playlists, #quran/<surah>[/<ayah>])
 * - Syncs browser `popstate` and `hashchange` with `window.dispatchQuranNavigation`
 */

let initialized = false;

export function parseQuranHash(hashStr = (typeof window !== 'undefined' ? window.location.hash : '')) {
    const hash = String(hashStr || '');
    if (!hash.startsWith('#quran')) return null;

    const path = hash.replace(/^#quran\/?/, '').replace(/\/+$/, '');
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
                history.pushState({ ...(history.state || {}), __overlayId: id }, '', window.location.href);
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

    let _popstateJustFired = false;
    window.addEventListener('popstate', (event) => {
        if (window.__overlayRegistry?.consumePopstate()) {
            return;
        }

        _popstateJustFired = true;
        setTimeout(() => { _popstateJustFired = false; }, 50);

        const state = event.state;
        const route = parseQuranHash();

        if ((state && state.quran) || route) {
            if (window.dispatchQuranNavigation) {
                const target = (state && state.quran)
                    ? { ...state, ...(route || {}), fromHistory: true }
                    : { quran: true, ...route, fromHistory: true };
                window.dispatchQuranNavigation(target);
            }
        } else {
            window.dispatchQuranNavigation?.({ quran: true, view: 'reader', fromHistory: true });
        }
    });

    window.addEventListener('hashchange', () => {
        if (_popstateJustFired) return;
        const route = parseQuranHash();
        window.dispatchQuranNavigation?.({
            quran: true,
            ...(route || { view: 'reader' }),
            fromHistory: true
        });
    });
}

// Auto-initialize on module load before static React imports mount
if (typeof window !== 'undefined') {
    initQuranRouter();
}
