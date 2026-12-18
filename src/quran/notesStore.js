/**
 * Centralized Reactive Notes Store backed by IndexedDB (`dbNotes`).
 * Preserves the exact production schema (`quran_note_${surahNumber}_${numberInSurah}` ->
 * `{ text, surahNumber, numberInSurah, surahName, number, savedAt }`) while replacing
 * 300+ per-card `window` listeners and 300+ IndexedDB `get()` calls with ONE initial load,
 * O(1) synchronous lookups via `useSyncExternalStore`, debounced saves, and
 * `visibilitychange` / `pagehide` flush guarantees.
 */
import { useSyncExternalStore } from 'react';
import { migrateFromLocalStorage, notes as dbNotes } from '../lib/storage.js';
import { withTimeout } from '../lib/net.js';
import { publish, subscribeTabSync } from '../lib/tabSync.js';

let notesMap = new Map();       // Map<string, { text, surahNumber, numberInSurah, surahName, number, savedAt }>
let loaded = false;
let loadPromise = null;

const listeners = new Set();
const pendingSaves = new Map(); // Map<string, { payload: object|null, timer: number }>
const failedSaves = new Map();  // Map<string, object|null> — kept in memory and retried, never dropped silently
const writeVersions = new Map(); // Map<string, number> — a slow old write can never hide a newer one

export const NOTE_SAVE_FAILED_EVENT = 'quran_note_save_failed';
export const NOTES_LOAD_FAILED_EVENT = 'quran_notes_load_failed';
const notify = (name) => {
    try { if (typeof window !== 'undefined') window.dispatchEvent(new Event(name)); } catch {}
};

export const makeNoteKey = (surahNumber, numberInSurah) => `quran_note_${surahNumber}_${numberInSurah}`;

const extractNoteText = (saved) => {
    if (!saved) return '';
    if (typeof saved === 'object' && saved !== null) {
        return typeof saved.text === 'string' ? saved.text : '';
    }
    if (typeof saved === 'string') {
        try {
            const parsed = JSON.parse(saved);
            if (parsed && typeof parsed === 'object' && typeof parsed.text === 'string') return parsed.text;
        } catch {}
        return saved;
    }
    return '';
};

const normalizeStoredRecord = (key, saved) => {
    if (!saved) return null;
    const text = extractNoteText(saved);
    if (!text.trim()) return null;
    if (typeof saved === 'object' && saved !== null) {
        return { ...saved, text };
    }
    const parts = String(key).match(/^quran_note_(\d+)_(\d+)$/);
    return {
        text,
        surahNumber: parts ? Number(parts[1]) : undefined,
        numberInSurah: parts ? Number(parts[2]) : undefined,
        savedAt: 0
    };
};

const emitChange = () => {
    listeners.forEach((fn) => {
        try { fn(); } catch {}
    });
};

/** Resolves to true when the note is really on the device, false when it could not be saved. */
const persistKeyNow = async (key, payload) => {
    const version = (writeVersions.get(key) || 0) + 1;
    writeVersions.set(key, version);
    try {
        if (payload) await dbNotes.set(key, payload);
        else await dbNotes.remove(key);
        if (writeVersions.get(key) === version) failedSaves.delete(key);
        publish('note', { key, payload });
        return true;
    } catch (err) {
        console.error(`[NotesStore] Failed to persist note ${key}:`, err);
        if (writeVersions.get(key) === version) {
            failedSaves.set(key, payload);
            notify(NOTE_SAVE_FAILED_EVENT);
        }
        return false;
    }
};

export const hasUnsavedNotes = () => failedSaves.size > 0;

export const flushPendingNotes = () => {
    if (pendingSaves.size === 0 && failedSaves.size === 0) return Promise.resolve([]);
    const work = new Map(failedSaves);
    for (const [key, entry] of pendingSaves) {
        clearTimeout(entry.timer);
        work.set(key, entry.payload);
    }
    pendingSaves.clear();
    return Promise.all([...work].map(([key, payload]) => persistKeyNow(key, payload)));
};

// A note saved in another tab appears here too, unless this tab is in the middle of editing the same note
subscribeTabSync('note', (change) => {
    const key = change?.key;
    if (!key || !loaded || pendingSaves.has(key) || failedSaves.has(key)) return;
    const next = new Map(notesMap);
    const rec = change.payload ? normalizeStoredRecord(key, change.payload) : null;
    if (rec) next.set(key, rec);
    else next.delete(key);
    notesMap = next;
    emitChange();
});

if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') flushPendingNotes();
    });
}
if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', flushPendingNotes);
    // Last chance for the user: a note that could not be saved would be lost when the page closes
    window.addEventListener('beforeunload', (event) => {
        if (failedSaves.size === 0) return;
        event.preventDefault();
        event.returnValue = '';
    });
}

const LOAD_RETRY_MS = [800, 2500, 6000];
let loadAttempt = 0;

export const ensureNotesLoaded = () => {
    if (loaded) return Promise.resolve(notesMap);
    if (loadPromise) return loadPromise;
    // Notes of a very old version are moved into the database first, otherwise the ones still on their way stay unseen
    const readAll = migrateFromLocalStorage().catch(() => {}).then(() => dbNotes.getAll());
    loadPromise = withTimeout(readAll, 8000) // a hanging database is retried, then reported
        .then((all) => {
            const next = new Map();
            if (Array.isArray(all)) {
                for (const entry of all) {
                    if (!entry || !entry.key) continue;
                    const rec = normalizeStoredRecord(entry.key, entry.value);
                    if (rec) next.set(String(entry.key), rec);
                }
            } else if (all && typeof all === 'object') {
                for (const [k, v] of Object.entries(all)) {
                    const rec = normalizeStoredRecord(k, v);
                    if (rec) next.set(String(k), rec);
                }
            }
            const unsaved = new Map(failedSaves);
            for (const [k, entry] of pendingSaves.entries()) unsaved.set(k, entry.payload);
            for (const [k, payload] of unsaved) {
                if (payload) next.set(k, payload);
                else next.delete(k);
            }
            notesMap = next;
            loaded = true;
            loadAttempt = 0;
            emitChange();
            return notesMap;
        })
        .catch((err) => {
            // Not marked as loaded: showing "no notes" as if it were true would scare the user
            console.error('[NotesStore] Failed to load notes:', err);
            if (loadAttempt < LOAD_RETRY_MS.length) {
                setTimeout(() => { if (!loaded) ensureNotesLoaded(); }, LOAD_RETRY_MS[loadAttempt++]);
            } else {
                notify(NOTES_LOAD_FAILED_EVENT);
            }
            return notesMap;
        })
        .finally(() => {
            loadPromise = null;
        });
    return loadPromise;
};

export const reloadNotesStore = async () => {
    await flushPendingNotes();
    loaded = false;
    loadPromise = null;
    return ensureNotesLoaded();
};

export const saveAyahNote = (ayahData, text, { immediate = false } = {}) => {
    if (!ayahData?.surahNumber || !ayahData?.numberInSurah) return Promise.resolve();
    const key = makeNoteKey(ayahData.surahNumber, ayahData.numberInSurah);
    const val = typeof text === 'string' ? text : '';
    const payload = val.trim() ? {
        text: val,
        surahNumber: Number(ayahData.surahNumber),
        numberInSurah: Number(ayahData.numberInSurah),
        surahName: ayahData.surahName || '',
        number: Number(ayahData.number) || undefined,
        savedAt: Date.now()
    } : null;

    const prevPending = pendingSaves.get(key);
    if (prevPending) {
        clearTimeout(prevPending.timer);
        pendingSaves.delete(key);
    }

    const next = new Map(notesMap);
    if (payload) next.set(key, payload);
    else next.delete(key);
    notesMap = next;
    emitChange();

    if (immediate) {
        return persistKeyNow(key, payload);
    }
    const timer = setTimeout(() => {
        pendingSaves.delete(key);
        persistKeyNow(key, payload);
    }, 300);
    pendingSaves.set(key, { payload, timer });
    return Promise.resolve();
};

export const deleteAyahNoteByKey = (noteKey) => {
    const key = String(noteKey);
    const prevPending = pendingSaves.get(key);
    if (prevPending) {
        clearTimeout(prevPending.timer);
        pendingSaves.delete(key);
    }
    const removed = notesMap.get(key) || null;
    const next = new Map(notesMap);
    next.delete(key);
    notesMap = next;
    emitChange();
    return { removed, saved: persistKeyNow(key, null) };
};

/**
 * Brings back a note deleted by mistake ("Geri Al"). Never overwrites a note written since then.
 * Resolves to 'saved', 'unsaved' (shown, but could not be stored yet) or 'exists'.
 */
export const restoreAyahNote = async (noteKey, record) => {
    const key = String(noteKey);
    const rec = normalizeStoredRecord(key, record);
    if (!rec || notesMap.has(key)) return 'exists';
    notesMap = new Map(notesMap).set(key, rec);
    emitChange();
    return (await persistKeyNow(key, rec)) ? 'saved' : 'unsaved';
};

const subscribe = (listener) => {
    ensureNotesLoaded();
    listeners.add(listener);
    return () => { listeners.delete(listener); };
};

export function useAyahNoteText(surahNumber, numberInSurah) {
    const key = (surahNumber && numberInSurah) ? makeNoteKey(surahNumber, numberInSurah) : '';
    return useSyncExternalStore(
        subscribe,
        () => (key ? (notesMap.get(key)?.text || '') : ''),
        () => ''
    );
}

/** False until the notes have been read from the device ("no notes yet" must not be shown before that). */
export function useNotesLoaded() {
    return useSyncExternalStore(subscribe, () => loaded, () => loaded);
}

export function useAllNotesMap() {
    return useSyncExternalStore(
        subscribe,
        () => notesMap,
        () => notesMap
    );
}
