/**
 * Decides when to remind gently: "your notes are only on this device".
 * Only for people who have something to lose, at the earliest after a week, then at most once a month.
 */
import { safeStorage } from './constants.js';

const KEY = 'quran_backup_state_v1';
const DAY = 24 * 60 * 60 * 1000;
export const FIRST_REMINDER_MS = 7 * DAY;
export const NEXT_REMINDER_MS = 30 * DAY;

const load = () => {
    try {
        const state = JSON.parse(safeStorage.getItem(KEY) || 'null');
        return state && typeof state === 'object' ? state : {};
    } catch {
        return {};
    }
};
const save = (patch) => safeStorage.setItem(KEY, JSON.stringify({ ...load(), ...patch }));

export const noteBackupDone = (playlistCount, now = Date.now()) => save({ lastBackupAt: now, playlistCount, snoozedUntil: 0 });
export const snoozeBackupReminder = (now = Date.now()) => save({ snoozedUntil: now + NEXT_REMINDER_MS });

/** @param data { noteCount, playlistCount, newestNoteAt } */
export function shouldRemindBackup({ noteCount = 0, playlistCount = 0, newestNoteAt = 0 }, now = Date.now()) {
    if (noteCount + playlistCount === 0) return false;
    const state = load();
    if (!state.firstSeenAt) {
        save({ firstSeenAt: now });
        return false;
    }
    if (now < (Number(state.snoozedUntil) || 0)) return false;
    if (!state.lastBackupAt) return now - state.firstSeenAt >= FIRST_REMINDER_MS;
    const changed = newestNoteAt > state.lastBackupAt || playlistCount !== state.playlistCount;
    return changed && now - state.lastBackupAt >= NEXT_REMINDER_MS;
}
