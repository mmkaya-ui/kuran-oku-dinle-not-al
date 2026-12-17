import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { buildReport, errorReportsEnabled, isNoise, setErrorReportsEnabled } from '../../src/lib/errorReport.js';
import { makeQr } from '../../src/lib/qr.js';
import { parseQuranHash } from '../../src/lib/quranRouter.js';
import { isKnownAddress, isOldAddress, verseLink } from '../../src/lib/site.js';
import { noteBackupDone, shouldRemindBackup, snoozeBackupReminder } from '../../src/quran/backupReminder.js';
import { joinNotes } from '../../src/quran/fullBackup.js';

const DAY = 86400000;
const START = Date.UTC(2026, 11, 17);

beforeEach(() => {
    const store = new Map();
    vi.stubGlobal('localStorage', {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => { store.set(k, String(v)); },
        removeItem: (k) => { store.delete(k); }
    });
});

describe('backup reminder', () => {
    const mine = { noteCount: 3, playlistCount: 1, newestNoteAt: START };

    it('never disturbs someone without notes or lists', () => {
        expect(shouldRemindBackup({ noteCount: 0, playlistCount: 0 }, START + 900 * DAY)).toBe(false);
    });
    it('waits a week, then asks, then leaves a month of peace after "Sonra"', () => {
        expect(shouldRemindBackup(mine, START)).toBe(false);
        expect(shouldRemindBackup(mine, START + 6 * DAY)).toBe(false);
        expect(shouldRemindBackup(mine, START + 8 * DAY)).toBe(true);
        snoozeBackupReminder(START + 8 * DAY);
        expect(shouldRemindBackup(mine, START + 37 * DAY)).toBe(false);
        expect(shouldRemindBackup(mine, START + 39 * DAY)).toBe(true);
    });
    it('asks again after a backup only when something new was written', () => {
        shouldRemindBackup(mine, START);
        noteBackupDone(1, START + 10 * DAY);
        expect(shouldRemindBackup(mine, START + 90 * DAY)).toBe(false);
        expect(shouldRemindBackup({ ...mine, newestNoteAt: START + 20 * DAY }, START + 30 * DAY)).toBe(false);
        expect(shouldRemindBackup({ ...mine, newestNoteAt: START + 20 * DAY }, START + 41 * DAY)).toBe(true);
        expect(shouldRemindBackup({ ...mine, playlistCount: 2 }, START + 41 * DAY)).toBe(true);
    });
});

describe('two notes on the same verse', () => {
    it('keeps both texts and never duplicates one', () => {
        expect(joinNotes({ text: 'yeni', savedAt: 5 }, { text: 'eski', savedAt: 1 })).toMatchObject({ text: 'yeni\n\neski', savedAt: 5 });
        expect(joinNotes({ text: 'aynı' }, { text: 'aynı' }).text).toBe('aynı');
        expect(joinNotes({ text: 'aynı, devamı' }, { text: 'aynı' }).text).toBe('aynı, devamı');
        expect(joinNotes({ text: '' }, { text: 'eski' }).text).toBe('eski');
        expect(joinNotes({ text: 'yeni' }, 'çok eski biçim').text).toBe('yeni\n\nçok eski biçim');
    });
});

describe('error reports', () => {
    it('contain no address details and no noise', () => {
        const error = new TypeError('Cannot read https://kurantalebesi.org/assets/x.js?note=gizli#quran/2/255 of null');
        error.stack = `TypeError: x\n    at f (https://kurantalebesi.org/assets/index-AB.js?q=gizli:1:20)\n    at g (https://kurantalebesi.org/assets/index-AB.js:3:4)`;
        const report = buildReport('hata', error);
        expect(JSON.stringify(report)).not.toContain('gizli');
        expect(JSON.stringify(report)).not.toContain('2/255');
        expect(report.stack).toContain('index-AB.js:3:4');
        expect(isNoise(report)).toBe(false);
        for (const text of ['Failed to fetch', 'ResizeObserver loop limit exceeded', 'Script error.', 'Load failed', '']) {
            expect(isNoise(buildReport('hata', text))).toBe(true);
        }
        expect(isNoise(buildReport('söz', new DOMException('x', 'AbortError')))).toBe(true);
        expect(() => buildReport('söz', undefined)).not.toThrow();
    });
    it('can be switched off', () => {
        expect(errorReportsEnabled()).toBe(true);
        setErrorReportsEnabled(false);
        expect(errorReportsEnabled()).toBe(false);
    });
});

describe('addresses, shortcuts and QR codes', () => {
    it('knows its own addresses only', () => {
        expect(verseLink(2, 255)).toBe('https://kurantalebesi.org/a/2/255');
        expect(isOldAddress('kurantalebesi.com')).toBe(true);
        expect(isOldAddress('kurantalebesi.org')).toBe(false);
        expect(isKnownAddress('https://kurantalebesi.com')).toBe(true);
        for (const other of ['http://kurantalebesi.org', 'https://kurantalebesi.org.baska.com', 'https://xkurantalebesi.com', 'null', '']) {
            expect(isKnownAddress(other)).toBe(false);
        }
    });
    it('opens the icon shortcuts', () => {
        expect(parseQuranHash('#quran/devam')).toEqual({ view: 'reader' });
        localStorage.setItem('quran_bookmark', JSON.stringify({ surahNumber: 18, numberInSurah: 10 }));
        expect(parseQuranHash('#quran/devam')).toEqual({ view: 'reader', surahNumber: 18, ayahNumber: 10 });
        localStorage.setItem('quran_bookmark', '{bozuk');
        expect(parseQuranHash('#quran/devam')).toEqual({ view: 'reader' });
        expect(parseQuranHash('#quran/ara')).toEqual({ view: 'reader', focusSearch: true });
    });
    it('draws the QR code that was checked with two independent readers', () => {
        const code = makeQr('https://kurantalebesi.org/a/2/255');
        expect(code).toHaveLength(29);
        const text = code.map(row => row.map(Number).join('')).join('\n');
        expect(createHash('sha256').update(text).digest('hex')).toBe('c5719d0a6ae19030ad7874c12a203d7698799c24be62f3eae7c787610d4555b2');
        expect(() => makeQr('x'.repeat(85))).toThrow();
    });
});
