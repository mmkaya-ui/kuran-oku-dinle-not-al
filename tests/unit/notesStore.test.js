import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ayah = { surahNumber: 2, numberInSurah: 255, surahName: 'Bakara', number: 262 };
const KEY = 'quran_note_2_255';

describe('notes are never lost silently', () => {
    let disk;
    let failWrites;
    let store;

    beforeEach(async () => {
        vi.resetModules();
        disk = new Map();
        failWrites = false;
        vi.doMock('../../src/lib/storage.js', () => ({
            migrateFromLocalStorage: async () => { // one note after the other is moved in from a very old version
                for (let i = 1; i <= 3; i++) {
                    await new Promise(r => setTimeout(r, 5));
                    disk.set(`quran_note_112_${i}`, { text: `eski ${i}` });
                }
            },
            notes: {
                getAll: async () => [...disk].map(([key, value]) => ({ key, value })),
                set: async (k, v) => { if (failWrites) throw new DOMException('full', 'QuotaExceededError'); disk.set(k, v); },
                remove: async (k) => { if (failWrites) throw new Error('db'); disk.delete(k); }
            }
        }));
        vi.spyOn(console, 'error').mockImplementation(() => {});
        store = await import('../../src/quran/notesStore.js');
        await store.ensureNotesLoaded();
    });
    afterEach(() => { vi.doUnmock('../../src/lib/storage.js'); vi.restoreAllMocks(); });

    it('waits for the notes of a very old version, so none of them stays unseen', async () => {
        const all = await store.ensureNotesLoaded();
        expect([1, 2, 3].map(i => all.get(`quran_note_112_${i}`)?.text)).toEqual(['eski 1', 'eski 2', 'eski 3']);
    });

    it('warns when a note cannot be stored, keeps it, and stores it on the next chance', async () => {
        const warned = vi.fn();
        window.addEventListener(store.NOTE_SAVE_FAILED_EVENT, warned);
        failWrites = true;
        expect(await store.saveAyahNote(ayah, 'önemli not', { immediate: true })).toBe(false);
        expect(warned).toHaveBeenCalledTimes(1);
        expect(store.hasUnsavedNotes()).toBe(true);

        const leaving = new Event('beforeunload', { cancelable: true });
        window.dispatchEvent(leaving);
        expect(leaving.defaultPrevented).toBe(true); // the browser asks before closing the page

        failWrites = false;
        await store.flushPendingNotes();
        expect(store.hasUnsavedNotes()).toBe(false);
        expect(disk.get(KEY).text).toBe('önemli not');
        window.removeEventListener(store.NOTE_SAVE_FAILED_EVENT, warned);
    });

    it('a deleted note can be brought back, but never over a newer one', async () => {
        await store.saveAyahNote(ayah, 'eski', { immediate: true });
        const { removed, saved } = store.deleteAyahNoteByKey(KEY);
        expect(await saved).toBe(true);
        expect(disk.has(KEY)).toBe(false);
        expect(await store.restoreAyahNote(KEY, removed)).toBe('saved');
        expect(disk.get(KEY).text).toBe('eski');

        const again = store.deleteAyahNoteByKey(KEY);
        await store.saveAyahNote(ayah, 'yeni', { immediate: true });
        expect(await store.restoreAyahNote(KEY, again.removed)).toBe('exists');
        expect(disk.get(KEY).text).toBe('yeni');
    });

    it('a note deleted while its delayed save was waiting does not come back', async () => {
        vi.useFakeTimers();
        store.saveAyahNote(ayah, 'yazılıyor');
        await store.deleteAyahNoteByKey(KEY).saved;
        await vi.advanceTimersByTimeAsync(1000);
        vi.useRealTimers();
        expect(disk.has(KEY)).toBe(false);
    });
});
