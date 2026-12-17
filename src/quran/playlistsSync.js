/**
 * Pure helpers that merge playlist changes made in different tabs, so no tab can overwrite another's lists.
 *   base   = what this tab last knew to be saved
 *   local  = what this tab has now
 *   remote = what is really saved right now (maybe changed by another tab)
 */
import { AYAH_COUNTS } from '../lib/surahParser.js';

export const globalAyahToCoords = (globalNum) => {
    const target = Number(globalNum);
    if (!Number.isInteger(target) || target < 1 || target > 6236) return null;
    let remaining = target;
    for (let i = 0; i < AYAH_COUNTS.length; i++) {
        if (remaining <= AYAH_COUNTS[i]) return { surahNumber: i + 1, numberInSurah: remaining };
        remaining -= AYAH_COUNTS[i];
    }
    return null;
};

/** Storage form: only coordinates (the verse text is loaded again when the list is opened). */
export const toLightPlaylists = (playlists) => (Array.isArray(playlists) ? playlists : [])
    .filter(p => p && typeof p === 'object' && p.id !== undefined && p.id !== null)
    .map(p => ({
        ...p,
        name: typeof p.name === 'string' && p.name.trim() ? p.name : 'Liste',
        items: (Array.isArray(p.items) ? p.items : []).map(item => {
            const coords = globalAyahToCoords(item?.number);
            return coords ? { number: Number(item.number), ...coords, isPartial: true } : null;
        }).filter(Boolean)
    }));

const itemKey = (items) => items.map(i => i.number).join(',');
export const playlistsSignature = (light) => JSON.stringify(light.map(p => [String(p.id), p.name, itemKey(p.items)]));

const mergeItems = (base, local, remote) => {
    const baseKey = itemKey(base);
    const localKey = itemKey(local);
    const remoteKey = itemKey(remote);
    if (localKey === remoteKey || remoteKey === baseKey) return local;
    if (localKey === baseKey) return remote;
    // Both sides changed: keep our order, add what they added, drop what they removed
    const baseNums = new Set(base.map(i => i.number));
    const remoteNums = new Set(remote.map(i => i.number));
    const localNums = new Set(local.map(i => i.number));
    return [
        ...local.filter(i => remoteNums.has(i.number) || !baseNums.has(i.number)),
        ...remote.filter(i => !localNums.has(i.number) && !baseNums.has(i.number))
    ];
};

export const mergePlaylistLists = (base, local, remote) => {
    const index = (list) => new Map(list.map(p => [String(p.id), p]));
    const baseById = index(base);
    const localById = index(local);
    const remoteById = index(remote);
    const result = [];

    for (const mine of local) {
        const id = String(mine.id);
        const known = baseById.get(id);
        const theirs = remoteById.get(id);
        if (!theirs) {
            const changedHere = !known || known.name !== mine.name || itemKey(known.items) !== itemKey(mine.items);
            // Deleted in another tab: drop it too, unless this tab created or changed it
            if (changedHere) result.push(mine);
            continue;
        }
        const baseItems = known ? known.items : [];
        result.push({
            ...mine,
            name: known && mine.name === known.name ? theirs.name : mine.name,
            items: known ? mergeItems(baseItems, mine.items, theirs.items) : mergeItems([], mine.items, theirs.items)
        });
    }
    for (const theirs of remote) {
        const id = String(theirs.id);
        if (localById.has(id)) continue;
        // Not here and not known before -> added in another tab; known before -> deleted in this tab
        if (!baseById.has(id)) result.push(theirs);
    }
    return result;
};

/** Puts already loaded verse texts back onto a merged (storage form) list. */
export const hydrateFromCurrent = (merged, current) => {
    const loaded = new Map();
    (current || []).forEach(p => (p.items || []).forEach(item => {
        if (item && !item.isPartial) loaded.set(Number(item.number), item);
    }));
    return merged.map(p => ({ ...p, items: p.items.map(item => loaded.get(Number(item.number)) || item) }));
};
