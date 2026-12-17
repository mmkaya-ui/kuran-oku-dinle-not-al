/**
 * Storage Layer
 * - prefs:     sync localStorage for tiny boot-critical values (theme, fontSize, etc.)
 * - notes:     IndexedDB store for note objects (potentially many, can grow large)
 * - playlists: IndexedDB store for playlist objects
 * - bigCache:  IndexedDB-only store for heavy serialized blobs (Quran surahs, search index, WBW)
 *
 * One-time migration: legacy localStorage keys are safely moved to IndexedDB on first run
 * using a singleton promise guard (never deletes source key unless IDB write succeeds!).
 */
import localforage from 'localforage';
import { withTimeout } from './net.js';

// Some browsers (notably iOS Safari) can leave an IndexedDB request hanging. Reads give up after this long.
const READ_TIMEOUT_MS = 6000;

const isQuotaError = (err) => {
    const text = `${err?.name || ''} ${err?.message || ''} ${err?.inner?.name || ''}`;
    return /quota|disk|full/i.test(text) || err?.code === 22;
};

/** Thrown when the device really could not keep the data. Callers must tell the user. */
export class StorageWriteError extends Error {
    constructor(cause) {
        super(isQuotaError(cause)
            ? 'Cihazda yeterli depolama alanı yok.'
            : 'Veri cihaza kaydedilemedi.');
        this.name = 'StorageWriteError';
        this.isQuota = isQuotaError(cause);
        this.cause = cause;
    }
}

export const prefs = {
    get(key, fallback = null) {
        try {
            const v = localStorage.getItem(key);
            return v === null ? fallback : v;
        } catch {
            return fallback;
        }
    },
    getJSON(key, fallback = null) {
        try {
            const v = localStorage.getItem(key);
            return v === null ? fallback : JSON.parse(v);
        } catch {
            return fallback;
        }
    },
    set(key, value) {
        try {
            localStorage.setItem(key, value);
            return true;
        } catch (e) {
            console.warn('[prefs] set failed', key, e);
            return false;
        }
    },
    setJSON(key, value) {
        try {
            localStorage.setItem(key, JSON.stringify(value));
            return true;
        } catch (e) {
            console.warn('[prefs] setJSON failed', key, e);
            return false;
        }
    },
    remove(key) {
        try { localStorage.removeItem(key); } catch {}
    }
};

const dbName = 'quran_app';

export const notesStore = localforage.createInstance({
    name: dbName,
    storeName: 'notes',
    driver: [localforage.INDEXEDDB, localforage.LOCALSTORAGE]
});

export const playlistsStore = localforage.createInstance({
    name: dbName,
    storeName: 'playlists',
    driver: [localforage.INDEXEDDB, localforage.LOCALSTORAGE]
});

// IndexedDB-only so multi-MB Quran caches NEVER overflow 5MB localStorage and corrupt user prefs!
export const bigCacheStore = localforage.createInstance({
    name: dbName,
    storeName: 'bigCache',
    driver: [localforage.INDEXEDDB]
});

export const notes = {
    async get(key) {
        return await notesStore.getItem(key);
    },
    async set(key, value) {
        return await notesStore.setItem(key, value);
    },
    async remove(key) {
        return await notesStore.removeItem(key);
    },
    async getAll() {
        const result = [];
        await notesStore.iterate((value, key) => {
            result.push({ key, value });
        });
        return result;
    },
    async clear() {
        return await notesStore.clear();
    }
};

const PLAYLISTS_KEY = 'all';
export const playlists = {
    async getAll() {
        return (await playlists.getStored()) || [];
    },
    /** null = there is no record at all (first run, or the browser wiped its storage); [] = all lists were deleted */
    async getStored() {
        const v = await playlistsStore.getItem(PLAYLISTS_KEY);
        return Array.isArray(v) ? v : null;
    },
    async setAll(list) {
        return await playlistsStore.setItem(PLAYLISTS_KEY, list);
    }
};

export const bigCache = {
    async get(key) {
        try {
            return await withTimeout(bigCacheStore.getItem(key), READ_TIMEOUT_MS, null);
        } catch {
            return null;
        }
    },
    async set(key, value) {
        try {
            return await bigCacheStore.setItem(key, value);
        } catch (e) {
            console.warn('[bigCache] set failed', key, e);
            return null;
        }
    },
    // For data the user was promised (offline packages): a failed write must never look like success
    async setStrict(key, value) {
        try {
            return await bigCacheStore.setItem(key, value);
        } catch (e) {
            throw new StorageWriteError(e);
        }
    },
    // Like keys(), but an unreadable database is an error and not "nothing is stored"
    async keysStrict() {
        return await withTimeout(bigCacheStore.keys(), READ_TIMEOUT_MS);
    },
    async remove(key) {
        try {
            return await bigCacheStore.removeItem(key);
        } catch {
            return null;
        }
    },
    async keys() {
        try {
            return await bigCacheStore.keys();
        } catch {
            return [];
        }
    },
    async removeMatching(predicate) {
        try {
            const allKeys = await bigCacheStore.keys();
            const targets = allKeys.filter(predicate);
            await Promise.all(targets.map(k => bigCacheStore.removeItem(k)));
            return targets.length;
        } catch {
            return 0;
        }
    }
};

const MIGRATION_FLAG = 'storage_migrated_v1';
let migrationPromise = null;

export function migrateFromLocalStorage() {
    if (prefs.get(MIGRATION_FLAG) === 'done') return Promise.resolve();
    if (migrationPromise) return migrationPromise;

    migrationPromise = (async () => {
        try {
            // 1. Migrate legacy notes (quran_note_*) — only remove source key AFTER IDB write succeeds
            const noteKeys = [];
            for (let i = 0; i < localStorage.length; i++) {
                const key = localStorage.key(i);
                if (key && key.startsWith('quran_note_')) noteKeys.push(key);
            }
            for (const key of noteKeys) {
                const raw = localStorage.getItem(key);
                if (raw) {
                    let value;
                    try { value = JSON.parse(raw); } catch { value = raw; }
                    await notesStore.setItem(key, value);
                    localStorage.removeItem(key);
                }
            }

            // 2. Migrate legacy playlists — NEVER delete quran_playlists if IDB write throws!
            const plRaw = localStorage.getItem('quran_playlists');
            if (plRaw) {
                let parsedPlaylists = null;
                let parseFailed = false;
                try {
                    parsedPlaylists = JSON.parse(plRaw);
                } catch {
                    parseFailed = true;
                }
                if (parseFailed) {
                    localStorage.removeItem('quran_playlists');
                } else if (Array.isArray(parsedPlaylists)) {
                    await playlistsStore.setItem(PLAYLISTS_KEY, parsedPlaylists);
                    localStorage.removeItem('quran_playlists');
                } else {
                    localStorage.removeItem('quran_playlists');
                }
            }

            // 3. Remove obsolete v2 search index keys from localStorage (v3 uses quran_index_v3 in IndexedDB)
            try {
                localStorage.removeItem('quran_index_v2');
                localStorage.removeItem('quran_index_v2_ts');
                localStorage.removeItem('ders_programi_v9_xlsx');
            } catch {}

            prefs.set(MIGRATION_FLAG, 'done');
        } catch (e) {
            console.warn('[storage] migration error (will retry next boot):', e);
        } finally {
            migrationPromise = null;
        }
    })();

    return migrationPromise;
}
