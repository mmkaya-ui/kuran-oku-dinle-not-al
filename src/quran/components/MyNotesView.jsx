import React, { useState, useEffect, useRef, useMemo } from 'react';
import { notes as dbNotes } from '../../lib/storage.js';
import { useQuranPrefs, useQuranData } from '../QuranContext.jsx';
import { deleteNoteWithUndo } from '../noteActions.js';
import { flushPendingNotes, reloadNotesStore, useAllNotesMap, useNotesLoaded } from '../notesStore.js';
import {
    AYAH_COUNTS,
    getSurahAliasesForNumber,
    getSurahNameTR,
    matchesSearchTerms,
    normalizeText,
    parseSearchQuery,
    parseSurahAyahCoord
} from '../constants.js';
import AyahCard from './AyahCard.jsx';
import HighlightText from './HighlightText.jsx';

const NOTES_HOME_EVENT = 'quran_notes_home'; // sent by the Notlarım tab (QuranApp)

const NOTE_PLACEHOLDERS = [
    'Notlarında ara... (Örn: şüphesiz)',
    'Sure/ayet ile ara... (Örn: Bakara 183)',
    'Meal veya notta ara... (Örn: sabır)'
];

const MyNotesView = ({ isActive = true }) => {
    const { showToast } = useQuranPrefs();
    const { surahs, fetchSurah, jumpTargetRef, fetchDetailsForMatches } = useQuranData();
    const notesMap = useAllNotesMap();
    const notesLoaded = useNotesLoaded();
    const [onlineTick, setOnlineTick] = useState(0);
    const [ayahDetails, setAyahDetails] = useState({});
    const ayahDetailsRef = useRef({});
    ayahDetailsRef.current = ayahDetails;
    const [notePlaceholderIdx, setNotePlaceholderIdx] = useState(0);
    const [noteSearchQuery, setNoteSearchQuery] = useState('');
    const [activeTag, setActiveTag] = useState(null);
    const mountedRef = useRef(true);

    // "Notlarım" pressed while already here: back to all notes, as "Listelerim" goes back to all lists
    useEffect(() => {
        const showAll = () => { setNoteSearchQuery(''); setActiveTag(null); };
        window.addEventListener(NOTES_HOME_EVENT, showAll);
        return () => window.removeEventListener(NOTES_HOME_EVENT, showAll);
    }, []);

    const notes = useMemo(() => {
        const list = [];
        for (const [key, rec] of notesMap.entries()) {
            const match = String(key).match(/^quran_note_(\d+)_(\d+)$/);
            if (!match || !rec) continue;
            const surahNum = parseInt(match[1], 10);
            const ayahNum = parseInt(match[2], 10);
            const noteText = typeof rec.text === 'string' ? rec.text : '';
            if (!noteText.trim()) continue;
            list.push({
                key,
                surahNum,
                ayahNum,
                surahName: rec.surahName || getSurahNameTR(surahNum),
                noteText,
                rec
            });
        }
        list.sort((a, b) => (a.surahNum - b.surahNum) || (a.ayahNum - b.ayahNum));
        return list;
    }, [notesMap]);

    const extractTags = (txt) => {
        const matches = String(txt || '').match(/#[\p{L}\p{N}_-]+/gu) || [];
        return [...new Set(matches.map(t => t.toLocaleLowerCase('tr')))];
    };

    const allTags = useMemo(() => {
        const counts = new Map();
        notes.forEach(n => {
            extractTags(n.noteText).forEach(tag => counts.set(tag, (counts.get(tag) || 0) + 1));
        });
        return [...counts.entries()].sort((a, b) => b[1] - a[1]);
    }, [notes]);

    useEffect(() => {
        if (activeTag && !allTags.some(([t]) => t === activeTag)) {
            setActiveTag(null);
        }
    }, [activeTag, allTags]);

    useEffect(() => {
        mountedRef.current = true;
        const onOnline = () => setOnlineTick(t => t + 1); // load the verse texts that could not be loaded offline
        window.addEventListener('online', onOnline);
        return () => {
            mountedRef.current = false;
            window.removeEventListener('online', onOnline);
        };
    }, []);

    useEffect(() => {
        if (!isActive) return;
        const timer = setInterval(() => {
            if (document.hidden || document.getElementById('quran-root')?.classList.contains('hidden')) return;
            setNotePlaceholderIdx(prev => (prev + 1) % NOTE_PLACEHOLDERS.length);
        }, 3500);
        return () => clearInterval(timer);
    }, [isActive]);

    // Hydrate full ayah details for notes whose cards aren't yet loaded in memory
    useEffect(() => {
        if (!isActive || notes.length === 0) return;
        const inlineDetails = {};
        const toHydrate = [];
        for (const n of notes) {
            if (ayahDetailsRef.current[n.key]) continue;
            if (n.rec?.arabicText) {
                inlineDetails[n.key] = {
                    number: n.rec.number,
                    numberInSurah: n.rec.numberInSurah,
                    surahName: n.rec.surahName || n.surahName,
                    surahNumber: n.rec.surahNumber || n.surahNum,
                    text: n.rec.arabicText,
                    transliteration: n.rec.transliteration,
                    diyanet: n.rec.diyanet,
                    yazir: n.rec.yazir,
                    ates: n.rec.ates,
                    ozturk: n.rec.ozturk,
                    yildirim: n.rec.yildirim,
                    yuksel: n.rec.yuksel,
                    audio: n.rec.audio
                };
            } else {
                toHydrate.push({ key: n.key, surah: { number: n.surahNum }, numberInSurah: n.ayahNum });
            }
        }
        if (Object.keys(inlineDetails).length > 0) {
            setAyahDetails(prev => ({ ...prev, ...inlineDetails }));
        }
        if (toHydrate.length === 0) return;

        let cancelled = false;
        (async () => {
            try {
                for (let i = 0; i < toHydrate.length; i += 5) {
                    if (cancelled || !mountedRef.current) return;
                    const chunk = toHydrate.slice(i, i + 5);
                    const matches = chunk.map(p => ({ surah: p.surah, numberInSurah: p.numberInSurah }));
                    const fetchedDetails = await fetchDetailsForMatches(matches);
                    if (cancelled || !mountedRef.current) return;
                    setAyahDetails(prev => {
                        const next = { ...prev };
                        fetchedDetails.forEach(d => { next[`quran_note_${d.surahNumber}_${d.numberInSurah}`] = d; });
                        return next;
                    });
                }
            } catch (err) {
                console.error('Notes dynamic hydration failed:', err);
            }
        })();
        return () => { cancelled = true; };
    }, [isActive, notes, onlineTick, fetchDetailsForMatches]);

    const deleteNote = (key) => { deleteNoteWithUndo(key, showToast); };

    const navigateToAyah = (note) => {
        const surah = surahs.find(s => s.number === note.surahNum);
        if (surah) {
            jumpTargetRef.current = { targetSurahNumber: surah.number, ayahNumber: note.ayahNum, shouldPlay: false };
            fetchSurah(surah);
        }
    };

    const exportNotes = async () => {
        if (notes.length === 0) { showToast('Kaydedilmiş not yok.'); return; }
        try {
            await flushPendingNotes(); // a note typed a moment ago belongs in the backup too
            const dbEntries = await dbNotes.getAll();
            const notesObj = {};
            if (Array.isArray(dbEntries)) {
                dbEntries.forEach(n => { notesObj[n.key] = n.value; });
            } else if (dbEntries && typeof dbEntries === 'object') {
                Object.assign(notesObj, dbEntries);
            }
            const blob = new Blob([JSON.stringify(notesObj, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `kuran-notlar-${new Date().toISOString().slice(0, 10)}.json`;
            document.body.appendChild(a);
            try {
                a.click();
            } finally {
                a.remove();
                setTimeout(() => URL.revokeObjectURL(url), 10000);
            }
            showToast(`${notes.length} not yedeklendi.`);
        } catch (e) {
            console.error('Failed to export notes', e);
            showToast('Yedekleme sırasında hata oluştu.', { tone: 'warn' });
        }
    };

    const importNotes = (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = async (ev) => {
            let data = null;
            try { data = JSON.parse(ev.target.result); } catch {}
            if (!data || typeof data !== 'object' || Array.isArray(data)) {
                showToast('Geçersiz dosya formatı.', { tone: 'warn' });
                return;
            }
            try {
                let count = 0;
                const promises = [];
                for (const [k, v] of Object.entries(data)) {
                    const m = /^quran_note_(\d+)_(\d+)$/.exec(k);
                    if (!m || v == null) continue;
                    const sNum = parseInt(m[1], 10);
                    const aNum = parseInt(m[2], 10);
                    if (!(sNum >= 1 && sNum <= 114 && aNum >= 1 && aNum <= (AYAH_COUNTS[sNum - 1] || 0))) continue;
                    let valToStore = v;
                    if (typeof v === 'string') {
                        try { valToStore = JSON.parse(v); } catch { valToStore = { text: v, surahNumber: sNum, numberInSurah: aNum }; }
                    }
                    promises.push(dbNotes.set(k, valToStore));
                    count++;
                }
                if (count === 0) {
                    showToast('Yüklenecek geçerli bir not bulunamadı.', { tone: 'warn' });
                    return;
                }
                await Promise.all(promises);
                await reloadNotesStore();
                showToast(`${count} not yüklendi.`);
            } catch (err) {
                console.error('Import notes failed', err);
                await reloadNotesStore().catch(() => {}); // show what did get stored
                showToast('Notların bir kısmı kaydedilemedi. Cihazda yer açıp aynı dosyayı yeniden yükleyin.', { tone: 'warn', duration: 7000 });
            }
        };
        reader.onerror = () => showToast('Dosya okunamadı.', { tone: 'warn' });
        reader.readAsText(file);
        e.target.value = '';
    };

    const noteSearchTerms = useMemo(() => parseSearchQuery(noteSearchQuery), [noteSearchQuery]);

    const filteredNotes = useMemo(() => {
        let base = notes;
        if (activeTag) {
            base = base.filter(n => extractTags(n.noteText).includes(activeTag));
        }
        const queryRaw = noteSearchQuery.trim();
        if (!queryRaw) return base;

        const parsedCoord = parseSurahAyahCoord(queryRaw);
        const coordSurahId = parsedCoord?.surahId || null;
        const coordAyahNum = parsedCoord?.ayahNum || null;

        return base.filter(note => {
            if (coordSurahId && coordAyahNum && Number(note.surahNum) === coordSurahId && Number(note.ayahNum) === coordAyahNum) {
                return true;
            }
            const ayahData = ayahDetails[note.key];
            const aliasStr = note.surahNum ? getSurahAliasesForNumber(note.surahNum).join(' ') : '';
            const haystack = normalizeText([
                note.surahName,
                aliasStr,
                String(note.ayahNum),
                note.noteText,
                ayahData?.text || '',
                ayahData?.transliteration || '',
                ayahData?.diyanet || '',
                ayahData?.yazir || '',
                ayahData?.ates || '',
                ayahData?.ozturk || '',
                ayahData?.yildirim || '',
                ayahData?.yuksel || ''
            ].join(' '));
            return matchesSearchTerms(haystack, noteSearchTerms);
        });
    }, [notes, noteSearchQuery, noteSearchTerms, activeTag, ayahDetails]);

    const notesPlaybackQueue = useMemo(
        () => filteredNotes.map(n => ayahDetails[n.key]).filter(Boolean),
        [filteredNotes, ayahDetails]
    );

    return (
        <div className="fade-in transition-colors duration-300">
            <div className="flex justify-between items-center mb-6 flex-wrap gap-2">
                <div>
                    <h2 className="text-2xl font-bold flex items-center gap-2 dark:text-slate-100">
                        <i className="fa-solid fa-comment text-emerald-600"></i> Notlarım
                    </h2>
                    <p className="text-sm text-gray-500 dark:text-slate-400 mt-1">{notesLoaded ? `${notes.length} not kaydedildi` : 'Notlar yükleniyor...'}</p>
                </div>
                <div className="flex gap-2 items-center no-print flex-wrap">
                    <button
                        type="button"
                        title="Notları temiz PDF olarak yazdır veya kaydet"
                        onClick={() => window.print()}
                        className="flex items-center gap-1.5 text-xs bg-slate-700 hover:bg-slate-800 text-white px-2.5 py-1.5 rounded-lg font-bold shadow-sm transition-colors shrink-0"
                    >
                        <i className="fa-solid fa-print"></i> Yazdır / PDF
                    </button>
                    <button title="Tüm notları yedek olarak bilgisayarına kaydet" onClick={exportNotes} className="flex items-center gap-1.5 text-xs bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1.5 rounded-lg font-bold shadow-sm transition-colors shrink-0">
                        <i className="fa-solid fa-file-export"></i> Yedekle
                    </button>
                    <label title="Daha önce kaydettiğin notları yükle" className="flex items-center gap-1.5 text-xs bg-white dark:bg-black border border-emerald-500 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-900/20 px-2.5 py-1.5 rounded-lg font-bold shadow-sm cursor-pointer transition-colors shrink-0">
                        <i className="fa-solid fa-file-import"></i> Yükle
                        <input type="file" accept=".json" className="hidden" onChange={importNotes} />
                    </label>
                </div>
            </div>

            <div className="mb-4 no-print space-y-2">
                <div className="relative">
                    <input
                        type="text"
                        data-search-box=""
                        aria-label="Notlarda ara"
                        placeholder={NOTE_PLACEHOLDERS[notePlaceholderIdx]}
                        value={noteSearchQuery}
                        onChange={(e) => setNoteSearchQuery(e.target.value)}
                        className="w-full p-2.5 pl-10 pr-8 rounded-lg text-sm bg-white dark:bg-black border border-gray-200 dark:border-neutral-700 focus:ring-2 focus:ring-emerald-400 focus:border-emerald-400 outline-none transition-colors"
                    />
                    <i className="fa-solid fa-search absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 text-sm"></i>
                    {noteSearchQuery && (
                        <button aria-label="Not aramasını temizle" onClick={() => setNoteSearchQuery('')} className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center text-gray-400 hover:text-red-500">
                            <i className="fa-solid fa-xmark text-xs"></i>
                        </button>
                    )}
                </div>

                {allTags.length > 0 ? (
                    <div data-testid="note-tag-filters" className="flex flex-wrap items-center gap-1.5">
                        <button
                            type="button"
                            onClick={() => setActiveTag(null)}
                            className={`text-xs font-bold px-2.5 py-1 rounded-full border transition-colors ${
                                !activeTag
                                    ? 'bg-emerald-600 text-white border-emerald-600'
                                    : 'bg-white dark:bg-black text-slate-600 dark:text-slate-300 border-slate-200 dark:border-neutral-800'
                            }`}
                        >
                            Tümü ({notes.length})
                        </button>
                        {allTags.map(([tag, count]) => (
                            <button
                                key={tag}
                                type="button"
                                onClick={() => setActiveTag(prev => prev === tag ? null : tag)}
                                className={`text-xs font-bold px-2.5 py-1 rounded-full border transition-colors ${
                                    activeTag === tag
                                        ? 'bg-amber-600 text-white border-amber-600'
                                        : 'bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/60 hover:bg-amber-100'
                                }`}
                            >
                                {tag} ({count})
                            </button>
                        ))}
                    </div>
                ) : (
                    <p className="text-xs text-slate-400 dark:text-slate-500">
                        İpucu: Notlarınızın içine <code>#ders</code>, <code>#tefsir</code>, <code>#ezber</code> gibi etiketler yazarak otomatik gruplayabilirsiniz.
                    </p>
                )}

                {(noteSearchQuery || activeTag) && (
                    <p className="text-xs text-gray-500">{filteredNotes.length} sonuç bulundu</p>
                )}
            </div>

            {notesLoaded && notes.length === 0 && (
                <div className="text-center py-16 bg-white dark:bg-black rounded-xl border border-gray-200 dark:border-neutral-800">
                    <i className="fa-solid fa-comment text-4xl text-gray-300 dark:text-gray-600 mb-4"></i>
                    <p className="text-gray-500 dark:text-slate-400">Henüz not oluşturmadınız.</p>
                    <p className="text-sm text-gray-400 dark:text-slate-500 mt-2">Ayet kartlarındaki <i className="fa-solid fa-pen-to-square text-xs"></i> butonu ile not ekleyin.</p>
                </div>
            )}

            <div className="space-y-6">
                {filteredNotes.map((note) => {
                    const ayahData = ayahDetails[note.key];
                    return (
                        <div key={note.key} className="print-note-card bg-white dark:bg-black rounded-xl shadow-sm border border-gray-200 dark:border-neutral-800">
                            {ayahData ? (
                                <AyahCard
                                    ayahData={ayahData}
                                    context="my_notes"
                                    playbackQueue={notesPlaybackQueue}
                                    highlightTerms={noteSearchTerms.length ? noteSearchTerms : null}
                                />
                            ) : (
                                <div className="p-4 flex justify-between items-center">
                                    <span className="text-xs font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-100 dark:bg-emerald-900/30 px-2 py-1 rounded">
                                        {note.surahName} {note.ayahNum}
                                    </span>
                                    <span className="text-xs text-amber-600 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 px-2 py-1 rounded">
                                        <i className="fa-solid fa-circle-info mr-1"></i>Yükleniyor
                                    </span>
                                </div>
                            )}

                            <div className="mt-5 mx-4 mb-4 pt-5 border-t border-slate-100 dark:border-neutral-800">
                                <div className="p-4 rounded-lg bg-amber-50/50 dark:bg-amber-900/10 border border-amber-100 dark:border-amber-900/20">
                                    <div className="flex justify-between items-center mb-3">
                                        <h3 className="text-xs font-bold text-amber-700 dark:text-amber-500 flex items-center gap-2">
                                            <i className="fa-solid fa-pen-nib"></i> Notunuz
                                        </h3>
                                        <div className="flex gap-2.5 items-center no-print">
                                            <button aria-label={`${note.surahName} ${note.ayahNum}. ayete git`} onClick={() => navigateToAyah(note)} className="w-8 h-8 rounded-full flex items-center justify-center text-emerald-600 bg-emerald-50 hover:bg-emerald-100 dark:text-emerald-400 dark:bg-emerald-950/40 dark:hover:bg-emerald-900/50 border border-emerald-200/50 dark:border-emerald-800/30 hover:scale-105 active:scale-95 transition-all shadow-sm" title="Ayete git">
                                                <i className="fa-solid fa-arrow-right-to-bracket text-sm"></i>
                                            </button>
                                            <button aria-label={`${note.surahName} ${note.ayahNum}. ayet notunu sil`} onClick={() => deleteNote(note.key)} className="w-8 h-8 rounded-full flex items-center justify-center text-red-500 bg-red-50 hover:bg-red-100 dark:text-red-400 dark:bg-red-950/40 dark:hover:bg-red-900/50 border border-red-200/50 dark:border-red-800/30 hover:scale-105 active:scale-95 transition-all shadow-sm" title="Notu sil">
                                                <i className="fa-solid fa-eraser text-sm"></i>
                                            </button>
                                        </div>
                                    </div>
                                    <p className="text-slate-700 dark:text-slate-300 text-sm whitespace-pre-wrap leading-relaxed">
                                        {noteSearchTerms.length ? <HighlightText text={note.noteText} terms={noteSearchTerms} /> : note.noteText}
                                    </p>
                                </div>
                            </div>
                        </div>
                    );
                })}

                {filteredNotes.length === 0 && (noteSearchQuery || activeTag) && (
                    <div className="text-center py-8 bg-white dark:bg-black rounded-xl border border-gray-200 dark:border-neutral-800 space-y-2">
                        <i className="fa-solid fa-magnifying-glass text-2xl text-gray-300 dark:text-gray-600"></i>
                        <p className="text-gray-500 dark:text-slate-400 text-sm">
                            {noteSearchQuery ? `"${noteSearchQuery}"` : activeTag} için sonuç bulunamadı
                        </p>
                        <button
                            type="button"
                            onClick={() => { setNoteSearchQuery(''); setActiveTag(null); }}
                            className="text-xs font-bold text-emerald-600 dark:text-emerald-400 hover:underline"
                        >
                            Filtreyi Temizle
                        </button>
                    </div>
                )}
            </div>
        </div>
    );
};

export default MyNotesView;
