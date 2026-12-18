/**
 * Every entry of the browser's history gets a short key of its own, so the app can remember what belongs to it:
 * where the reader was in a surah, which search results were open. The key survives in the copies that overlays make
 * of an entry (menus, search results); what is remembered lives in memory only and is gone with the page.
 */
let count = 0;

export function ensurePlaceKey() {
    try {
        if (history.state?.placeKey) return history.state.placeKey;
        const placeKey = `${Date.now().toString(36)}-${++count}`;
        history.replaceState({ ...(history.state || {}), placeKey }, '', window.location.href);
        return placeKey;
    } catch {
        return null;
    }
}
