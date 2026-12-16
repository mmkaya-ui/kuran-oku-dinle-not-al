/**
 * Centralized Reactive Notes Store backed by IndexedDB (`dbNotes`).
 * Preserves the exact production schema (`quran_note_${surahNumber}_${numberInSurah}` ->
 * `{ text, surahNumber, numberInSurah, surahName, number, savedAt }`) while replacing
 * 300+ per-card `window` listeners and 300+ IndexedDB `get()` calls with ONE initial load,
 * O(1) synchronous lookups via `useSyncExternalStore`, debounced saves, and
 * `visibilitychange` / `pagehide` flush guarantees.
 */
import { useSyncExternalStore } from 'react';
import { notes as dbNotes } from '../lib/storage.js';

let notesMap = new Map();       // Map<string, { text, surahNumber, numberInSurah, surahName, number, savedAt }>
let loaded = false;
let loadPromise = null;

const listeners = new Set();
const pendingSaves = new Map(); // Map<string, { payload: object|null, timer: number }>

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

const persistKeyNow = (key, payload) => {
    const op = payload ? dbNotes.set(key, payload) : dbNotes.remove(key);
    return op.catch((err) => console.error(`[NotesStore] Failed to persist note ${key}:`, err));
};

export const flushPendingNotes = () => {
    if (pendingSaves.size === 0) return Promise.resolve();
    const entries = Array.from(pendingSaves.entries());
    pendingSaves.clear();
    const ops = [];
    for (const [key, entry] of entries) {
        clearTimeout(entry.timer);
        ops.push(persistKeyNow(key, entry.payload));
    }
    return Promise.all(ops);
};

if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') flushPendingNotes();
    });
}
if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', flushPendingNotes);
}

export const ensureNotesLoaded = () => {
    if (loaded) return Promise.resolve(notesMap);
    if (loadPromise) return loadPromise;
    loadPromise = dbNotes.getAll()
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
            for (const [k, entry] of pendingSaves.entries()) {
                if (entry.payload) next.set(k, entry.payload);
                else next.delete(k);
            }
            notesMap = next;
            loaded = true;
            emitChange();
            return notesMap;
        })
        .catch((err) => {
            console.error('[NotesStore] Failed to load notes:', err);
            loaded = true;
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
    const next = new Map(notesMap);
    next.delete(key);
    notesMap = next;
    emitChange();
    return persistKeyNow(key, null);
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

export function useAllNotesMap() {
    return useSyncExternalStore(
        subscribe,
        () => notesMap,
        () => notesMap
    );
}
