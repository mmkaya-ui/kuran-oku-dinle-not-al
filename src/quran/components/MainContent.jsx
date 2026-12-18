import React, { Suspense, useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { useQuranPrefs, useQuranDownload, useQuranData, useQuranAudio } from '../QuranContext.jsx';
import {
    AYAH_COUNTS,
    REVELATION_ORDER_MAP,
    RIBBON_SLOTS,
    findVisibleAyahElement,
    getSurahAliasesForNumber,
    getSurahNameAR,
    getSurahNameTR,
    matchesSearchTerms,
    normalizeText,
    parseSearchQuery,
    parseSurahAyahCoord
} from '../constants.js';
import { formatBytes } from '../offlineManager.js';
import { clearProgrammaticScroll, isGliding, isProgrammaticScrollActive, markProgrammaticScroll, markUserManualScroll, scrollToAyahElement, takeJumpLanding } from '../scrollUtils.js';
import { TAJWEED_LEGEND } from '../tajweedParser.js';
import AyahCard from './AyahCard.jsx';
import DataCareStrip from './DataCareStrip.jsx';
import { ChunkErrorBoundary } from './ErrorBoundary.jsx';
import FlowReadingView from './FlowReadingView.jsx';
import { lazyWithRetry } from '../lazyWithRetry.jsx';

// Lazy-loaded secondary tabs (keeps initial QuranApp chunk lean while preserving Keep-Alive after first visit)
const MyNotesView = lazyWithRetry(() => import('./MyNotesView.jsx'));
const PlaylistsView = lazyWithRetry(() => import('./PlaylistsView.jsx'));

const ViewFallback = () => (
    <div className="flex items-center justify-center py-12 text-emerald-600 dark:text-emerald-400">
        <i className="fa-solid fa-circle-notch fa-spin text-lg"></i>
    </div>
);

const InfiniteScrollTrigger = ({ onIntersect }) => {
    const ref = useRef();
    const callbackRef = useRef(onIntersect);
    callbackRef.current = onIntersect;

    useEffect(() => {
        if (!ref.current) return;
        const observer = new IntersectionObserver(([entry]) => {
            if (entry.isIntersecting) callbackRef.current?.();
        }, { threshold: 0.1, rootMargin: '100px' });
        observer.observe(ref.current);
        return () => observer.disconnect();
    }, []);
    return <div ref={ref} className="h-10 w-full flex justify-center items-center" aria-hidden="true"><i className="fa-solid fa-ellipsis fa-fade text-emerald-500"></i></div>;
};

const MainContent = ({ onOpenMobileSidebar, mobileHeaderHidden = false, setMobileHeaderHidden, ignoreHeaderScrollUntilRef }) => {
    const {
        sortType, setSortType, hatimSurahs, toggleSurahRead,
        viewPrefs, setViewPrefs, showToast,
        offlineManifest, downloadSurahOffline
    } = useQuranPrefs();
    const { downloadingSurah, bulkDownload } = useQuranDownload();
    const {
        viewMode, activeSurah, ayahs,
        searching, handleSearch, exitSearch, jumpToSurahAyah, currentSearchTerm, searchTerms,
        allSearchMatches, searchSurahFilter, setSearchSurahFilter, searchSuggestions,
        rawMatches, detailedResults, loadMoreSearchResults,
        loading: surahLoading, loadingText, fetchError: surahError, activePlaylist, closePlaylist, setPlaylists, renamePlaylist,
        selectedAyahs, setSelectedAyahs, bookmark, ribbons, clearRibbonBookmark, fetchSurah, surahs, sortedSurahs,
        displayLimit, setDisplayLimit, playlistLimit, setPlaylistLimit, jumpTargetRef, skipDisplayResetRef, scrollPositionsRef, keepPlaceRef,
        currentMushafPage, goToNextPage, goToPrevPage
    } = useQuranData();
    const { activeAyah, isPlaying, playAyah, closePlayer, playbackContextRef, playbackPlaylistRef, autoScrollEnabled, activeReciter } = useQuranAudio();

    // A surah that is still loading, or failed to, concerns the reader alone: lists and notes stay on the screen
    const loading = surahLoading && viewMode === 'reader';
    const fetchError = viewMode === 'reader' ? surahError : null;

    const [playlistSearchQuery, setPlaylistSearchQuery] = useState('');
    const [renamingPlaylist, setRenamingPlaylist] = useState(false);
    const [renameDraft, setRenameDraft] = useState('');
    const playlistSearchTerms = useMemo(() => parseSearchQuery(playlistSearchQuery), [playlistSearchQuery]);

    // Keep-Alive Notes & Lists after first visit so returning restores exact scroll position instantly
    const visitedViewsRef = useRef({});
    if (viewMode === 'my_notes' || viewMode === 'playlists_list') visitedViewsRef.current[viewMode] = true;

    const lastScrolledAyah = useRef(scrollPositionsRef.current.reader > 0 ? activeAyah?.number : null);
    const prevActiveAyahNumRef = useRef(activeAyah?.number ?? null);
    const prevAyahChangedFromRef = useRef(null);
    const [showMobileSelect, setShowMobileSelect] = useState(true);
    const lastScrollY = useRef(0);
    const anchorYRef = useRef(0);
    const lastDirRef = useRef(0);
    const prevMaxScrollRef = useRef(0);

    useEffect(() => {
        setShowMobileSelect(!mobileHeaderHidden);
    }, [mobileHeaderHidden]);

    // Sync scroll tracking baselines whenever switching tabs or surahs so restored scrollTop never triggers a false header collapse
    useEffect(() => {
        const mainScroll = document.getElementById('main-scroll');
        if (!mainScroll) return;
        const y = Math.max(0, mainScroll.scrollTop || 0);
        lastScrollY.current = y;
        anchorYRef.current = y;
        prevMaxScrollRef.current = Math.max(0, mainScroll.scrollHeight - mainScroll.clientHeight);
        lastDirRef.current = 0;
    }, [viewMode, activeSurah?.number]);

    useEffect(() => {
        const mainScroll = document.getElementById('main-scroll');
        if (!mainScroll) return;

        lastScrollY.current = Math.max(0, mainScroll.scrollTop || 0);
        anchorYRef.current = lastScrollY.current;
        prevMaxScrollRef.current = Math.max(0, mainScroll.scrollHeight - mainScroll.clientHeight);
        lastDirRef.current = 0;

        const handleScroll = () => {
            const maxScroll = Math.max(0, mainScroll.scrollHeight - mainScroll.clientHeight);
            const y = Math.max(0, Math.min(mainScroll.scrollTop, maxScroll));

            // Count only from where the app itself jumped to, however late the browser reports that jump
            const landing = takeJumpLanding();
            if (landing !== null) {
                lastScrollY.current = landing;
                anchorYRef.current = landing;
                lastDirRef.current = 0;
            }

            const gliding = isGliding(y);
            if (gliding || isProgrammaticScrollActive()) {
                lastScrollY.current = y;
                anchorYRef.current = y;
                prevMaxScrollRef.current = maxScroll;
                lastDirRef.current = 0;
                return;
            }

            const step = y - lastScrollY.current;
            const inHeaderGrace = Date.now() < (ignoreHeaderScrollUntilRef?.current || 0);
            const isBottomClampBounce = step < 0 && maxScroll < prevMaxScrollRef.current - 4 && y >= maxScroll - 8;
            if (inHeaderGrace && y > 20 && (Math.abs(step) < 12 || isBottomClampBounce)) {
                lastScrollY.current = y;
                anchorYRef.current = y;
                prevMaxScrollRef.current = maxScroll;
                lastDirRef.current = 0;
                return;
            }

            if (Math.abs(step) >= 4) {
                markUserManualScroll(2500);
            }

            if (y <= 20) {
                setShowMobileSelect(true);
                setMobileHeaderHidden?.(false, { graceMs: 0, byUser: true });
                lastScrollY.current = y;
                anchorYRef.current = y;
                prevMaxScrollRef.current = maxScroll;
                lastDirRef.current = 0;
                return;
            }

            if (step === 0) {
                prevMaxScrollRef.current = maxScroll;
                return;
            }

            const dir = step > 0 ? 1 : -1;
            if (dir !== lastDirRef.current) {
                lastDirRef.current = dir;
                anchorYRef.current = lastScrollY.current;
            }

            const run = y - anchorYRef.current;
            if (dir === 1 && y > 140 && run >= 32) {
                setShowMobileSelect(false);
                setMobileHeaderHidden?.(true, { graceMs: 360, byUser: true });
                anchorYRef.current = y;
            } else if (dir === -1 && run <= -12) {
                setShowMobileSelect(true);
                setMobileHeaderHidden?.(false, { graceMs: 360, byUser: true });
                anchorYRef.current = y;
            }

            lastScrollY.current = y;
            prevMaxScrollRef.current = maxScroll;
        };

        const onUserGesture = () => clearProgrammaticScroll();
        mainScroll.addEventListener('scroll', handleScroll, { passive: true });
        mainScroll.addEventListener('touchstart', onUserGesture, { passive: true });
        mainScroll.addEventListener('wheel', onUserGesture, { passive: true });
        return () => {
            mainScroll.removeEventListener('scroll', handleScroll);
            mainScroll.removeEventListener('touchstart', onUserGesture);
            mainScroll.removeEventListener('wheel', onUserGesture);
        };
    }, [setMobileHeaderHidden, ignoreHeaderScrollUntilRef]);

    // A newly opened surah starts at its beginning (or where Back returns to), not at the verse that was looked at last.
    // Only a running recitation is followed there
    const isPlaceKept = () => {
        const kept = keepPlaceRef.current;
        if (!kept) return false;
        const active = activeAyah?.number ?? null;
        if (kept.ayah === undefined) kept.ayah = active;
        if (kept.ayah === active) return true;
        keepPlaceRef.current = null; // the recitation went on to another verse: it is followed again
        return false;
    };
    useEffect(() => {
        lastScrolledAyah.current = isPlaying && !isPlaceKept() ? null : (activeAyah?.number ?? null);
    }, [activeSurah?.number]);

    // Filter items inside the opened playlist / collection (instant local search: Surah, Ayah, 6 meals, okunuş, harekesiz Arapça)
    const filteredPlaylistItems = useMemo(() => {
        const items = activePlaylist?.items || [];
        const raw = playlistSearchQuery.trim();
        if (!raw) return items;

        const parsedCoord = parseSurahAyahCoord(raw);
        const coordSurahId = parsedCoord?.surahId || null;
        const coordAyahNum = parsedCoord?.ayahNum || null;

        return items.filter(item => {
            const sNum = Number(item.surahNumber || item.surah?.number || 0);
            const aNum = Number(item.numberInSurah || 0);
            if (coordSurahId && coordAyahNum && sNum === coordSurahId && aNum === coordAyahNum) {
                return true;
            }
            const aliasStr = sNum ? getSurahAliasesForNumber(sNum).join(' ') : '';
            const haystack = normalizeText([
                item.surahName || (sNum ? getSurahNameTR(sNum) : ''),
                aliasStr,
                String(aNum || ''),
                item.text || '',
                item.transliteration || '',
                item.diyanet || '',
                item.yazir || '',
                item.ates || '',
                item.ozturk || '',
                item.yildirim || '',
                item.yuksel || ''
            ].join(' '));
            return matchesSearchTerms(haystack, playlistSearchTerms);
        });
    }, [activePlaylist, playlistSearchQuery, playlistSearchTerms]);

    // Auto-scroll to active ayah ONLY inside the view where playback was started (zero cross-view overlap)
    useEffect(() => {
        if (!activeAyah) {
            prevActiveAyahNumRef.current = null;
            prevAyahChangedFromRef.current = null;
            return;
        }
        if (prevActiveAyahNumRef.current !== activeAyah.number) {
            prevAyahChangedFromRef.current = prevActiveAyahNumRef.current;
            prevActiveAyahNumRef.current = activeAyah.number;
        }
        const playbackCtx = playbackContextRef.current;
        const viewCtx = viewMode === 'playlist_view' ? 'playlist' : viewMode;
        const playlistMismatch = viewMode === 'playlist_view' && String(playbackPlaylistRef.current?.id) !== String(activePlaylist?.id);
        if (playbackCtx !== viewCtx || playlistMismatch) {
            lastScrolledAyah.current = activeAyah.number;
            return;
        }
        if (viewMode === 'reader' && Number(activeAyah.surahNumber) !== Number(activeSurah?.number)) {
            lastScrolledAyah.current = activeAyah.number;
            return;
        }
        if (viewMode === 'reader' && isPlaceKept()) {
            lastScrolledAyah.current = activeAyah.number;
            return;
        }
        if (viewMode === 'reader') {
            const idx = ayahs.findIndex(a => a.number === activeAyah.number);
            if (idx !== -1 && idx >= displayLimit) {
                setDisplayLimit(idx + 5);
                return;
            }
        } else if (viewMode === 'playlist_view' && activePlaylist) {
            const listToCheck = playlistSearchQuery.trim() ? filteredPlaylistItems : (activePlaylist.items || []);
            const idx = listToCheck.findIndex(a => Number(a.number) === Number(activeAyah.number));
            if (idx !== -1 && idx >= playlistLimit) {
                setPlaylistLimit(idx + 5);
                return;
            }
        }
        if (activeAyah.number !== lastScrolledAyah.current) {
            const hadPreviousAyah = prevAyahChangedFromRef.current !== null && prevAyahChangedFromRef.current !== activeAyah.number;
            if (!autoScrollEnabled) {
                lastScrolledAyah.current = activeAyah.number;
                return;
            }
            markProgrammaticScroll(250);
            const isAutoFollow = !!(hadPreviousAyah && isPlaying);
            let cancelled = false;
            let timerId = null;
            let attempts = 0;
            const tryScroll = () => {
                if (cancelled) return;
                const el = findVisibleAyahElement(activeAyah.number);
                if (el) {
                    scrollToAyahElement(el, { behavior: 'smooth', isAutoFollow });
                    lastScrolledAyah.current = activeAyah.number;
                    return;
                }
                if (++attempts < 10) timerId = setTimeout(tryScroll, 100);
            };
            timerId = setTimeout(tryScroll, 100);
            return () => {
                cancelled = true;
                clearTimeout(timerId);
            };
        }
    }, [activeAyah, isPlaying, displayLimit, playlistLimit, ayahs, viewMode, activeSurah, activePlaylist, autoScrollEnabled, playlistSearchQuery, filteredPlaylistItems]);

    useEffect(() => {
        if (skipDisplayResetRef?.current) { skipDisplayResetRef.current = false; return; }
        setDisplayLimit(10);
    }, [activeSurah?.number]);

    useEffect(() => {
        if (activePlaylist) {
            setPlaylistLimit(10);
            setPlaylistSearchQuery('');
            setRenamingPlaylist(false);
            setRenameDraft('');
        }
    }, [activePlaylist?.id]);

    // Per-Surah distribution for in-results Surah filter dropdown (always keeps active scoped surah visible even at 0 matches!)
    const searchSurahOptions = useMemo(() => {
        const counts = new Map();
        for (const m of allSearchMatches) {
            const sNum = Number(m.surah?.number || 0);
            if (!sNum) continue;
            counts.set(sNum, (counts.get(sNum) || 0) + 1);
        }
        const opts = Array.from(counts.entries())
            .map(([surahId, count]) => ({ surahId, name: getSurahNameTR(surahId), count }))
            .sort((a, b) => b.count - a.count || a.surahId - b.surahId);
        if (searchSurahFilter && !counts.has(Number(searchSurahFilter))) {
            const activeId = Number(searchSurahFilter);
            opts.unshift({ surahId: activeId, name: getSurahNameTR(activeId), count: 0 });
        }
        return opts;
    }, [allSearchMatches, searchSurahFilter]);

    const handleLoadMore = useCallback(() => {
        if (viewMode === 'reader' && displayLimit < ayahs.length) {
            setDisplayLimit(prev => Math.min(prev + 10, ayahs.length));
        } else if (viewMode === 'search' && detailedResults.length < rawMatches.length) {
            loadMoreSearchResults();
        } else if (viewMode === 'playlist_view' && activePlaylist && playlistLimit < filteredPlaylistItems.length) {
            setPlaylistLimit(prev => Math.min(prev + 10, filteredPlaylistItems.length));
        }
    }, [viewMode, displayLimit, playlistLimit, ayahs.length, detailedResults.length, rawMatches.length, loadMoreSearchResults, activePlaylist, filteredPlaylistItems.length]);

    const allItemsInContext = useMemo(() => {
        if (viewMode === 'reader') return ayahs;
        if (viewMode === 'search') return rawMatches;
        if (viewMode === 'playlist_view' && activePlaylist) return filteredPlaylistItems;
        return [];
    }, [viewMode, ayahs, rawMatches, activePlaylist, filteredPlaylistItems]);

    const handleToggleSelectAll = () => {
        const list = allItemsInContext;
        if (list.length === 0) return;
        const isAllSelected = list.every(item => selectedAyahs.some(s => s.number === item.number));
        if (isAllSelected) {
            setSelectedAyahs(prev => prev.filter(s => !list.some(l => l.number === s.number)));
        } else {
            const newItems = list.map(item => {
                if (viewMode === 'search') {
                    const existingFull = detailedResults.find(d => d.number === item.number);
                    if (existingFull) return existingFull;
                    return {
                        number: item.number,
                        numberInSurah: item.numberInSurah,
                        surahName: getSurahNameTR(item.surah.number),
                        surahNumber: item.surah.number,
                        text: '', transliteration: '', diyanet: '',
                        yazir: '', ates: '', audio: '', isPartial: true
                    };
                }
                return item;
            });
            setSelectedAyahs(prev => {
                const existingIds = new Set(prev.map(a => a.number));
                return [...prev, ...newItems.filter(a => !existingIds.has(a.number))];
            });
        }
    };

    const readerItems = useMemo(() => ayahs.slice(0, displayLimit), [ayahs, displayLimit]);
    const searchItems = useMemo(() => detailedResults, [detailedResults]);
    const playlistItems = useMemo(() => filteredPlaylistItems.slice(0, playlistLimit), [filteredPlaylistItems, playlistLimit]);

    const bookmarkInCurrentSurah = bookmark && bookmark.surahNumber === activeSurah?.number;
    const playerInactive = !activeAyah;
    const showContinueReading = !loading && !searching && viewMode === 'reader' && bookmark && bookmark.surahNumber && (
        bookmark.surahNumber !== activeSurah?.number || (bookmarkInCurrentSurah && playerInactive)
    );

    const isCurrentSurahRead = activeSurah ? hatimSurahs.includes(activeSurah.number) : false;
    const isFlowMode = viewPrefs?.readingMode === 'flow';
    const currentOfflineEntry = activeSurah ? offlineManifest?.[activeSurah.number] : null;
    const isCurrentReciterOffline = !!(currentOfflineEntry && Number(currentOfflineEntry.reciterId) === Number(activeReciter.id));
    const isDownloadingCurrent = activeSurah && downloadingSurah?.surahNumber === activeSurah.number;
    const firstAyahMeta = ayahs[0];
    const allSelected = allItemsInContext.length > 0 && allItemsInContext.every(item => selectedAyahs.some(s => s.number === item.number));
    const effectiveSurahJumpId = searchSurahFilter || searchSuggestions?.surahId || null;

    return (
        <main className="flex-1 overflow-y-auto ios-scroll scroll-pt-16 md:scroll-pt-4 bg-slate-100 dark:bg-black p-4 md:p-8 pt-4 md:pt-8 transition-colors duration-300" id="main-scroll" style={{ overflowAnchor: 'none' }}>
            <div className="max-w-4xl mx-auto pb-48">
                {loading && (
                    <div className="sticky top-0 z-20 flex items-center justify-center py-2 bg-emerald-50/80 dark:bg-emerald-900/20 backdrop-blur-sm">
                        <i className="fa-solid fa-circle-notch fa-spin text-emerald-600 text-sm mr-2"></i>
                        <span className="text-xs text-emerald-600 dark:text-emerald-400">{loadingText}</span>
                    </div>
                )}

                {!loading && fetchError && (
                    <div className="flex flex-col items-center justify-center h-64 gap-4 text-center">
                        <i className="fa-solid fa-triangle-exclamation text-4xl text-red-400"></i>
                        <p className="text-gray-700 dark:text-slate-300 font-medium">{getSurahNameTR(fetchError.surah?.number)} suresi yüklenemedi.</p>
                        <p className="text-sm text-gray-500 dark:text-slate-400">İnternet bağlantınızı kontrol edip tekrar deneyin.</p>
                        <button aria-label="Tekrar Dene" onClick={() => fetchSurah(fetchError.surah)} className="bg-emerald-600 hover:bg-emerald-700 text-white px-6 py-2 rounded-lg font-bold flex items-center gap-2 transition-colors">
                            <i className="fa-solid fa-rotate-right"></i> Tekrar Dene
                        </button>
                    </div>
                )}

                {/* Mobile Surah Select + Cüz/Sayfa/Hatim Drawer Trigger */}
                {!loading && !searching && viewMode === 'reader' && (
                    <div data-testid="mobile-surah-bar" className={`md:hidden sticky left-0 w-full z-10 bg-white dark:bg-black border-b border-gray-200 dark:border-neutral-800 pt-1 px-2 pb-2 shadow-sm flex gap-1.5 mb-4 rounded-lg transition-[transform,opacity] duration-300 ease-out ${showMobileSelect ? 'mobile-surah-bar-visible translate-y-0 top-0' : '-translate-y-full -top-20 pointer-events-none'}`}>
                        <button
                            type="button"
                            onClick={onOpenMobileSidebar}
                            title="Cüz, Sayfa ve Hatim Takibi"
                            aria-label="Cüz, Sayfa ve Hatim menüsünü aç"
                            className="px-2.5 py-1.5 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 rounded border border-emerald-200 dark:border-emerald-800/60 text-[0.8125rem] font-bold flex items-center gap-1 shrink-0"
                        >
                            <i className="fa-solid fa-bars-staggered text-xs"></i>
                            <span>Cüz</span>
                        </button>
                        <div className="flex-1 relative min-w-0">
                            <select
                                aria-label="Sure Seçimi"
                                onChange={(e) => {
                                    const num = parseInt(e.target.value, 10);
                                    if (isNaN(num)) return;
                                    const surah = surahs.find(s => s.number === num);
                                    if (surah) fetchSurah(surah, { resetJump: true });
                                }}
                                className="w-full p-1.5 pr-7 rounded border border-gray-200 dark:border-neutral-800 bg-white dark:bg-black dark:text-white focus:ring-emerald-500 text-sm appearance-none truncate"
                                value={activeSurah?.number || 1}
                            >
                                {sortedSurahs.map(s => (
                                    <option key={s.number} value={s.number}>
                                        {hatimSurahs.includes(s.number) ? '✓ ' : ''}{s.number}. {getSurahNameTR(s.number)} — {getSurahNameAR(s.number)} {sortType === 'revelation' ? `(İniş: ${REVELATION_ORDER_MAP[s.number]})` : ''}
                                    </option>
                                ))}
                            </select>
                            <i className="fa-solid fa-chevron-down absolute right-2 top-1/2 transform -translate-y-1/2 text-gray-400 dark:text-slate-500 text-xs pointer-events-none"></i>
                        </div>
                        <button
                            onClick={() => setSortType(prev => prev === 'mushaf' ? 'revelation' : 'mushaf')}
                            aria-label={sortType === 'mushaf' ? 'İniş sırasına göre sırala' : 'Mushaf sırasına göre sırala'}
                            className="px-2.5 py-1.5 bg-slate-100 dark:bg-black text-slate-600 dark:text-slate-300 rounded border border-gray-200 dark:border-neutral-800 hover:bg-emerald-50 hover:text-emerald-600 transition-colors flex items-center justify-center shrink-0"
                            title={sortType === 'mushaf' ? 'İniş sırasına göre sırala' : 'Mushaf sırasına göre sırala'}
                        >
                            <i className={`fa-solid ${sortType === 'mushaf' ? 'fa-arrow-down-1-9' : 'fa-clock-rotate-left'} text-xs`}></i>
                        </button>
                    </div>
                )}

                <DataCareStrip visible={!loading && !searching && viewMode === 'reader'} />

                {/* Continue Reading Banner */}
                {showContinueReading && (
                    <div className="mb-4 bg-emerald-100 dark:bg-emerald-900/30 p-4 rounded-xl flex justify-between items-center gap-3 shadow-sm border border-emerald-200 dark:border-emerald-800">
                        <div className="min-w-0">
                            <h3 className="font-bold text-emerald-800 dark:text-emerald-300 text-sm sm:text-base">Son Okunan</h3>
                            <p className="text-[0.8125rem] sm:text-sm text-emerald-700 dark:text-emerald-400">{bookmark.surah} Suresi, {bookmark.numberInSurah}. Ayet</p>
                        </div>
                        <button
                            onClick={() => {
                                const targetSurahNum = parseInt(bookmark.surahNumber, 10);
                                const targetAyahNum = parseInt(bookmark.numberInSurah, 10);
                                if (!targetSurahNum || !targetAyahNum) return;
                                const s = surahs.find(x => x.number === targetSurahNum);
                                if (!s) return;
                                closePlayer();
                                jumpTargetRef.current = { targetSurahNumber: targetSurahNum, ayahNumber: targetAyahNum, shouldPlay: true };
                                fetchSurah(s);
                            }}
                            className="bg-emerald-600 text-white px-4 py-2 rounded-lg text-[0.8125rem] sm:text-sm font-bold hover:bg-emerald-700 shrink-0"
                        >
                            Devam Et
                        </button>
                    </div>
                )}

                {/* Multi-Ribbon Bookmarks Quick-Jump Bar (Hatim / Ezber / Ders) */}
                {!loading && !searching && viewMode === 'reader' && RIBBON_SLOTS.some(s => ribbons?.[s.id]) && (
                    <div data-testid="ribbon-bookmarks-bar" className="mb-5 flex flex-wrap items-center gap-2">
                        {RIBBON_SLOTS.map(slot => {
                            const r = ribbons?.[slot.id];
                            if (!r) return null;
                            return (
                                <div key={slot.id} className={`inline-flex items-center rounded-full border text-xs font-semibold shadow-sm overflow-hidden ${slot.badgeClass}`}>
                                    <button
                                        type="button"
                                        onClick={() => jumpToSurahAyah(r.surahNumber, r.numberInSurah, { stopAudio: false })}
                                        className="flex items-center gap-1.5 pl-2.5 pr-2 py-1 hover:opacity-80 transition-opacity"
                                        title={`${slot.label} ayracına git: ${r.surah} ${r.numberInSurah}. Ayet`}
                                    >
                                        <span className={`w-2 h-2 rounded-full ${slot.dotClass}`}></span>
                                        <span className="font-bold">{slot.label}:</span>
                                        <span>{r.surah} {r.numberInSurah}</span>
                                    </button>
                                    <button
                                        type="button"
                                        aria-label={`${slot.label} ayracını kaldır`}
                                        onClick={() => clearRibbonBookmark(slot.id)}
                                        className="pr-2 pl-1 py-1 opacity-60 hover:opacity-100 hover:text-red-500 transition-colors"
                                    >
                                        <i className="fa-solid fa-xmark text-xs"></i>
                                    </button>
                                </div>
                            );
                        })}
                    </div>
                )}

                {/* Reader Mode Header */}
                {!loading && !searching && viewMode === 'reader' && activeSurah && (
                    <div className="text-center mb-8 border-b border-gray-200 dark:border-neutral-800 pb-6 fade-in relative">
                        {ayahs.length > 0 && !isFlowMode && (
                            <button
                                aria-label={allSelected ? 'Seçimi Kaldır' : 'Tümünü Seç'}
                                onClick={handleToggleSelectAll}
                                className={`absolute right-0 top-0 min-h-[34px] min-w-[36px] text-xs font-bold px-2.5 sm:px-3 py-1.5 rounded-full transition shadow-sm flex items-center justify-center gap-1.5 ${
                                    allSelected
                                        ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                                        : 'bg-white text-emerald-600 border border-emerald-200 hover:bg-emerald-50 dark:bg-black dark:text-emerald-400 dark:border-neutral-800'
                                }`}
                            >
                                <i className={`fa-solid ${allSelected ? 'fa-check-double' : 'fa-list-check'}`}></i>
                                <span className="hidden sm:inline">{allSelected ? 'Seçimi Kaldır' : 'Tümünü Seç'}</span>
                            </button>
                        )}
                        <h2 className="text-3xl font-bold text-gray-800 dark:text-gray-100 mb-1 px-11 sm:px-28 break-words">{getSurahNameTR(activeSurah.number)}</h2>
                        <p className="text-xl text-slate-500 dark:text-slate-300 mb-2" style={{ fontFamily: "'Amiri',serif" }}>{getSurahNameAR(activeSurah.number)}</p>
                        <div className="flex flex-wrap justify-center gap-2 text-[0.8125rem] sm:text-sm text-gray-500 dark:text-gray-400">
                            <span className="bg-white dark:bg-black px-3 py-1 rounded-full shadow-sm border border-gray-200 dark:border-neutral-800">{activeSurah.numberOfAyahs} Ayet</span>
                            <span className="bg-white dark:bg-black px-3 py-1 rounded-full shadow-sm border border-gray-200 dark:border-neutral-800">{activeSurah.revelationType === 'Meccan' ? 'Mekke' : activeSurah.revelationType === 'Medinan' ? 'Medine' : '...'}</span>
                            <span className="bg-white dark:bg-black px-3 py-1 rounded-full shadow-sm border border-gray-200 dark:border-neutral-800">İniş: {REVELATION_ORDER_MAP[activeSurah.number]}</span>
                            {firstAyahMeta?.juz && (
                                <span className="bg-white dark:bg-black px-3 py-1 rounded-full shadow-sm border border-gray-200 dark:border-neutral-800">
                                    {firstAyahMeta.juz}. Cüz · s.{firstAyahMeta.page}
                                </span>
                            )}
                            <button
                                type="button"
                                onClick={() => toggleSurahRead(activeSurah.number)}
                                className={`min-h-[34px] px-3 py-1.5 rounded-full shadow-sm border text-[0.8125rem] sm:text-sm font-bold flex items-center gap-1.5 transition-colors ${
                                    isCurrentSurahRead
                                        ? 'bg-emerald-600 text-white border-emerald-600 hover:bg-emerald-700'
                                        : 'bg-white dark:bg-black text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800/60 hover:bg-emerald-50 dark:hover:bg-emerald-950/30'
                                }`}
                            >
                                <i className={`fa-${isCurrentSurahRead ? 'solid fa-circle-check' : 'regular fa-circle'}`}></i>
                                {isCurrentSurahRead ? 'Okundu (Hatim)' : 'Okudum İşaretle'}
                            </button>
                            <button
                                type="button"
                                aria-label="Okuma modunu değiştir"
                                onClick={() => setViewPrefs(prev => ({ ...prev, readingMode: isFlowMode ? 'card' : 'flow' }))}
                                className={`min-h-[34px] px-3 py-1.5 rounded-full shadow-sm border text-[0.8125rem] sm:text-sm font-bold flex items-center gap-1.5 transition-colors ${
                                    isFlowMode
                                        ? 'bg-amber-600 text-white border-amber-600 hover:bg-amber-700'
                                        : 'bg-white dark:bg-black text-amber-700 dark:text-amber-400 border-amber-200 dark:border-amber-800/60 hover:bg-amber-50 dark:hover:bg-amber-950/30'
                                }`}
                            >
                                <i className={`fa-solid ${isFlowMode ? 'fa-layer-group' : 'fa-book-open-reader'}`}></i>
                                {isFlowMode ? 'Kart Modu' : 'Akış Modu'}
                            </button>
                            <button
                                type="button"
                                aria-label="Ezber maskeleme modunu aç veya kapat"
                                onClick={() => {
                                    const next = !viewPrefs?.hifzBlurMode;
                                    setViewPrefs(prev => ({ ...prev, hifzBlurMode: next }));
                                    showToast(next ? 'Ezber Testi açık: Kelimelere dokunarak açın.' : 'Ezber Testi kapatıldı.');
                                }}
                                className={`min-h-[34px] px-3 py-1.5 rounded-full shadow-sm border text-[0.8125rem] sm:text-sm font-bold flex items-center gap-1.5 transition-colors ${
                                    viewPrefs?.hifzBlurMode
                                        ? 'bg-indigo-600 text-white border-indigo-600 hover:bg-indigo-700'
                                        : 'bg-white dark:bg-black text-indigo-700 dark:text-indigo-400 border-indigo-200 dark:border-indigo-800/60 hover:bg-indigo-50 dark:hover:bg-indigo-950/30'
                                }`}
                            >
                                <i className={`fa-solid ${viewPrefs?.hifzBlurMode ? 'fa-eye-slash' : 'fa-eye'}`}></i>
                                <span>Ezber Testi</span>
                            </button>
                            <button
                                type="button"
                                disabled={!!downloadingSurah || !!bulkDownload}
                                aria-label={isCurrentReciterOffline ? 'Çevrimdışı hazır' : 'Sureyi çevrimdışı indir'}
                                onClick={() => {
                                    if (isCurrentReciterOffline) {
                                        showToast(`Çevrimdışı hazır (${currentOfflineEntry.reciterName} · ${formatBytes(currentOfflineEntry.bytes)})`);
                                    } else {
                                        downloadSurahOffline(activeSurah.number, activeReciter);
                                    }
                                }}
                                className={`min-h-[34px] px-3 py-1.5 rounded-full shadow-sm border text-[0.8125rem] sm:text-sm font-bold flex items-center gap-1.5 transition-colors disabled:opacity-70 ${
                                    isCurrentReciterOffline
                                        ? 'bg-teal-600 text-white border-teal-600 hover:bg-teal-700'
                                        : 'bg-white dark:bg-black text-teal-700 dark:text-teal-400 border-teal-200 dark:border-teal-800/60 hover:bg-teal-50 dark:hover:bg-teal-950/30'
                                }`}
                            >
                                {isDownloadingCurrent ? (
                                    <>
                                        <i className="fa-solid fa-circle-notch fa-spin"></i>
                                        <span>İndiriliyor %{downloadingSurah.progress}</span>
                                    </>
                                ) : isCurrentReciterOffline ? (
                                    <>
                                        <i className="fa-solid fa-circle-check"></i>
                                        <span>Çevrimdışı Hazır</span>
                                    </>
                                ) : (
                                    <>
                                        <i className="fa-solid fa-cloud-arrow-down"></i>
                                        <span>{currentOfflineEntry ? `İndir (${activeReciter.shortName})` : 'Sureyi İndir'}</span>
                                    </>
                                )}
                            </button>
                        </div>

                        {/* 604-Page Mushaf Navigation Bar (single-line even on 360px mobile!) */}
                        {currentMushafPage && (
                            <div
                                data-testid="mushaf-page-bar"
                                className="mt-3.5 inline-flex items-center gap-1 sm:gap-2 bg-white dark:bg-neutral-950 border border-gray-200 dark:border-neutral-800 rounded-full px-1.5 sm:px-2 py-1 shadow-sm text-xs sm:text-sm max-w-full"
                            >
                                <button
                                    type="button"
                                    disabled={currentMushafPage <= 1}
                                    onClick={goToPrevPage}
                                    aria-label="Önceki Mushaf sayfası"
                                    className="min-h-[32px] px-2.5 py-1 rounded-full font-semibold text-slate-600 dark:text-slate-300 hover:bg-emerald-50 hover:text-emerald-700 dark:hover:bg-emerald-950/40 disabled:opacity-40 transition-colors flex items-center gap-1 whitespace-nowrap"
                                >
                                    <i className="fa-solid fa-chevron-left text-[0.7rem]"></i>
                                    <span>Önceki<span className="hidden sm:inline"> Sayfa</span></span>
                                </button>
                                <span className="font-mono font-bold text-emerald-700 dark:text-emerald-400 px-1.5 whitespace-nowrap">
                                    Sayfa {currentMushafPage} / 604
                                </span>
                                <button
                                    type="button"
                                    disabled={currentMushafPage >= 604}
                                    onClick={goToNextPage}
                                    aria-label="Sonraki Mushaf sayfası"
                                    className="min-h-[32px] px-2.5 py-1 rounded-full font-semibold text-slate-600 dark:text-slate-300 hover:bg-emerald-50 hover:text-emerald-700 dark:hover:bg-emerald-950/40 disabled:opacity-40 transition-colors flex items-center gap-1 whitespace-nowrap"
                                >
                                    <span>Sonraki<span className="hidden sm:inline"> Sayfa</span></span>
                                    <i className="fa-solid fa-chevron-right text-[0.7rem]"></i>
                                </button>
                            </div>
                        )}
                    </div>
                )}

                {/* Keep-Alive Content List */}
                {!loading && !searching && (
                    <>
                        {viewMode === 'search' && (
                            <div className="mb-6 space-y-3">
                                <div className="flex items-start justify-between flex-wrap gap-2">
                                    <div className="flex flex-col gap-1.5">
                                        <h2 data-testid="search-results-heading" className="text-xl sm:text-2xl font-bold text-gray-800 dark:text-gray-100">
                                            {searchSurahFilter
                                                ? `${getSurahNameTR(searchSurahFilter)} içinde "${currentSearchTerm}" Sonuçları (${rawMatches.length})`
                                                : `"${currentSearchTerm}" Sonuçları (${rawMatches.length})`}
                                        </h2>
                                        <div className="flex flex-wrap items-center gap-2">
                                            <button
                                                type="button"
                                                onClick={() => setSortType(prev => prev === 'mushaf' ? 'revelation' : 'mushaf')}
                                                className="text-xs text-left bg-emerald-50 dark:bg-emerald-900/30 text-emerald-700 dark:text-emerald-400 px-2.5 py-1 rounded-lg border border-emerald-200/70 dark:border-emerald-800/50 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors flex items-center gap-1.5 font-semibold"
                                            >
                                                <i className={`fa-solid ${sortType === 'mushaf' ? 'fa-arrow-down-1-9' : 'fa-clock-rotate-left'}`}></i>
                                                {sortType === 'mushaf' ? 'Mushaf sırası' : 'İniş sırası'}
                                            </button>

                                            {(searchSurahOptions.length > 1 || searchSurahFilter) && (
                                                <div className="relative inline-flex items-center">
                                                    <select
                                                        aria-label="Sonuçları sureye göre filtrele"
                                                        data-testid="search-surah-filter"
                                                        value={searchSurahFilter || ''}
                                                        onChange={(e) => {
                                                            const val = e.target.value ? Number(e.target.value) : null;
                                                            setSearchSurahFilter(val);
                                                        }}
                                                        className="text-xs font-semibold pl-2.5 pr-7 py-1 rounded-lg bg-white dark:bg-black text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-neutral-700 focus:ring-1 focus:ring-emerald-500 outline-none appearance-none cursor-pointer"
                                                    >
                                                        <option value="">Tüm Sureler ({allSearchMatches.length})</option>
                                                        {searchSurahOptions.map(opt => (
                                                            <option key={opt.surahId} value={opt.surahId}>
                                                                {opt.surahId}. {opt.name} ({opt.count})
                                                            </option>
                                                        ))}
                                                    </select>
                                                    <i className="fa-solid fa-chevron-down text-[0.65rem] text-slate-400 absolute right-2 pointer-events-none"></i>
                                                </div>
                                            )}
                                        </div>
                                    </div>
                                    <div className="flex gap-2.5 items-center">
                                        {rawMatches.length > 0 && (
                                            <button
                                                type="button"
                                                onClick={handleToggleSelectAll}
                                                className={`text-xs sm:text-sm font-bold px-3 py-1.5 rounded-full transition shadow-sm flex items-center gap-1.5 ${
                                                    allSelected
                                                        ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                                                        : 'bg-white text-emerald-600 border border-emerald-200 hover:bg-emerald-50 dark:bg-black dark:text-emerald-400 dark:border-neutral-800'
                                                }`}
                                            >
                                                <i className={`fa-solid ${allSelected ? 'fa-check-double' : 'fa-list-check'}`}></i>
                                                {allSelected ? 'Seçimi Kaldır' : 'Tümünü Seç'}
                                            </button>
                                        )}
                                        <button
                                            type="button"
                                            onClick={exitSearch}
                                            className="text-xs sm:text-sm font-semibold text-emerald-700 dark:text-emerald-400 hover:underline flex items-center gap-1"
                                        >
                                            <i className="fa-solid fa-arrow-left text-xs"></i> Listeye Dön
                                        </button>
                                    </div>
                                </div>

                                {/* Non-Hijacking Quick-Jump Surah Card & Scoped-Search Offer Banner */}
                                {(effectiveSurahJumpId || searchSuggestions?.scopeOffer) && (
                                    <div data-testid="search-suggestions-bar" className="flex flex-wrap gap-2">
                                        {effectiveSurahJumpId && (
                                            <button
                                                type="button"
                                                data-testid="search-surah-jump-card"
                                                onClick={() => jumpToSurahAyah(effectiveSurahJumpId, 1, { stopAudio: true })}
                                                className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-300/80 dark:border-emerald-800/70 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 transition-colors shadow-sm text-left"
                                            >
                                                <span className="flex items-center gap-2 text-xs sm:text-sm font-bold">
                                                    <i className="fa-solid fa-book-open text-emerald-600 dark:text-emerald-400"></i>
                                                    <span>
                                                        {getSurahNameTR(effectiveSurahJumpId)} Suresi'ne Git
                                                        <span className="font-normal opacity-75 ml-1">
                                                            ({effectiveSurahJumpId}. Sure · {AYAH_COUNTS[effectiveSurahJumpId - 1]} Ayet)
                                                        </span>
                                                    </span>
                                                </span>
                                                <i className="fa-solid fa-arrow-right text-xs shrink-0"></i>
                                            </button>
                                        )}
                                        {searchSuggestions?.scopeOffer && (
                                            <button
                                                type="button"
                                                data-testid="search-scope-offer-btn"
                                                onClick={() => {
                                                    const { surahId, remainder } = searchSuggestions.scopeOffer;
                                                    handleSearch(`${getSurahNameTR(surahId)}: ${remainder}`, { isSubmit: true });
                                                }}
                                                className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300/80 dark:border-amber-800/70 text-amber-900 dark:text-amber-200 hover:bg-amber-100 dark:hover:bg-amber-900/50 transition-colors shadow-sm text-left"
                                            >
                                                <span className="flex items-center gap-2 text-xs sm:text-sm font-bold">
                                                    <i className="fa-solid fa-filter text-amber-600 dark:text-amber-400"></i>
                                                    <span>
                                                        {getSurahNameTR(searchSuggestions.scopeOffer.surahId)} Suresi içinde "{searchSuggestions.scopeOffer.remainder}" ara
                                                        <span className="font-normal opacity-80 ml-1">({searchSuggestions.scopeOffer.count} ayet)</span>
                                                    </span>
                                                </span>
                                                <i className="fa-solid fa-arrow-right text-xs shrink-0"></i>
                                            </button>
                                        )}
                                    </div>
                                )}
                            </div>
                        )}

                        {viewMode === 'playlist_view' && activePlaylist && (
                            <div className="mb-6 space-y-3">
                                <div className="bg-emerald-50 dark:bg-emerald-900/10 rounded-xl p-5 sm:p-6 text-center border border-emerald-100 dark:border-emerald-800">
                                    {renamingPlaylist && !activePlaylist.isCurated ? (
                                        <div className="flex items-center justify-center gap-2 max-w-sm mx-auto mb-2">
                                            <input
                                                type="text"
                                                autoFocus
                                                value={renameDraft}
                                                onChange={(e) => setRenameDraft(e.target.value)}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter' && renameDraft.trim()) {
                                                        renamePlaylist(activePlaylist.id, renameDraft.trim());
                                                        setRenamingPlaylist(false);
                                                    }
                                                    if (e.key === 'Escape') setRenamingPlaylist(false);
                                                }}
                                                aria-label="Liste adını düzenle"
                                                className="flex-1 text-base font-bold text-center px-3 py-1 rounded-lg border border-emerald-400 bg-white dark:bg-black dark:text-white outline-none"
                                            />
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    if (renameDraft.trim()) renamePlaylist(activePlaylist.id, renameDraft.trim());
                                                    setRenamingPlaylist(false);
                                                }}
                                                aria-label="Liste adını kaydet"
                                                className="px-3 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-bold hover:bg-emerald-700"
                                            >
                                                Kaydet
                                            </button>
                                        </div>
                                    ) : (
                                        <div className="flex items-center justify-center gap-2 mb-1">
                                            <h2 className="text-2xl font-bold">{activePlaylist.name}</h2>
                                            {!activePlaylist.isCurated && (
                                                <button
                                                    type="button"
                                                    aria-label="Liste adını düzenle"
                                                    title="Yeniden adlandır"
                                                    onClick={() => { setRenameDraft(activePlaylist.name); setRenamingPlaylist(true); }}
                                                    className="w-7 h-7 rounded-full bg-white/80 dark:bg-neutral-900 text-slate-500 hover:text-emerald-600 border border-slate-200 dark:border-neutral-700 flex items-center justify-center transition-colors"
                                                >
                                                    <i className="fa-solid fa-pen text-xs"></i>
                                                </button>
                                            )}
                                        </div>
                                    )}
                                    {activePlaylist.desc && (
                                        <p className="text-xs text-slate-500 dark:text-slate-400 mb-3">{activePlaylist.desc}</p>
                                    )}
                                    <div className="flex flex-wrap justify-center gap-2 mt-2.5">
                                        <button onClick={closePlaylist} className="text-sm bg-white dark:bg-black px-4 py-2 rounded-full shadow-sm border border-slate-200/80 dark:border-neutral-800 hover:bg-slate-50 transition-colors">Geri Dön</button>
                                        {filteredPlaylistItems.length > 0 && (
                                            <button
                                                type="button"
                                                data-testid="playlist-play-all-btn"
                                                onClick={() => playAyah(filteredPlaylistItems[0], {
                                                    context: 'playlist_view',
                                                    queue: playlistSearchQuery.trim() ? filteredPlaylistItems : undefined,
                                                    forcePlay: true
                                                })}
                                                className="text-sm bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-4 py-2 rounded-full shadow-sm transition-colors flex items-center gap-1.5"
                                            >
                                                <i className="fa-solid fa-play text-xs"></i> Baştan Dinle ({filteredPlaylistItems.length})
                                            </button>
                                        )}
                                        {activePlaylist.isCurated && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    const saved = {
                                                        id: Date.now() + Math.floor(Math.random() * 1000),
                                                        name: activePlaylist.name,
                                                        items: activePlaylist.items.map(it => ({ ...it }))
                                                    };
                                                    setPlaylists(prev => [...prev, saved]);
                                                    showToast(`'${activePlaylist.name}' kişisel listelerinize kaydedildi ✓`);
                                                }}
                                                className="text-sm bg-white dark:bg-black text-emerald-700 dark:text-emerald-400 border border-emerald-300 dark:border-emerald-800 hover:bg-emerald-50 font-bold px-4 py-2 rounded-full shadow-sm transition-colors flex items-center gap-1.5"
                                            >
                                                <i className="fa-solid fa-bookmark text-xs"></i> Listelerime Kaydet
                                            </button>
                                        )}
                                    </div>
                                </div>

                                {activePlaylist.items.length > 0 && (
                                    <div className="space-y-1.5 no-print">
                                        <div className="relative">
                                            <input
                                                type="text"
                                                data-testid="playlist-search-input"
                                                data-search-box=""
                                                aria-label="Liste içinde ara"
                                                placeholder="Liste içinde ara... (Sure, ayet no, kelime, okunuş veya Arapça)"
                                                value={playlistSearchQuery}
                                                onChange={(e) => setPlaylistSearchQuery(e.target.value)}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Escape' && playlistSearchQuery) {
                                                        e.preventDefault();
                                                        setPlaylistSearchQuery('');
                                                    }
                                                }}
                                                className="w-full p-2.5 pl-10 pr-8 rounded-lg text-sm bg-white dark:bg-black border border-gray-200 dark:border-neutral-700 focus:ring-2 focus:ring-emerald-400 focus:border-emerald-400 outline-none transition-colors"
                                            />
                                            <i className="fa-solid fa-search absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400 text-sm pointer-events-none"></i>
                                            {playlistSearchQuery && (
                                                <button
                                                    type="button"
                                                    aria-label="Liste aramasını temizle"
                                                    onClick={() => setPlaylistSearchQuery('')}
                                                    className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 flex items-center justify-center text-gray-400 hover:text-red-500"
                                                >
                                                    <i className="fa-solid fa-xmark text-xs"></i>
                                                </button>
                                            )}
                                        </div>
                                        {playlistSearchQuery.trim() && (
                                            <p className="text-xs text-slate-500 dark:text-slate-400 px-1">
                                                {filteredPlaylistItems.length} / {activePlaylist.items.length} ayet gösteriliyor
                                            </p>
                                        )}
                                    </div>
                                )}
                            </div>
                        )}

                        {/* READER VIEW (KEEP-ALIVE) */}
                        <div className={viewMode === 'reader' ? 'block' : 'hidden'}>
                            {isFlowMode ? (
                                <FlowReadingView ayahs={ayahs} />
                            ) : (
                                <>
                                    {viewPrefs?.arabicScript === 'tajweed' && ayahs.length > 0 && (
                                        <div data-testid="tajweed-legend" className="mb-5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 px-3 py-2 rounded-xl bg-white dark:bg-neutral-950 border border-slate-200 dark:border-neutral-800 text-xs text-slate-600 dark:text-slate-300 shadow-sm">
                                            {TAJWEED_LEGEND.map(item => (
                                                <span key={item.label} className="inline-flex items-center gap-1.5">
                                                    <span className={`w-2.5 h-2.5 rounded-full ${item.dotClass}`}></span>
                                                    <span>{item.label}</span>
                                                </span>
                                            ))}
                                        </div>
                                    )}
                                    {readerItems.map((ayah) => <AyahCard key={ayah.number} ayahData={ayah} context="reader" />)}
                                    {viewMode === 'reader' && displayLimit < ayahs.length && <InfiniteScrollTrigger onIntersect={handleLoadMore} />}
                                </>
                            )}
                        </div>

                        {/* SEARCH VIEW (KEEP-ALIVE) */}
                        <div className={viewMode === 'search' ? 'block' : 'hidden'}>
                            {rawMatches.length === 0 && currentSearchTerm ? (
                                <div data-testid="search-empty-state" className="text-center py-12 px-6 bg-white dark:bg-black rounded-xl border border-slate-200 dark:border-neutral-800 shadow-sm space-y-3">
                                    <i className="fa-solid fa-magnifying-glass text-3xl text-slate-300 dark:text-neutral-600"></i>
                                    <p className="text-sm font-semibold text-slate-700 dark:text-slate-200">
                                        "{currentSearchTerm}" için {searchSurahFilter ? `${getSurahNameTR(searchSurahFilter)} suresinde ` : ''}sonuç bulunamadı.
                                    </p>
                                    <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
                                        Yazımı kontrol edebilir, daha kısa kök kelime deneyebilir veya sure içi aramak için <code className="bg-slate-100 dark:bg-neutral-900 px-1.5 py-0.5 rounded">bakara: namaz</code> formatını kullanabilirsiniz.
                                    </p>
                                    {searchSurahFilter && allSearchMatches.length > 0 && (
                                        <button
                                            type="button"
                                            onClick={() => setSearchSurahFilter(null)}
                                            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm transition-colors"
                                        >
                                            Tüm Surelerde Göster ({allSearchMatches.length})
                                        </button>
                                    )}
                                </div>
                            ) : (
                                <>
                                    {searchItems.map((ayah) => (
                                        <AyahCard
                                            key={`search_${ayah.number}`}
                                            ayahData={ayah}
                                            context="search"
                                            highlightTerms={searchTerms}
                                        />
                                    ))}
                                    {viewMode === 'search' && detailedResults.length < rawMatches.length && <InfiniteScrollTrigger onIntersect={handleLoadMore} />}
                                </>
                            )}
                        </div>

                        {/* PLAYLIST VIEW (KEEP-ALIVE) */}
                        <div className={viewMode === 'playlist_view' ? 'block' : 'hidden'}>
                            {playlistSearchQuery.trim() && filteredPlaylistItems.length === 0 ? (
                                <div data-testid="playlist-search-empty" className="text-center py-10 px-4 bg-white dark:bg-black rounded-xl border border-slate-200 dark:border-neutral-800 shadow-sm space-y-2.5">
                                    <i className="fa-solid fa-magnifying-glass text-2xl text-slate-300 dark:text-neutral-600"></i>
                                    <p className="text-sm text-slate-600 dark:text-slate-300">
                                        Bu listede "{playlistSearchQuery}" için eşleşen ayet bulunamadı.
                                    </p>
                                    <button
                                        type="button"
                                        onClick={() => setPlaylistSearchQuery('')}
                                        className="text-xs font-bold text-emerald-600 dark:text-emerald-400 hover:underline"
                                    >
                                        Filtreyi Temizle
                                    </button>
                                </div>
                            ) : (
                                <>
                                    {playlistItems.map((ayah, idx) => (
                                        <AyahCard
                                            key={`pl_${ayah.number}`}
                                            ayahData={ayah}
                                            context="playlist_view"
                                            playbackQueue={playlistSearchQuery.trim() ? filteredPlaylistItems : undefined}
                                            highlightTerms={playlistSearchTerms.length ? playlistSearchTerms : null}
                                            playlistIndex={!playlistSearchQuery.trim() ? idx : -1}
                                            playlistTotal={!playlistSearchQuery.trim() ? (activePlaylist?.items?.length || 0) : 0}
                                        />
                                    ))}
                                    {viewMode === 'playlist_view' && activePlaylist && playlistLimit < filteredPlaylistItems.length && <InfiniteScrollTrigger onIntersect={handleLoadMore} />}
                                </>
                            )}
                        </div>
                    </>
                )}

                {visitedViewsRef.current.playlists_list && (
                    <div className={!loading && viewMode === 'playlists_list' ? 'block' : 'hidden'}>
                        <ChunkErrorBoundary>
                            <Suspense fallback={<ViewFallback />}>
                                <PlaylistsView />
                            </Suspense>
                        </ChunkErrorBoundary>
                    </div>
                )}
                {visitedViewsRef.current.my_notes && (
                    <div className={!loading && viewMode === 'my_notes' ? 'block' : 'hidden'}>
                        <ChunkErrorBoundary>
                            <Suspense fallback={<ViewFallback />}>
                                <MyNotesView isActive={!loading && viewMode === 'my_notes'} />
                            </Suspense>
                        </ChunkErrorBoundary>
                    </div>
                )}
            </div>
        </main>
    );
};

export default MainContent;
