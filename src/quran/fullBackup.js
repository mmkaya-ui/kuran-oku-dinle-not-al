/**
 * Full-App Backup & Restore (Single JSON file):
 * Exports & restores Notes (IndexedDB), Playlists (IndexedDB, duplicate-free merge on ID collision),
 * Hatim progress, Bookmark, Ribbons, View/Theme/Font preferences, Reciter & Reading Stats.
 */
import { notes as dbNotes, playlists as dbPlaylists } from '../lib/storage.js';
import { AYAH_COUNTS, safeStorage } from './constants.js';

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
    'quran_reading_stats_v1'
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

export async function importFullBackup(rawPayload) {
    const parsed = validateBackupPayload(rawPayload);
    if (!parsed.valid) throw new Error(parsed.error);

    let restoredPrefs = 0;
    for (const key of BACKUP_PREF_KEYS) {
        if (key in parsed.prefs && typeof parsed.prefs[key] === 'string') {
            if (safeStorage.setItem(key, parsed.prefs[key])) {
                restoredPrefs++;
            }
        }
    }

    if (parsed.notes.length > 0) {
        await Promise.all(parsed.notes.map(({ key, value }) => dbNotes.set(key, value)));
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
        restoredNotes: parsed.notes.length,
        restoredPlaylists: restoredPlaylistsCount
    };
}
