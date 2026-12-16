import React, { useState, useEffect, useRef, useCallback } from 'react';
import DOMPurify from 'dompurify';
import { useQuranPrefs, useQuranData, useQuranAudio } from '../QuranContext.jsx';
import { flushPendingNotes, saveAyahNote, useAyahNoteText } from '../notesStore.js';
import {
    BISMILLAH_PREFIX,
    RIBBON_SLOTS,
    TRANSLATIONS_META,
    fetchWithRetry,
    getArabicFontMeta,
    getBoundedMapEntry,
    getSurahNameTR,
    safeStorage,
    setBoundedMapEntry,
    viewToPlaybackContext
} from '../constants.js';
import { getSajdahLabel } from '../sajdahAndCollections.js';
import { markProgrammaticScroll } from '../scrollUtils.js';
import { stripBismillahPrefix } from '../tajweedParser.js';
import ArabicVerseText from './ArabicVerseText.jsx';
import { renderHighlightedText } from './HighlightText.jsx';

const AyahCard = React.memo(({ ayahData, context, playbackQueue, highlightTerms = null, playlistIndex = -1, playlistTotal = 0 }) => {
    const { fontSize, viewPrefs, showToast, openShareCard } = useQuranPrefs();
    const {
        selectedAyahs, setSelectedAyahs, scriptTexts, activeSurah,
        playlists, setPlaylists, movePlaylistItem, viewMode, activePlaylist,
        bookmark, setBookmark, ribbons, setRibbonBookmark, clearRibbonBookmark, jumpToSurahAyah,
        expandedTafsirsRef, expandedNotesRef, cachedFootnotesRef, cachedDiyanetRef
    } = useQuranData();
    const { activeAyah, isPlaying, playAyah, hifzRange, playbackSource } = useQuranAudio();

    const [showTafsir, setShowTafsir] = useState(() => expandedTafsirsRef.current.has(ayahData.number));
    const [showNotes, setShowNotes] = useState(() => expandedNotesRef.current.has(ayahData.number));
    const [revealAyahBlur, setRevealAyahBlur] = useState(false);

    useEffect(() => {
        if (!viewPrefs?.hifzBlurMode) setRevealAyahBlur(false);
    }, [viewPrefs?.hifzBlurMode, ayahData.number]);

    useEffect(() => {
        if (showTafsir) expandedTafsirsRef.current.add(ayahData.number);
        else expandedTafsirsRef.current.delete(ayahData.number);
    }, [showTafsir, ayahData.number]);

    useEffect(() => {
        if (showNotes) expandedNotesRef.current.add(ayahData.number);
        else expandedNotesRef.current.delete(ayahData.number);
    }, [showNotes, ayahData.number]);

    const noteRef = useRef(null);
    const popoverWrapRef = useRef(null);
    const ayahNumberRef = useRef(ayahData.number);
    ayahNumberRef.current = ayahData.number;
    const localNote = useAyahNoteText(ayahData.surahNumber, ayahData.numberInSurah);
    const [footnotes, setFootnotes] = useState(() => (
        cachedFootnotesRef.current.has(ayahData.number) ? getBoundedMapEntry(cachedFootnotesRef.current, ayahData.number) : null
    ));
    const [loadingFootnotes, setLoadingFootnotes] = useState(false);
    const [diyanetTafsir, setDiyanetTafsir] = useState(() => getBoundedMapEntry(cachedDiyanetRef.current, ayahData.number) || null);
    const [diyanetError, setDiyanetError] = useState(false);
    const [loadingDiyanet, setLoadingDiyanet] = useState(false);
    const diyanetAbortRef = useRef(null);

    const saveNote = useCallback((val, { immediate = false } = {}) => {
        saveAyahNote(ayahData, val, { immediate });
    }, [ayahData]);

    useEffect(() => {
        if (showNotes && noteRef.current) {
            requestAnimationFrame(() => {
                const rect = noteRef.current.getBoundingClientRect();
                if (rect.top < 0 || rect.bottom > window.innerHeight) {
                    markProgrammaticScroll(250);
                    noteRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
                }
            });
        }
    }, [showNotes]);

    const handleShare = () => {
        openShareCard(ayahData);
    };

    useEffect(() => {
        diyanetAbortRef.current?.abort();
        diyanetAbortRef.current = null;
        setFootnotes(cachedFootnotesRef.current.has(ayahData.number) ? getBoundedMapEntry(cachedFootnotesRef.current, ayahData.number) : null);
        setDiyanetTafsir(getBoundedMapEntry(cachedDiyanetRef.current, ayahData.number) || null);
        setDiyanetError(false);
        setLoadingDiyanet(false);
        return () => {
            diyanetAbortRef.current?.abort();
            diyanetAbortRef.current = null;
        };
    }, [ayahData.surahNumber, ayahData.numberInSurah, ayahData.number, cachedFootnotesRef, cachedDiyanetRef]);

    useEffect(() => {
        if (!showTafsir || footnotes !== null) return;
        // Leave footnotes as null while offline so reopening Tafsir after reconnecting retries cleanly
        if (!navigator.onLine) return;
        let cancelled = false;
        const controller = new AbortController();
        setLoadingFootnotes(true);
        fetchWithRetry(`https://api.acikkuran.com/surah/${ayahData.surahNumber}/verse/${ayahData.numberInSurah}?author=105`, { signal: controller.signal })
            .then(r => r.json())
            .then(data => {
                if (cancelled) return;
                const fetchedFootnotes = data?.data?.translation?.footnotes || [];
                setFootnotes(fetchedFootnotes);
                setBoundedMapEntry(cachedFootnotesRef.current, ayahData.number, fetchedFootnotes, 60);
            })
            .catch(err => {
                if (!cancelled && err?.name !== 'AbortError') console.error('Footnote error:', err);
            })
            .finally(() => {
                if (!cancelled) setLoadingFootnotes(false);
            });
        return () => {
            cancelled = true;
            controller.abort();
        };
    }, [showTafsir, ayahData.surahNumber, ayahData.numberInSurah, ayahData.number, footnotes, cachedFootnotesRef]);

    const fetchDiyanetTafsir = async () => {
        if (diyanetTafsir || loadingDiyanet) return;
        const targetAyahId = ayahData.number;
        diyanetAbortRef.current?.abort();
        const controller = new AbortController();
        diyanetAbortRef.current = controller;
        setLoadingDiyanet(true);
        setDiyanetError(false);
        try {
            const response = await fetch(`./data/tafsir/diyanet/${ayahData.surahNumber}.json`, { signal: controller.signal });
            if (!response.ok) throw new Error('Tefsir dosyası bulunamadı.');
            const resJson = await response.json();
            if (controller.signal.aborted) return;
            const ayahHtml = resJson[ayahData.numberInSurah];
            if (!ayahHtml) throw new Error('Bu ayetin tefsiri veritabanında yok.');
            const cleanHtml = DOMPurify.sanitize(ayahHtml, { USE_PROFILES: { html: true } });
            setBoundedMapEntry(cachedDiyanetRef.current, targetAyahId, cleanHtml, 60);
            if (ayahNumberRef.current === targetAyahId) setDiyanetTafsir(cleanHtml);
        } catch (err) {
            if (err?.name === 'AbortError' || controller.signal.aborted) return;
            console.error('Diyanet local fetch error:', err);
            if (ayahNumberRef.current === targetAyahId) {
                setDiyanetError(true);
            }
        } finally {
            if (diyanetAbortRef.current === controller) diyanetAbortRef.current = null;
            if (!controller.signal.aborted && ayahNumberRef.current === targetAyahId) setLoadingDiyanet(false);
        }
    };

    const renderTextWithMarkers = (text) => {
        if (!text) return '';
        const parts = text.split(/(\[\d+\]|\(\d+\))/g);
        return parts.map((part, i) => {
            if (part.match(/(\[\d+\]|\(\d+\))/)) {
                return (
                    <span
                        key={i}
                        className="inline-flex items-center justify-center w-5 h-5 ml-1 rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-[0.7rem] font-bold text-emerald-700 dark:text-emerald-400 cursor-pointer hover:bg-emerald-200 transition-colors"
                        onClick={(e) => { e.stopPropagation(); setShowTafsir(true); }}
                        title="Açıklamayı gör"
                    >
                        {part.replace(/[\[\]()]/g, '')}
                    </span>
                );
            }
            return highlightTerms?.length ? renderHighlightedText(part, highlightTerms, `m_${i}`) : part;
        });
    };

    const cardCtx = viewToPlaybackContext(context || viewMode);
    let isActive = false;
    if (activeAyah?.number === ayahData.number && playbackSource?.context === cardCtx) {
        if (cardCtx === 'playlist') {
            isActive = String(playbackSource.playlistId) === String(activePlaylist?.id);
        } else {
            isActive = true;
        }
    }

    const isInHifzRange = !!(
        cardCtx === 'reader'
        && hifzRange
        && Number(hifzRange.surahNumber) === Number(ayahData.surahNumber)
        && Number(ayahData.numberInSurah) >= hifzRange.startAyah
        && Number(ayahData.numberInSurah) <= hifzRange.endAyah
    );

    const isSelected = selectedAyahs.some(s => s.number === ayahData.number);

    const toggleSelect = useCallback(() => {
        setSelectedAyahs(prev => prev.some(item => item.number === ayahData.number)
            ? prev.filter(item => item.number !== ayahData.number)
            : [...prev, ayahData]);
    }, [ayahData, setSelectedAyahs]);

    const togglePlay = useCallback(
        () => playAyah(ayahData, { context: context || viewMode, queue: playbackQueue }),
        [ayahData, playAyah, context, viewMode, playbackQueue]
    );

    const [showModal, setShowModal] = useState(false);
    const [showBookmarkMenu, setShowBookmarkMenu] = useState(false);
    const [newPlaylist, setNewPlaylist] = useState('');
    const closeModal = useCallback(() => { markProgrammaticScroll(60); setShowModal(false); setNewPlaylist(''); }, []);
    const closeBookmarkMenu = useCallback(() => {
        markProgrammaticScroll(60);
        setShowBookmarkMenu(false);
    }, []);

    useEffect(() => {
        if (!showModal && !showBookmarkMenu) return;
        const onKeyDown = (e) => {
            if (e.key === 'Escape') {
                closeModal();
                closeBookmarkMenu();
            }
        };
        const onPointerDown = (e) => {
            if (popoverWrapRef.current && !popoverWrapRef.current.contains(e.target)) {
                closeModal();
                closeBookmarkMenu();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        document.addEventListener('pointerdown', onPointerDown, true);
        return () => {
            window.removeEventListener('keydown', onKeyDown);
            document.removeEventListener('pointerdown', onPointerDown, true);
        };
    }, [showModal, showBookmarkMenu, closeModal, closeBookmarkMenu]);

    const activeRibbonIds = RIBBON_SLOTS
        .filter(slot => ribbons?.[slot.id]?.number === ayahData.number)
        .map(slot => slot.id);
    const hasAnyBookmarkHere = bookmark?.number === ayahData.number || activeRibbonIds.length > 0;

    const handleAddToPlaylist = (playlistId) => {
        const playlist = playlists.find(p => String(p.id) === String(playlistId));
        const alreadyIn = playlist?.items.some(i => i.number === ayahData.number);
        if (!alreadyIn) {
            setPlaylists(prev => prev.map(p => String(p.id) === String(playlistId) ? { ...p, items: [...p.items, ayahData] } : p));
        }
        showToast(alreadyIn ? `Zaten '${playlist?.name}' listesinde.` : `'${playlist?.name}' listesine eklendi ✓`);
        closeModal();
    };

    const removeFromPlaylist = () => {
        if (!activePlaylist) return;
        setPlaylists(prev => prev.map(p =>
            String(p.id) === String(activePlaylist.id)
                ? { ...p, items: p.items.filter(i => i.number !== ayahData.number) }
                : p
        ));
    };

    // Resolve chosen Arabic script (Simple / Uthmani / Tajweed) & strip leading Bismillah on v1
    const scriptId = viewPrefs?.arabicScript || 'simple';
    const useAltScript = (context || viewMode) === 'reader'
        && scriptId !== 'simple'
        && Number(activeSurah?.number) === Number(ayahData.surahNumber)
        && !!scriptTexts?.[ayahData.numberInSurah];
    const isTajweed = useAltScript && scriptId === 'tajweed';
    const rawArabic = useAltScript ? scriptTexts[ayahData.numberInSurah] : ayahData.text;
    const { text: displayArabic, bismillahShown } = stripBismillahPrefix(
        rawArabic,
        ayahData.surahNumber,
        ayahData.numberInSurah
    );

    const sajdahLabel = getSajdahLabel(ayahData.surahNumber, ayahData.numberInSurah);
    const arabicFontFamily = getArabicFontMeta(viewPrefs?.arabicFont).fontFamily;

    // Partition translations into primary (visible on card) vs secondary (inside Tefsir accordion)
    const primaryTranslations = TRANSLATIONS_META.filter(t => viewPrefs?.translations?.[t.key]);
    const hiddenTranslations = TRANSLATIONS_META.filter(t => !viewPrefs?.translations?.[t.key]);
    const featuredPrimary = primaryTranslations.find(t => t.key === 'diyanet');
    const gridPrimary = primaryTranslations.filter(t => t.key !== 'diyanet');

    return (
        <div
            id={`ayah-${ayahData.number}`}
            className={`rounded-xl shadow-sm border mb-6 transition-all duration-300 ${
                isActive
                    ? 'bg-emerald-50 dark:bg-emerald-900/20 border-emerald-200 dark:border-emerald-700 ring-2 ring-emerald-400/50'
                    : isInHifzRange
                        ? 'bg-amber-50/40 dark:bg-amber-950/20 border-amber-300 dark:border-amber-800/60'
                        : 'bg-white dark:bg-black border-slate-200 dark:border-neutral-800'
            } ${isSelected ? 'ring-2 ring-emerald-500 bg-emerald-50/30 dark:bg-emerald-950/35' : ''}`}
        >
            {/* Header Strip (flex-wrap prevents right-edge clipping on 360px Playlist Detail!) */}
            <div className="rounded-t-xl bg-slate-50 dark:bg-black dark:border-b dark:border-neutral-800 px-3 sm:px-4 py-2.5 border-b border-slate-100 flex flex-wrap justify-between items-center gap-2">
                <div className="flex items-center gap-2 flex-wrap min-w-0">
                    <button
                        onClick={toggleSelect}
                        aria-label={isSelected ? 'Ayeti seçimden kaldır' : 'Ayeti seç'}
                        aria-pressed={isSelected}
                        className={`w-6 h-6 sm:w-7 sm:h-7 rounded border flex items-center justify-center transition-colors shadow-sm shrink-0 ${
                            isSelected
                                ? 'bg-emerald-600 border-emerald-600 text-white'
                                : 'border-gray-300 dark:border-gray-500 bg-white dark:bg-gray-700 hover:border-emerald-400'
                        }`}
                    >
                        {isSelected && <i className="fa-solid fa-check text-xs"></i>}
                    </button>
                    <span className="text-[0.8125rem] sm:text-sm font-bold text-emerald-700 dark:text-emerald-400 bg-emerald-100 dark:bg-emerald-900/30 px-2.5 py-1 rounded whitespace-nowrap">
                        {ayahData.surahName || getSurahNameTR(ayahData.surahNumber)} - {ayahData.numberInSurah}
                    </span>
                    {ayahData.page && (
                        <span className="hidden sm:inline text-xs sm:text-sm text-slate-500 dark:text-slate-400 font-medium whitespace-nowrap">
                            Cüz {ayahData.juz} · s.{ayahData.page}
                        </span>
                    )}
                    {isInHifzRange && (
                        <span className="text-xs font-bold bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 px-2 py-0.5 rounded border border-amber-200 dark:border-amber-800/50 whitespace-nowrap">
                            Hıfz
                        </span>
                    )}
                    {sajdahLabel && (
                        <span
                            data-testid="sajdah-badge"
                            title="Tilavet Secdesi Ayeti"
                            className="text-xs font-bold bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 px-2 py-0.5 rounded border border-rose-200 dark:border-rose-800/60 whitespace-nowrap"
                        >
                            ۩ {sajdahLabel}
                        </span>
                    )}
                </div>

                <div ref={popoverWrapRef} className="flex flex-wrap items-center justify-end gap-1 sm:gap-2 relative ml-auto">
                    {(context === 'search' || context === 'playlist_view') && (
                        <button
                            type="button"
                            onClick={() => jumpToSurahAyah(ayahData.surahNumber, ayahData.numberInSurah, { stopAudio: false })}
                            aria-label={`${ayahData.surahName || getSurahNameTR(ayahData.surahNumber)} ${ayahData.numberInSurah}. ayeti surede gör`}
                            title="Surede Gör"
                            className="w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/50 dark:text-emerald-400 border border-emerald-200/70 dark:border-emerald-800/50 hover:bg-emerald-100 transition-colors"
                        >
                            <i className="fa-solid fa-arrow-right-to-bracket text-sm"></i>
                        </button>
                    )}
                    <button onClick={handleShare} aria-label="Ayeti paylaş" className="w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center rounded-full bg-slate-200 text-slate-600 dark:bg-gray-700 dark:text-slate-300 hover:bg-emerald-100 hover:text-emerald-600" title="Paylaş">
                        <i className="fa-solid fa-share-nodes text-sm"></i>
                    </button>
                    <button
                        type="button"
                        onClick={() => setShowBookmarkMenu(prev => { if (!prev) setShowModal(false); return !prev; })}
                        aria-label="Yer imi ve ayraç kaydet"
                        aria-expanded={showBookmarkMenu}
                        title="Yer İmi & Ayraçlar (Hatim / Ezber / Ders)"
                        className={`w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center rounded-full transition-colors ${
                            hasAnyBookmarkHere
                                ? 'bg-emerald-100 text-emerald-600 dark:bg-emerald-900/40 dark:text-emerald-400'
                                : 'bg-slate-200 text-slate-600 dark:bg-gray-700 dark:text-slate-300 hover:bg-emerald-100 hover:text-emerald-600'
                        }`}
                    >
                        <i className="fa-solid fa-bookmark text-sm"></i>
                    </button>

                    {/* Multi-Ribbon Bookmark Popover (B3) */}
                    {showBookmarkMenu && (
                        <div
                            data-testid="bookmark-ribbon-menu"
                            className="absolute right-0 top-9 z-50 w-52 max-w-[calc(100vw-2rem)] bg-white dark:bg-black rounded-lg shadow-xl border border-gray-200 dark:border-neutral-800 p-2 fade-in"
                        >
                                <div className="flex justify-between items-center mb-1.5 pb-1.5 border-b dark:border-neutral-800">
                                    <span className="text-xs font-bold dark:text-slate-100">Yer İmi & Ayraçlar</span>
                                    <button type="button" onClick={closeBookmarkMenu} aria-label="Yer imi menüsünü kapat">
                                        <i className="fa-solid fa-xmark text-gray-400 dark:text-slate-400 text-xs"></i>
                                    </button>
                                </div>
                                <div className="space-y-1">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            const newBookmark = {
                                                surah: ayahData.surahName || getSurahNameTR(ayahData.surahNumber) || '',
                                                number: ayahData.number,
                                                numberInSurah: ayahData.numberInSurah,
                                                surahNumber: ayahData.surahNumber
                                            };
                                            setBookmark(newBookmark);
                                            safeStorage.setItem('quran_bookmark', JSON.stringify(newBookmark));
                                            showToast(`Son Okunan kaydedildi: ${newBookmark.surah} ${ayahData.numberInSurah}. Ayet ✓`);
                                            closeBookmarkMenu();
                                        }}
                                        className={`w-full text-left text-xs px-2 py-1.5 rounded flex items-center justify-between gap-2 transition-colors ${
                                            bookmark?.number === ayahData.number
                                                ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 font-bold'
                                                : 'text-gray-700 dark:text-gray-200 hover:bg-slate-50 dark:hover:bg-neutral-900'
                                        }`}
                                    >
                                        <span className="flex items-center gap-2">
                                            <i className="fa-solid fa-bookmark text-xs text-emerald-600"></i>
                                            Son Okunan
                                        </span>
                                        {bookmark?.number === ayahData.number && <i className="fa-solid fa-check text-xs"></i>}
                                    </button>
                                    {RIBBON_SLOTS.map(slot => {
                                        const isOnThis = ribbons?.[slot.id]?.number === ayahData.number;
                                        return (
                                            <button
                                                key={slot.id}
                                                type="button"
                                                onClick={() => {
                                                    if (isOnThis) {
                                                        clearRibbonBookmark(slot.id);
                                                        showToast(`${slot.label} ayracı kaldırıldı.`);
                                                    } else {
                                                        setRibbonBookmark(slot.id, ayahData);
                                                        showToast(`${slot.label} ayracı: ${ayahData.surahName || getSurahNameTR(ayahData.surahNumber)} ${ayahData.numberInSurah}. Ayet ✓`);
                                                    }
                                                    closeBookmarkMenu();
                                                }}
                                                className={`w-full text-left text-xs px-2 py-1.5 rounded flex items-center justify-between gap-2 transition-colors ${
                                                    isOnThis
                                                        ? 'bg-slate-100 dark:bg-neutral-900 font-bold text-slate-900 dark:text-white'
                                                        : 'text-gray-700 dark:text-gray-200 hover:bg-slate-50 dark:hover:bg-neutral-900'
                                                }`}
                                            >
                                                <span className="flex items-center gap-2">
                                                    <span className={`w-2.5 h-2.5 rounded-full ${slot.dotClass}`}></span>
                                                    {slot.label} Ayracı
                                                </span>
                                                {isOnThis && <i className="fa-solid fa-check text-xs text-emerald-600"></i>}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                    )}
                    <button
                        onClick={() => setShowNotes(!showNotes)}
                        aria-label={showNotes ? 'Notları gizle' : 'Not al'}
                        aria-expanded={showNotes}
                        className={`w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center rounded-full transition-colors ${
                            localNote
                                ? 'bg-amber-100 text-amber-600 dark:bg-amber-900/40 dark:text-amber-500'
                                : 'bg-slate-200 text-slate-600 dark:bg-gray-700 dark:text-slate-300 hover:bg-amber-100 hover:text-amber-600'
                        }`}
                        title="Not Al"
                    >
                        <i className={`fa-solid ${localNote ? 'fa-comment' : 'fa-pen-to-square'} text-sm`}></i>
                    </button>
                    {context === 'playlist_view' ? (
                        <>
                            {!activePlaylist?.isCurated && playlistIndex >= 0 && playlistTotal > 1 && (
                                <div className="inline-flex items-center gap-1">
                                    <button
                                        type="button"
                                        disabled={playlistIndex <= 0}
                                        onClick={() => movePlaylistItem(activePlaylist.id, playlistIndex, playlistIndex - 1)}
                                        aria-label="Yukarı taşı"
                                        title="Yukarı taşı"
                                        className="w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center rounded-full bg-slate-200 dark:bg-gray-700 text-slate-600 dark:text-slate-300 hover:bg-emerald-100 hover:text-emerald-700 disabled:opacity-35 transition-colors"
                                    >
                                        <i className="fa-solid fa-chevron-up text-xs"></i>
                                    </button>
                                    <button
                                        type="button"
                                        disabled={playlistIndex >= playlistTotal - 1}
                                        onClick={() => movePlaylistItem(activePlaylist.id, playlistIndex, playlistIndex + 1)}
                                        aria-label="Aşağı taşı"
                                        title="Aşağı taşı"
                                        className="w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center rounded-full bg-slate-200 dark:bg-gray-700 text-slate-600 dark:text-slate-300 hover:bg-emerald-100 hover:text-emerald-700 disabled:opacity-35 transition-colors"
                                    >
                                        <i className="fa-solid fa-chevron-down text-xs"></i>
                                    </button>
                                </div>
                            )}
                            {!activePlaylist?.isCurated && (
                                <button onClick={removeFromPlaylist} aria-label="Listeden kaldır" className="w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center rounded-full bg-red-100 text-red-600 hover:bg-red-200 transition-colors" title="Listeden kaldır">
                                    <i className="fa-solid fa-eraser text-sm"></i>
                                </button>
                            )}
                        </>
                    ) : (
                        <button onClick={() => setShowModal(prev => { if (!prev) setShowBookmarkMenu(false); return !prev; })} aria-label="Listeye ekle" className="w-8 h-8 sm:w-9 sm:h-9 flex items-center justify-center rounded-full bg-slate-200 text-slate-600 dark:bg-gray-700 dark:text-slate-300 hover:bg-emerald-100 hover:text-emerald-600" title="Listeye Ekle">
                            <i className="fa-solid fa-folder-plus text-sm"></i>
                        </button>
                    )}
                    <button
                        onClick={togglePlay}
                        className={`flex items-center gap-1.5 min-h-[2rem] sm:min-h-[2.25rem] px-3 sm:px-3.5 py-1.5 rounded-full text-[0.8125rem] sm:text-sm font-semibold whitespace-nowrap transition-colors ${
                            isActive && isPlaying
                                ? 'bg-amber-100 text-amber-700 animate-pulse'
                                : 'bg-slate-200 text-slate-700 hover:bg-emerald-100 hover:text-emerald-700 dark:bg-gray-700 dark:text-slate-300'
                        }`}
                    >
                        {isActive && isPlaying ? <><i className="fa-solid fa-pause"></i> Dur</> : <><i className="fa-solid fa-play"></i> Dinle</>}
                    </button>

                    {/* Mini Playlist Popover */}
                    {showModal && (
                        <div data-testid="ayah-playlist-menu" className="absolute right-0 top-9 z-50 w-48 max-w-[calc(100vw-2rem)] bg-white dark:bg-black rounded-lg shadow-xl border border-gray-200 dark:border-neutral-800 p-2 fade-in">
                                <div className="flex justify-between items-center mb-2 pb-2 border-b dark:border-neutral-800">
                                    <span className="text-xs font-bold dark:text-slate-100">Listeye Ekle</span>
                                    <button onClick={closeModal} aria-label="Listeye ekle menüsünü kapat"><i className="fa-solid fa-xmark text-gray-400 dark:text-slate-400"></i></button>
                                </div>
                                <ul className="max-h-32 overflow-y-auto mb-2">
                                    {playlists.map(p => {
                                        const alreadyAdded = p.items.some(i => i.number === ayahData.number);
                                        return (
                                            <li key={p.id}>
                                                <button
                                                    onClick={() => handleAddToPlaylist(p.id)}
                                                    className={`w-full text-left text-xs p-1.5 hover:bg-emerald-50 dark:hover:bg-gray-700 rounded truncate flex items-center justify-between gap-1 ${
                                                        alreadyAdded ? 'text-emerald-600 dark:text-emerald-400' : 'text-gray-700 dark:text-gray-300'
                                                    }`}
                                                >
                                                    <span className="truncate">{p.name}</span>
                                                    {alreadyAdded && <i className="fa-solid fa-check text-xs shrink-0"></i>}
                                                </button>
                                            </li>
                                        );
                                    })}
                                </ul>
                                <div className="flex gap-1">
                                    <input
                                        type="text"
                                        value={newPlaylist}
                                        onChange={(e) => setNewPlaylist(e.target.value)}
                                        onKeyDown={(e) => {
                                            if (e.key === 'Enter' && newPlaylist.trim()) {
                                                const trimmed = newPlaylist.trim();
                                                const p = { id: Date.now() + Math.floor(Math.random() * 1000), name: trimmed, items: [ayahData] };
                                                setPlaylists(prev => [...prev, p]);
                                                showToast(`'${trimmed}' listesi oluşturuldu ve ayet eklendi ✓`);
                                                closeModal();
                                            }
                                        }}
                                        placeholder="Yeni Liste"
                                        aria-label="Yeni liste adı"
                                        className="w-full text-xs p-1 bg-white border border-gray-200 rounded outline-none focus:ring-1 focus:ring-emerald-500 dark:bg-neutral-800 dark:border-neutral-700 dark:text-white"
                                    />
                                    <button
                                        onClick={() => {
                                            const trimmed = newPlaylist.trim();
                                            if (trimmed) {
                                                const p = { id: Date.now() + Math.floor(Math.random() * 1000), name: trimmed, items: [ayahData] };
                                                setPlaylists(prev => [...prev, p]);
                                                showToast(`'${trimmed}' listesi oluşturuldu ve ayet eklendi ✓`);
                                                closeModal();
                                            }
                                        }}
                                        aria-label="Yeni liste oluştur ve ekle"
                                        className="bg-emerald-600 text-white px-2 rounded hover:bg-emerald-700"
                                    >
                                        <i className="fa-solid fa-plus text-xs"></i>
                                    </button>
                                </div>
                            </div>
                    )}
                </div>
            </div>

            {/* Body */}
            <div className="p-5 sm:p-6">
                {viewPrefs.showArabic && (
                    <div data-ayah-section="arabic" className="text-right mb-6 leading-loose" dir="rtl">
                        <div className="space-y-2">
                            {bismillahShown && (
                                <div className="text-center mb-6 font-arabic text-emerald-600 dark:text-emerald-400 opacity-80" style={{ fontFamily: arabicFontFamily, fontSize: `${fontSize * 1.8}px` }}>
                                    {BISMILLAH_PREFIX}
                                </div>
                            )}
                            {viewPrefs?.hifzBlurMode && (
                                <div dir="ltr" className="flex justify-end mb-1">
                                    <button
                                        type="button"
                                        data-testid="ayah-reveal-btn"
                                        onClick={() => setRevealAyahBlur(prev => !prev)}
                                        className="text-xs font-bold px-3 py-1 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 border border-amber-200 dark:border-amber-800 hover:bg-amber-200 transition-colors"
                                    >
                                        <i className={`fa-solid ${revealAyahBlur ? 'fa-eye-slash' : 'fa-eye'} mr-1`}></i>
                                        {revealAyahBlur ? 'Ayeti Gizle' : 'Tüm Ayeti Göster'}
                                    </button>
                                </div>
                            )}
                            <ArabicVerseText
                                rawText={displayArabic}
                                surahNumber={ayahData.surahNumber}
                                numberInSurah={ayahData.numberInSurah}
                                isTajweed={isTajweed}
                                isActive={isActive}
                                isPlaying={isPlaying}
                                fontSize={fontSize}
                                forceRevealAll={revealAyahBlur}
                            />
                        </div>
                    </div>
                )}

                {viewPrefs.showTransliteration && (
                    <div data-ayah-section="transliteration" className="mb-6 p-3 bg-slate-50 dark:bg-gray-800/60 rounded-lg border-l-4 border-slate-300 dark:border-gray-500">
                        <h3 className="text-xs sm:text-[0.8125rem] uppercase tracking-wider text-slate-500 dark:text-slate-300 mb-1 font-bold">Türkçe Okunuş</h3>
                        <p className="italic text-slate-600 dark:text-slate-200" style={{ fontSize: `${fontSize - 2}px` }}>
                            {highlightTerms?.length ? renderHighlightedText(ayahData.transliteration, highlightTerms, 'tr') : ayahData.transliteration}
                        </p>
                    </div>
                )}

                {primaryTranslations.length > 0 && (
                    <div className="grid grid-cols-1 gap-4">
                        {featuredPrimary && (
                            <div data-ayah-section="first-meal" className="p-4 rounded-lg bg-emerald-50/50 dark:bg-emerald-900/10 border border-emerald-100 dark:border-emerald-900/30">
                                <h3 className="text-xs sm:text-[0.8125rem] font-bold text-emerald-700 dark:text-emerald-500 mb-2 flex items-center gap-1">{featuredPrimary.label}</h3>
                                <p className="text-slate-800 dark:text-slate-200 leading-relaxed" style={{ fontSize: `${fontSize}px` }}>
                                    {renderTextWithMarkers(ayahData.diyanet)}
                                </p>
                            </div>
                        )}
                        {gridPrimary.length > 0 && (
                            <div className={`grid grid-cols-1 ${gridPrimary.length > 1 ? 'md:grid-cols-2' : ''} gap-4`}>
                                {gridPrimary.map((t, idx) => (
                                    <div key={t.key} data-ayah-section={!featuredPrimary && idx === 0 ? 'first-meal' : undefined} className="p-4 rounded-lg bg-slate-50 dark:bg-gray-800/60 border border-slate-100 dark:border-neutral-700">
                                        <h3 className="text-xs sm:text-[0.8125rem] font-bold text-slate-500 dark:text-slate-300 mb-2">{t.label}</h3>
                                        <p className="text-slate-600 dark:text-slate-200 leading-relaxed" style={{ fontSize: `${fontSize - 1}px` }}>
                                            {highlightTerms?.length ? renderHighlightedText(ayahData[t.key], highlightTerms, t.key) : ayahData[t.key]}
                                        </p>
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )}

                <div className="mt-5 flex justify-center border-t border-slate-100 dark:border-neutral-800 pt-5">
                    <button
                        onClick={() => setShowTafsir(!showTafsir)}
                        className={`flex items-center gap-2 px-4 py-1.5 rounded-full text-xs font-medium transition-colors border ${
                            showTafsir
                                ? 'bg-emerald-50 text-emerald-600 border-emerald-200 dark:bg-emerald-900/30 dark:border-emerald-800/50 dark:text-emerald-400'
                                : 'bg-white text-slate-500 border-slate-200 hover:bg-slate-50 hover:text-emerald-600 dark:bg-transparent dark:border-neutral-700 dark:text-slate-400 dark:hover:bg-neutral-800'
                        }`}
                    >
                        <i className={`fa-solid ${showTafsir ? 'fa-chevron-up' : 'fa-book-open'}`}></i>
                        {showTafsir
                            ? (hiddenTranslations.length > 0 ? 'Tefsir ve Mealleri Gizle' : 'Tefsiri Gizle')
                            : (hiddenTranslations.length > 0 ? `Tefsir ve Diğer ${hiddenTranslations.length} Meali Gör` : 'Tefsir ve Açıklamaları Gör')
                        }
                    </button>
                </div>

                {showNotes && (
                    <div ref={noteRef} className="mt-6 p-4 rounded-lg bg-amber-50/50 dark:bg-amber-900/10 border border-amber-100 dark:border-amber-900/20">
                        <div className="flex justify-between items-center mb-2">
                            <h3 className="text-xs font-bold text-amber-700 dark:text-amber-500 flex items-center gap-2">
                                <i className="fa-solid fa-pen-nib"></i> Notunuz
                            </h3>
                            {localNote && (
                                <button
                                    onClick={() => saveNote('', { immediate: true })}
                                    aria-label="Notu sil"
                                    className="w-8 h-8 rounded-full flex items-center justify-center text-red-500 bg-red-50 hover:bg-red-100 dark:text-red-400 dark:bg-red-950/40 dark:hover:bg-red-900/50 border border-red-200/50 dark:border-red-800/30 hover:scale-105 active:scale-95 transition-all shadow-sm"
                                    title="Notu sil"
                                >
                                    <i className="fa-solid fa-eraser text-sm"></i>
                                </button>
                            )}
                        </div>
                        <textarea
                            value={localNote}
                            onChange={(e) => saveNote(e.target.value)}
                            onBlur={flushPendingNotes}
                            aria-label="Ayet notunuz"
                            placeholder="Notlarınızı buraya yazabilirsiniz..."
                            className="w-full h-24 p-3 text-sm bg-white dark:bg-gray-800 border border-amber-200 dark:border-amber-900/30 rounded focus:ring-2 focus:ring-amber-500 outline-none resize-none dark:text-slate-200"
                        />
                    </div>
                )}

                {showTafsir && (
                    <div className="mt-6 space-y-4 pt-4 border-t dark:border-neutral-800">
                        {hiddenTranslations.length > 0 && (
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                                {hiddenTranslations.map(t => (
                                    <div key={t.key} className="p-4 rounded-lg bg-slate-50 dark:bg-gray-800/60 border border-slate-100 dark:border-neutral-700">
                                        <h3 className="text-xs font-bold text-emerald-600 dark:text-emerald-400 mb-2">{t.label}</h3>
                                        <p className="text-slate-600 dark:text-slate-200 leading-relaxed" style={{ fontSize: `${fontSize - 1}px` }}>
                                            {t.key === 'diyanet'
                                                ? renderTextWithMarkers(ayahData.diyanet)
                                                : (highlightTerms?.length ? renderHighlightedText(ayahData[t.key], highlightTerms, `h_${t.key}`) : ayahData[t.key])}
                                        </p>
                                    </div>
                                ))}
                            </div>
                        )}

                        {loadingFootnotes ? (
                            <div className="text-center p-2"><i className="fa-solid fa-spinner fa-spin text-emerald-500"></i></div>
                        ) : footnotes && footnotes.length > 0 && (
                            <div className="space-y-2">
                                <h3 className="text-xs font-bold text-emerald-600 flex items-center gap-2">
                                    <i className="fa-solid fa-circle-info"></i> Açıklamalar
                                </h3>
                                {footnotes.map((fn, idx) => (
                                    <div key={idx} className="p-3 rounded bg-emerald-50/50 dark:bg-emerald-900/20 border border-emerald-100/50 dark:border-emerald-800/50 text-sm text-slate-700 dark:text-slate-200">
                                        {fn.text}
                                    </div>
                                ))}
                            </div>
                        )}

                        <div className="p-5 border-t border-neutral-200/50 dark:border-neutral-700/50 bg-slate-50 dark:bg-[#151515] rounded-lg">
                            <h3 className="font-bold text-sm text-slate-800 dark:text-slate-100 mb-3 flex items-center gap-2">
                                <i className="fa-solid fa-book-open-reader text-emerald-600 dark:text-emerald-500"></i>
                                <span>Diyanet Kur'an Yolu Tefsiri</span>
                            </h3>
                            {loadingDiyanet ? (
                                <div className="flex items-center justify-center gap-2 text-xs text-emerald-600 py-6 bg-emerald-50 dark:bg-emerald-900/10 rounded-lg border border-emerald-100 dark:border-emerald-900/30">
                                    <i className="fa-solid fa-spinner fa-spin"></i> Tefsir metni çekiliyor...
                                </div>
                            ) : diyanetTafsir ? (
                                <div
                                    className="tafsir-prose max-w-none text-slate-700 dark:text-slate-300 bg-white dark:bg-gray-800/40 p-4 rounded-lg border dark:border-neutral-800 max-h-96 overflow-y-auto custom-scrollbar"
                                    dangerouslySetInnerHTML={{ __html: diyanetTafsir }}
                                />
                            ) : (
                                <div className="space-y-2">
                                    {diyanetError && (
                                        <p className="text-xs text-red-500 dark:text-red-400">
                                            Tefsir metni yüklenemedi. İnternet bağlantınızı kontrol edip tekrar deneyebilirsiniz.
                                        </p>
                                    )}
                                    <button
                                        onClick={fetchDiyanetTafsir}
                                        className="w-full flex items-center justify-center gap-2 p-3 rounded-lg bg-emerald-600 text-white hover:bg-emerald-700 transition-colors text-xs font-bold shadow-sm active:scale-[0.99]"
                                    >
                                        <i className={`fa-solid ${diyanetError ? 'fa-rotate-right' : 'fa-cloud-arrow-down'}`}></i>
                                        {diyanetError ? 'Tekrar Dene' : 'Tefsir Metnini Buraya Getir'}
                                    </button>
                                </div>
                            )}
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
});

export default AyahCard;
