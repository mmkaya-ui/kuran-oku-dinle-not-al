import React, { useEffect, useRef, useState } from 'react';
import { isOldAddress, SITE_HOST } from '../../lib/site.js';
import { useQuranData, useQuranPrefs } from '../QuranContext.jsx';
import { sendToMainAddress, wasMoved } from '../addressTransfer.js';
import { shouldRemindBackup, snoozeBackupReminder } from '../backupReminder.js';
import { downloadFullBackupFile } from '../fullBackup.js';
import { ensureNotesLoaded } from '../notesStore.js';
import { requestPersistentStorage } from '../offlineManager.js';

const buttonClass = 'min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-bold transition-colors disabled:opacity-60';

/**
 * One quiet line above the surah, only for people who have notes or lists:
 * on the old address "move them to the new one", otherwise now and then "keep a backup".
 */
const DataCareStrip = ({ visible }) => {
    const { showToast } = useQuranPrefs();
    const { playlists, storageLoaded } = useQuranData();
    const [kind, setKind] = useState(null); // null | 'move' | 'backup'
    const [busy, setBusy] = useState(false);
    const checkedRef = useRef(false);

    // Looked at once per visit, so the line never appears in the middle of reading
    useEffect(() => {
        if (!storageLoaded || checkedRef.current) return;
        checkedRef.current = true;
        (async () => {
            const notes = [...(await ensureNotesLoaded().catch(() => new Map())).values()];
            const data = {
                noteCount: notes.length,
                playlistCount: playlists.length,
                newestNoteAt: Math.max(0, ...notes.map(n => Number(n.savedAt) || 0))
            };
            if (data.noteCount + data.playlistCount === 0) return;
            if (isOldAddress() && !wasMoved()) setKind('move');
            else if (!isOldAddress() && shouldRemindBackup(data)) setKind('backup');
            // Asks the browser not to clean these notes up when space runs low (Firefox would show a question)
            if (!/firefox/i.test(navigator.userAgent)) requestPersistentStorage();
        })();
    }, [storageLoaded, playlists]);

    if (!kind || !visible) return null;

    const run = async (work, failMessage) => {
        setBusy(true);
        try {
            await work();
        } catch (err) {
            console.warn('[DataCare]', err);
            showToast(failMessage, { tone: 'warn', duration: 8000 });
        } finally {
            setBusy(false);
        }
    };

    const backup = () => run(async () => {
        const saved = await downloadFullBackupFile();
        showToast(`Yedek indirildi (${saved.notes} not, ${saved.playlists} liste) ✓`);
        if (kind === 'backup') setKind(null);
    }, 'Yedek alınamadı. Ayarlardan yeniden deneyin.');

    const move = () => run(async () => {
        const moved = await sendToMainAddress();
        showToast(`${moved.notes} not ve ${moved.playlists} liste ${SITE_HOST} adresine taşındı ✓`, { duration: 8000 });
        setKind(null);
    }, 'Taşınamadı, notlarınız burada duruyor. “Dosya olarak indir” ile de taşıyabilirsiniz.');

    return (
        <div
            data-testid={`data-care-${kind}`}
            role="note"
            className="mb-4 px-3 py-2.5 rounded-xl border border-amber-200 dark:border-amber-900/50 bg-amber-50 dark:bg-amber-950/20 text-amber-900 dark:text-amber-200 flex flex-wrap items-center gap-2"
        >
            <p className="text-xs sm:text-[0.8125rem] leading-snug flex-1 min-w-[12rem]">
                {kind === 'move'
                    ? <>Uygulamanın adresi artık <strong>{SITE_HOST}</strong>. Notlarınızı ve listelerinizi oraya taşıyın.</>
                    : 'Notlarınız ve listeleriniz yalnızca bu cihazda duruyor. Bir yedek dosyası almak ister misiniz?'}
            </p>
            <div className="flex items-center gap-1.5">
                {kind === 'move' && (
                    <button type="button" disabled={busy} onClick={move} className={`${buttonClass} bg-amber-600 hover:bg-amber-700 text-white`}>
                        {busy ? 'Taşınıyor...' : 'Şimdi taşı'}
                    </button>
                )}
                <button
                    type="button"
                    disabled={busy}
                    onClick={backup}
                    className={`${buttonClass} ${kind === 'move' ? 'bg-amber-100 dark:bg-amber-900/40 hover:bg-amber-200' : 'bg-amber-600 hover:bg-amber-700 text-white'}`}
                >
                    {kind === 'move' ? 'Dosya olarak indir' : 'Yedek al'}
                </button>
                <button
                    type="button"
                    onClick={() => { if (kind === 'backup') snoozeBackupReminder(); setKind(null); }}
                    className={`${buttonClass} hover:bg-amber-100 dark:hover:bg-amber-900/40`}
                >
                    Sonra
                </button>
            </div>
        </div>
    );
};

export default DataCareStrip;
