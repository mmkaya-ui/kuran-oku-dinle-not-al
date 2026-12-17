/**
 * Full-App Backup & Restore (Single JSON file):
 * Exports & restores Notes (IndexedDB), Playlists (IndexedDB, duplicate-free merge on ID collision),
 * Hatim progress, Bookmark, Ribbons, View/Theme/Font preferences, Reciter & Reading Stats.
 */
import { downloadBlob } from '../lib/browserFiles.js';
import { notes as dbNotes, playlists as dbPlaylists } from '../lib/storage.js';
import { noteBackupDone } from './backupReminder.js';
import { AYAH_COUNTS, safeStorage } from './constants.js';
import { flushPendingNotes } from './notesStore.js';

export const BACKUP_PREF_KEYS = Object.freeze([
    'theme',
    'ui_scale',
    'keep_screen_awake',
    'quran_fontSize',
    'quran_sortType',
    'quran_viewPrefs_v1',
    'quran_hatim_v1',
    'quran_bookmark',
    'quran_ribbons_v1',
    'quran_reciterId',
    'quran_playbackRate',
    'quran_autoscroll',
    'quran_repeatMode',
    'quran_playerCompact',
    'quran_reading_stats_v1',
    'quran_share_card_v1'
]);

export function buildFullBackupPayload({ prefs = {}, notesEntries = [], playlistItems = [] } = {}) {
    return {
        app: 'kuran-talebesi',
        version: 3,
        exportedAt: new Date().toISOString(),
        prefs,
        notes: notesEntries,
        playlists: playlistItems
    };
}

function sanitizePlaylistItem(item) {
    if (!item || typeof item !== 'object') return null;
    const num = Number(item.number);
    const sNum = Number(item.surahNumber || item.surah?.number);
    const aNum = Number(item.numberInSurah);
    if (!Number.isInteger(num) || num < 1 || num > 6236) return null;
    if (sNum && (!Number.isInteger(sNum) || sNum < 1 || sNum > 114)) return null;
    if (sNum && aNum && (!Number.isInteger(aNum) || aNum < 1 || aNum > (AYAH_COUNTS[sNum - 1] || 286))) return null;
    return {
        ...item,
        number: num,
        ...(sNum ? { surahNumber: sNum } : {}),
        ...(aNum ? { numberInSurah: aNum } : {})
    };
}

export function validateBackupPayload(raw) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
        return { valid: false, error: 'Geçersiz JSON dosyası.' };
    }
    const hasValidPrefs = raw.prefs && typeof raw.prefs === 'object' && !Array.isArray(raw.prefs);
    const hasValidNotes = Array.isArray(raw.notes);
    const hasValidPlaylists = Array.isArray(raw.playlists);
    if (raw.app !== 'kuran-talebesi' && raw.app !== 'dersprogramiv2' && !hasValidPrefs && !hasValidNotes && !hasValidPlaylists) {
        return { valid: false, error: 'Bu dosya Kuran Talebesi tam yedeği değil.' };
    }
    const prefs = hasValidPrefs ? raw.prefs : {};
    const notes = hasValidNotes
        ? raw.notes.filter((n) => {
            if (!n || typeof n.key !== 'string' || n.value == null) return false;
            const m = /^quran_note_(\d+)_(\d+)$/.exec(n.key);
            if (!m) return false;
            const sNum = parseInt(m[1], 10);
            const aNum = parseInt(m[2], 10);
            return sNum >= 1 && sNum <= 114 && aNum >= 1 && aNum <= (AYAH_COUNTS[sNum - 1] || 286);
        })
        : [];
    const playlists = hasValidPlaylists
        ? raw.playlists
            .filter(p => p && typeof p === 'object' && (typeof p.id === 'string' || typeof p.id === 'number') && typeof p.name === 'string' && Array.isArray(p.items))
            .map(p => ({
                ...p,
                name: p.name.trim() || 'Liste',
                items: p.items.map(sanitizePlaylistItem).filter(Boolean)
            }))
        : [];
    return { valid: true, prefs, notes, playlists };
}

export async function exportFullBackup() {
    await flushPendingNotes(); // include a note typed a moment ago
    const prefs = {};
    BACKUP_PREF_KEYS.forEach((key) => {
        const val = safeStorage.getItem(key);
        if (val !== null) prefs[key] = val;
    });
    const [notesEntries, playlistItems] = await Promise.all([
        dbNotes.getAll(),
        dbPlaylists.getAll()
    ]);
    return buildFullBackupPayload({ prefs, notesEntries, playlistItems });
}

/** Saves everything into one file on the device. Returns how much is in it. */
export async function downloadFullBackupFile() {
    const payload = await exportFullBackup();
    downloadBlob(
        new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
        `kuran-tam-yedek-${new Date().toISOString().slice(0, 10)}.json`
    );
    noteBackupDone(payload.playlists.length);
    return { notes: payload.notes.length, playlists: payload.playlists.length };
}

const readJson = (key) => { try { return JSON.parse(safeStorage.getItem(key) || 'null'); } catch { return null; } };
const textOfNote = (value) => (typeof value === 'string' ? value : String(value?.text || ''));

/** Two different notes on the same verse become one note with both texts; nothing is thrown away. */
export function joinNotes(existing, incoming) {
    const mine = textOfNote(existing);
    const other = textOfNote(incoming);
    if (!mine.trim() || other.includes(mine)) return incoming;
    if (!other.trim() || mine.includes(other)) return existing;
    return { ...(typeof incoming === 'object' ? incoming : {}), ...(typeof existing === 'object' ? existing : {}), text: `${mine}\n\n${other}` };
}

/** Settings from the other address: all of them on a fresh device, otherwise only what is missing here. */
function mergePrefs(incoming, isFreshDevice) {
    if (isFreshDevice) return incoming;
    const merged = {};
    const here = readJson('quran_hatim_v1');
    let there = null;
    try { there = JSON.parse(incoming.quran_hatim_v1 || 'null'); } catch {}
    if (Array.isArray(there)) {
        merged.quran_hatim_v1 = JSON.stringify([...new Set([...(Array.isArray(here) ? here : []), ...there])]);
    }
    for (const key of ['quran_bookmark', 'quran_ribbons_v1', 'quran_reading_stats_v1']) {
        if (key in incoming && !safeStorage.getItem(key)) merged[key] = incoming[key];
    }
    return merged;
}

/**
 * Restores a backup. Normally the backup wins (the user chose that file).
 * With `keepExisting` (moving from the old address) nothing that is already here is overwritten.
 */
export async function importFullBackup(rawPayload, { keepExisting = false } = {}) {
    const parsed = validateBackupPayload(rawPayload);
    if (!parsed.valid) throw new Error(parsed.error);

    let { prefs, notes } = parsed;
    if (keepExisting) {
        await flushPendingNotes();
        const [existingNotes, existingLists] = await Promise.all([dbNotes.getAll(), dbPlaylists.getAll()]);
        const isFreshDevice = existingNotes.length === 0 && existingLists.length === 0
            && !readJson('quran_hatim_v1')?.length && !safeStorage.getItem('quran_bookmark');
        prefs = mergePrefs(prefs, isFreshDevice);
        const byKey = new Map(existingNotes.map(n => [n.key, n.value]));
        notes = notes.map(({ key, value }) => ({ key, value: byKey.has(key) ? joinNotes(byKey.get(key), value) : value }));
    }

    let restoredPrefs = 0;
    for (const key of BACKUP_PREF_KEYS) {
        if (key in prefs && typeof prefs[key] === 'string') {
            if (safeStorage.setItem(key, prefs[key])) {
                restoredPrefs++;
            }
        }
    }

    if (notes.length > 0) {
        await Promise.all(notes.map(({ key, value }) => dbNotes.set(key, value)));
    }

    let restoredPlaylistsCount = 0;
    if (parsed.playlists.length > 0) {
        const existing = await dbPlaylists.getAll();
        const existingById = new Map(existing.map(p => [String(p.id), { ...p, items: Array.isArray(p.items) ? [...p.items] : [] }]));

        for (const incoming of parsed.playlists) {
            const idKey = String(incoming.id);
            const current = existingById.get(idKey);
            if (!current) {
                existingById.set(idKey, incoming);
                restoredPlaylistsCount++;
            } else {
                // Duplicate-free merge: keep all local ayahs AND restore any missing ayahs from backup!
                const seenNums = new Set(current.items.map(it => Number(it.number)));
                let mergedAny = false;
                for (const item of incoming.items) {
                    if (!seenNums.has(Number(item.number))) {
                        seenNums.add(Number(item.number));
                        current.items.push(item);
                        mergedAny = true;
                    }
                }
                if (mergedAny) restoredPlaylistsCount++;
            }
        }
        await dbPlaylists.setAll([...existingById.values()]);
    }

    return {
        restoredPrefs,
        restoredNotes: notes.length,
        restoredPlaylists: restoredPlaylistsCount
    };
}
