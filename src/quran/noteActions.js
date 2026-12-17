import { deleteAyahNoteByKey, restoreAyahNote } from './notesStore.js';

/** Deletes a note and offers "Geri Al" for a few seconds, so a wrong tap never costs the user a note. */
export function deleteNoteWithUndo(noteKey, showToast) {
    const { removed, saved } = deleteAyahNoteByKey(noteKey);
    if (!removed) return saved;
    showToast('Not silindi.', {
        actionLabel: 'Geri Al',
        duration: 8000,
        onAction: async () => {
            const result = await restoreAyahNote(noteKey, removed);
            if (result === 'saved') showToast('Not geri getirildi ✓');
            else if (result === 'exists') showToast('Bu ayete yeni bir not yazılmış; silinen not geri getirilmedi.', { tone: 'warn' });
            // 'unsaved': the store itself warns the user
        }
    });
    return saved;
}
