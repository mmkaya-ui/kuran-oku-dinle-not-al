import { describe, expect, it } from 'vitest';
import {
    globalAyahToCoords,
    hydrateFromCurrent,
    mergePlaylistLists,
    playlistsSignature,
    toLightPlaylists
} from '../../src/quran/playlistsSync.js';

const list = (id, name, ...numbers) => ({ id, name, items: numbers.map(number => ({ number })) });
const light = (...lists) => toLightPlaylists(lists);
const shape = (lists) => lists.map(p => [p.id, p.name, p.items.map(i => i.number)]);

describe('playlists: two open tabs never erase each other', () => {
    it('keeps the lists both tabs added', () => {
        const base = light(list(1, 'A', 1));
        const merged = mergePlaylistLists(base, light(list(1, 'A', 1), list(2, 'Bu sekme', 2)), light(list(1, 'A', 1), list(3, 'Diğer sekme', 3)));
        expect(shape(merged)).toEqual([[1, 'A', [1]], [2, 'Bu sekme', [2]], [3, 'Diğer sekme', [3]]]);
    });

    it('keeps verses added to the same list in both tabs, and drops what either removed', () => {
        const merged = mergePlaylistLists(
            light(list(1, 'A', 1, 2, 3)),
            light(list(1, 'A', 1, 3, 10)),  // removed 2, added 10
            light(list(1, 'A', 1, 2, 20))   // removed 3, added 20
        );
        expect(shape(merged)).toEqual([[1, 'A', [1, 10, 20]]]);
    });

    it('deletes a list everywhere, unless the other tab has just changed it', () => {
        const base = light(list(1, 'A', 1), list(2, 'B', 2));
        // deleted in the other tab, untouched here
        expect(shape(mergePlaylistLists(base, base, light(list(1, 'A', 1))))).toEqual([[1, 'A', [1]]]);
        // deleted here, untouched there
        expect(shape(mergePlaylistLists(base, light(list(1, 'A', 1)), base))).toEqual([[1, 'A', [1]]]);
        // deleted there, but changed here: the work is not lost
        expect(shape(mergePlaylistLists(base, light(list(1, 'A', 1), list(2, 'B', 2, 5)), light(list(1, 'A', 1)))))
            .toEqual([[1, 'A', [1]], [2, 'B', [2, 5]]]);
    });

    it('takes over a rename and a new order made in the other tab', () => {
        const base = light(list(1, 'A', 1, 2, 3));
        expect(shape(mergePlaylistLists(base, base, light(list(1, 'Yeni ad', 3, 2, 1))))).toEqual([[1, 'Yeni ad', [3, 2, 1]]]);
        expect(shape(mergePlaylistLists(base, light(list(1, 'Benim adım', 1, 2, 3)), base))).toEqual([[1, 'Benim adım', [1, 2, 3]]]);
    });

    it('survives damaged stored data and keeps loaded verse texts', () => {
        expect(toLightPlaylists(null)).toEqual([]);
        const cleaned = toLightPlaylists([null, { name: 'kimliksiz' }, { id: 5, name: '', items: [null, { number: 0 }, { number: 9999 }, { number: 8 }] }]);
        expect(shape(cleaned)).toEqual([[5, 'Liste', [8]]]);
        const hydrated = hydrateFromCurrent(light(list(1, 'A', 1, 8)), [{ id: 9, items: [{ number: 8, text: 'metin' }] }]);
        expect(hydrated[0].items[1].text).toBe('metin');
        expect(hydrated[0].items[0].isPartial).toBe(true);
        expect(playlistsSignature(light(list(1, 'A', 1)))).toBe(playlistsSignature(light({ ...list(1, 'A', 1), extra: true })));
    });

    it('maps verse numbers to surah and verse', () => {
        expect(globalAyahToCoords(1)).toEqual({ surahNumber: 1, numberInSurah: 1 });
        expect(globalAyahToCoords(8)).toEqual({ surahNumber: 2, numberInSurah: 1 });
        expect(globalAyahToCoords(6236)).toEqual({ surahNumber: 114, numberInSurah: 6 });
        expect(globalAyahToCoords(6237)).toBeNull();
        expect(globalAyahToCoords('x')).toBeNull();
    });
});
