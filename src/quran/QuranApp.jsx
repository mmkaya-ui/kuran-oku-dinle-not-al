import React, { Suspense, useState, useEffect, useRef, useCallback } from 'react';
import ReactDOM from 'react-dom/client';
import { QuranProvider, useQuranPrefs, useQuranToast, useQuranData, useQuranAudio } from './QuranContext.jsx';
import { FOCUS_SEARCH_EVENT } from '../lib/quranRouter.js';
import { HEADER_COLORS, UI_SCALES, safeStorage } from './constants.js';
import { isMobileViewport, registerMobileHeaderHandler } from './scrollUtils.js';
import { useModalBackHandler } from './useModalBackHandler.js';
import ErrorBoundary, { ChunkErrorBoundary } from './components/ErrorBoundary.jsx';
import SurahSidebar from './components/SurahSidebar.jsx';
import MainContent from './components/MainContent.jsx';
import PlayerBar from './components/PlayerBar.jsx';
import { lazyWithRetry } from './lazyWithRetry.jsx';

// Lazy-loaded modals (zero bytes parsed until opened!)
const ViewSettingsModal = lazyWithRetry(() => import('./components/ViewSettingsModal.jsx'));
const ShareCardModal = lazyWithRetry(() => import('./components/ShareCardModal.jsx'));
const HelpModal = lazyWithRetry(() => import('./components/HelpModal.jsx'));

const ModalLoadingFallback = () => (
    <div className="fixed inset-0 z-[210] bg-black/35 flex items-center justify-center" aria-hidden="true">
        <div className="bg-white dark:bg-neutral-900 rounded-2xl px-5 py-4 shadow-xl border border-gray-200 dark:border-neutral-800 flex items-center gap-2.5 text-sm font-semibold text-emerald-700 dark:text-emerald-400">
            <i className="fa-solid fa-circle-notch fa-spin"></i>
            <span>Yükleniyor...</span>
        </div>
    </div>
);

// Isolated Bulk Selection Bar so only this bar observes isPlayerOpen (zero extra re-renders on AppContainer!)
const BulkSelectionBar = ({ onOpenModal }) => {
    const { selectedAyahs, setSelectedAyahs } = useQuranData();
    const { isPlayerOpen } = useQuranAudio();
    if (!selectedAyahs.length) return null;

    return (
        <div
            data-testid="bulk-selection-bar"
            className={`fixed left-1/2 -translate-x-1/2 z-[60] bg-emerald-800 text-white px-4 py-2 rounded-full shadow-2xl flex items-center gap-3 animate-bounce-in max-w-[94vw] transition-[bottom] duration-200 ${
                isPlayerOpen
                    ? 'bottom-[calc(env(safe-area-inset-bottom)+186px)] md:bottom-[calc(env(safe-area-inset-bottom)+148px)]'
                    : 'bottom-[calc(env(safe-area-inset-bottom)+20px)]'
            }`}
        >
            <span className="font-bold text-xs sm:text-sm whitespace-nowrap">{selectedAyahs.length} Seçildi</span>
            <div className="h-4 w-px bg-white/30 shrink-0"></div>
            <button
                type="button"
                onClick={onOpenModal}
                className="font-bold text-xs sm:text-sm hover:text-emerald-200 flex items-center gap-1.5 whitespace-nowrap min-h-[32px] px-1"
            >
                <i className="fa-solid fa-folder-plus"></i> Listeye Ekle
            </button>
            <button
                type="button"
                onClick={() => setSelectedAyahs([])}
                aria-label="Seçimi temizle"
                className="w-8 h-8 flex items-center justify-center rounded-full bg-black/25 hover:bg-black/45 text-xs shrink-0"
            >
                <i className="fa-solid fa-xmark"></i>
            </button>
        </div>
    );
};

// Isolated Toast Overlay so showing/dismissing toasts NEVER re-renders AppContainer or AyahCards!
const ToastOverlay = ({ mobileHeaderHidden }) => {
    const { toastMessage, toastAction, toastTone, dismissToast } = useQuranToast();
    if (!toastMessage) return null;
    return (
        <div
            role="status"
            aria-live="polite"
            className={`pointer-events-none absolute left-1/2 -translate-x-1/2 z-[150] bg-gray-900/95 dark:bg-emerald-900/95 text-white px-4 py-2 rounded-2xl shadow-lg text-xs sm:text-sm flex items-center gap-2.5 w-max animate-bounce-in border border-gray-700 dark:border-emerald-700 backdrop-blur-sm max-w-[92%] transition-[top] duration-200 ${
                mobileHeaderHidden
                    ? 'top-[calc(env(safe-area-inset-top)+0.75rem)] md:top-3'
                    : 'top-[calc(var(--quran-header-h,148px)+0.75rem)] md:top-3'
            }`}
        >
            <i className={`fa-solid ${toastTone === 'warn' ? 'fa-triangle-exclamation text-amber-400' : 'fa-circle-check text-emerald-400'} shrink-0`}></i>
            <span className="min-w-0 break-words">{toastMessage}</span>
            {toastAction && (
                <button
                    type="button"
                    data-testid="toast-action-btn"
                    onClick={() => {
                        const fn = toastAction.onAction;
                        dismissToast();
                        fn?.();
                    }}
                    className="pointer-events-auto px-2.5 py-1 rounded-full bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs shrink-0 transition-colors"
                >
                    {toastAction.label}
                </button>
            )}
        </div>
    );
};

const HEADER_KEEP_MS = 3500;

const SEARCH_PLACEHOLDERS = [
    'Sure/Ayet ara... (Örn: Bakara 183 / 2:255)',
    'Çoklu kelime ara... (Örn: namaz sabır)',
    'Sure içinde ara... (Örn: bakara: namaz)',
    'Cüz veya Sayfa... (Örn: cüz 30 / sayfa 250)'
];

const AppContainer = () => {
    const {
        themeMode, setThemeMode, uiScale, setUiScale, darkMode, setDarkMode, fontSize, setFontSize,
        shareCardAyah, closeShareCard, showToast
    } = useQuranPrefs();
    const {
        searchQuery, handleSearch, exitSearch,
        recentSearches, removeRecentSearch, clearRecentSearches,
        viewMode, activePlaylist, openPlaylist, closePlaylist,
        selectedAyahs, setSelectedAyahs, playlists, setPlaylists,
        navigate, searching
    } = useQuranData();

    const [placeholderIndex, setPlaceholderIndex] = useState(0);
    const [searchInput, setSearchInput] = useState(searchQuery);
    const [searchFocused, setSearchFocused] = useState(false);
    const searchTimerRef = useRef(null);
    const blurTimerRef = useRef(null);
    const bulkDialogRef = useRef(null);
    const searchInputRef = useRef(null);

    // The "Ara" shortcut of the app icon (#quran/ara)
    const [startWithSearch] = useState(() => !!window.__pendingQuranRoute?.focusSearch);
    useEffect(() => {
        const focusSearch = () => searchInputRef.current?.focus();
        if (startWithSearch) focusSearch();
        window.addEventListener(FOCUS_SEARCH_EVENT, focusSearch);
        return () => window.removeEventListener(FOCUS_SEARCH_EVENT, focusSearch);
    }, [startWithSearch]);

    const [playlistModal, setPlaylistModal] = useState(false);
    const [newListName, setNewListName] = useState('');
    const [showHelp, setShowHelp] = useState(false);
    const [showViewSettings, setShowViewSettings] = useState(false);
    const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
    const [uiScaleMenuAnchor, setUiScaleMenuAnchor] = useState(null); // null | 'desktop' | 'mobile'
    const desktopUiScaleRef = useRef(null);
    const mobileUiScaleRef = useRef(null);
    const headerRef = useRef(null);
    const [mobileHeaderHidden, setMobileHeaderHiddenState] = useState(false);
    const mobileHeaderHiddenRef = useRef(false);
    const ignoreHeaderScrollUntilRef = useRef(0);
    const keepHeaderUntilRef = useRef(0);

    const isHeaderPinned = useCallback(() => {
        if (!isMobileViewport()) return true;
        if (searchFocused || uiScaleMenuAnchor) return true;
        if (showHelp || showViewSettings || shareCardAyah || playlistModal || mobileSidebarOpen) return true;
        const activeEl = document.activeElement;
        if (activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'TEXTAREA') && document.getElementById('quran-root')?.contains(activeEl)) return true;
        if (document.querySelector('#quran-root [data-testid="wbw-tooltip"], #quran-root [data-testid="bookmark-ribbon-menu"], #quran-root [data-testid="ayah-playlist-menu"], #quran-root [data-testid^="popover-"]')) return true;
        return false;
    }, [searchFocused, uiScaleMenuAnchor, showHelp, showViewSettings, shareCardAyah, playlistModal, mobileSidebarOpen]);

    const setMobileHeaderHidden = useCallback((nextHidden, { graceMs = 360, byUser = false, forceForAutoFollow = false } = {}) => {
        // Scrolled up to reach the tabs: following the recitation must not take the header away again right then
        if (byUser) keepHeaderUntilRef.current = nextHidden ? 0 : Date.now() + HEADER_KEEP_MS;
        if (nextHidden && forceForAutoFollow && !mobileHeaderHiddenRef.current && Date.now() < keepHeaderUntilRef.current) return false;

        const resolved = nextHidden ? !isHeaderPinned() : false;
        if (resolved !== mobileHeaderHiddenRef.current) {
            mobileHeaderHiddenRef.current = resolved;
            setMobileHeaderHiddenState(resolved);
            if (graceMs > 0) {
                ignoreHeaderScrollUntilRef.current = Math.max(
                    ignoreHeaderScrollUntilRef.current,
                    Date.now() + graceMs
                );
            }
        } else if (graceMs > 0 && resolved) {
            ignoreHeaderScrollUntilRef.current = Math.max(
                ignoreHeaderScrollUntilRef.current,
                Date.now() + graceMs
            );
        }
        return resolved;
    }, [isHeaderPinned]);

    useEffect(() => registerMobileHeaderHandler(setMobileHeaderHidden), [setMobileHeaderHidden]);

    // Dragging the page means: done typing, now reading. The search box lets go of the keyboard (its text stays),
    // otherwise it would hold the header on the screen until the box is emptied
    useEffect(() => {
        const mainScroll = document.getElementById('main-scroll');
        if (!mainScroll) return;
        const onDrag = () => {
            const box = document.activeElement;
            if (!isMobileViewport() || !box?.matches?.('[data-search-box]')) return;
            clearTimeout(blurTimerRef.current);
            box.blur();
            clearTimeout(blurTimerRef.current);
            setSearchFocused(false);
        };
        mainScroll.addEventListener('touchmove', onDrag, { passive: true });
        return () => mainScroll.removeEventListener('touchmove', onDrag);
    }, []);

    // Pressing something outside the header (Dinle, Sonraki ayet...) means: done with the tabs, back to listening
    useEffect(() => {
        const onClick = (e) => { if (!headerRef.current?.contains(e.target)) keepHeaderUntilRef.current = 0; };
        document.addEventListener('click', onClick, true);
        return () => document.removeEventListener('click', onClick, true);
    }, []);

    useEffect(() => {
        const el = headerRef.current;
        if (!el) return;
        const updateHeightVar = () => {
            const h = el.offsetHeight;
            if (h > 0) {
                el.style.setProperty('--quran-header-h', `${h}px`);
                el.parentElement?.style.setProperty('--quran-header-h', `${h}px`);
            }
        };
        updateHeightVar();
        let ro = null;
        if (typeof ResizeObserver === 'function') {
            ro = new ResizeObserver(updateHeightVar);
            ro.observe(el);
        }
        window.addEventListener('resize', updateHeightVar, { passive: true });
        return () => {
            ro?.disconnect();
            window.removeEventListener('resize', updateHeightVar);
        };
    }, [uiScale, viewMode]);

    useEffect(() => {
        if (searchFocused || uiScaleMenuAnchor) {
            setMobileHeaderHidden(false, { graceMs: 0 });
        }
    }, [searchFocused, uiScaleMenuAnchor, setMobileHeaderHidden]);

    useEffect(() => {
        setMobileHeaderHidden(false, { graceMs: 0 });
    }, [viewMode, setMobileHeaderHidden]);

    useEffect(() => {
        const onResize = () => {
            if (!isMobileViewport()) setMobileHeaderHidden(false, { graceMs: 0 });
        };
        window.addEventListener('resize', onResize, { passive: true });
        return () => window.removeEventListener('resize', onResize);
    }, [setMobileHeaderHidden]);

    const closeUiScaleMenu = useCallback(() => setUiScaleMenuAnchor(null), []);
    const { closeWithoutHistoryBack: closeUiScaleWithoutBack } = useModalBackHandler(
        !!uiScaleMenuAnchor,
        'quran-ui-scale-menu',
        closeUiScaleMenu
    );

    useEffect(() => {
        if (!uiScaleMenuAnchor) return;
        const onPointerDown = (e) => {
            const inDesktop = desktopUiScaleRef.current?.contains(e.target);
            const inMobile = mobileUiScaleRef.current?.contains(e.target);
            if (!inDesktop && !inMobile) {
                if (e.target?.closest?.('button, a[href], [role="button"]')) {
                    closeUiScaleWithoutBack();
                } else {
                    setUiScaleMenuAnchor(null);
                }
            }
        };
        document.addEventListener('pointerdown', onPointerDown, true);
        return () => document.removeEventListener('pointerdown', onPointerDown, true);
    }, [uiScaleMenuAnchor, closeUiScaleWithoutBack]);

    const closeBulkModal = useCallback(() => {
        setPlaylistModal(false);
        setNewListName('');
    }, []);
    useModalBackHandler(playlistModal, 'bulk-add-modal', closeBulkModal, { containerRef: bulkDialogRef });

    useEffect(() => {
        const timer = setInterval(() => {
            if (document.hidden) return;
            setPlaceholderIndex(prev => (prev + 1) % SEARCH_PLACEHOLDERS.length);
        }, 3500);
        return () => clearInterval(timer);
    }, []);

    const lastSubmittedInputRef = useRef(searchQuery);
    const [prevSearchQuery, setPrevSearchQuery] = useState(searchQuery);
    if (prevSearchQuery !== searchQuery) {
        setPrevSearchQuery(searchQuery);
        if (searchQuery !== lastSubmittedInputRef.current) {
            setSearchInput(searchQuery);
            lastSubmittedInputRef.current = searchQuery;
        }
    }

    useEffect(() => {
        if (searchQuery === '' && lastSubmittedInputRef.current === '') {
            clearTimeout(searchTimerRef.current);
            searchTimerRef.current = null;
        }
    }, [searchQuery]);

    useEffect(() => { setSearchFocused(false); }, [viewMode]);

    useEffect(() => () => {
        clearTimeout(searchTimerRef.current);
        clearTimeout(blurTimerRef.current);
    }, []);

    // Silently warm lazy modal/tab chunks during browser idle time so Airplane Mode never hits a missing chunk
    useEffect(() => {
        if (!navigator.onLine) return;
        const warm = () => {
            import('./components/ViewSettingsModal.jsx').catch(() => {});
            import('./components/ShareCardModal.jsx').catch(() => {});
            import('./components/HelpModal.jsx').catch(() => {});
            import('./components/MyNotesView.jsx').catch(() => {});
            import('./components/PlaylistsView.jsx').catch(() => {});
        };
        const timer = setTimeout(() => {
            if (typeof window.requestIdleCallback === 'function') {
                window.requestIdleCallback(warm, { timeout: 3000 });
            } else {
                warm();
            }
        }, 1800);
        return () => clearTimeout(timer);
    }, []);

    // Sync Light / Sepia / Dark Theme with HTML root
    useEffect(() => {
        const isDark = themeMode === 'dark';
        document.documentElement.classList.toggle('dark', isDark);
        document.documentElement.classList.toggle('sepia', themeMode === 'sepia');
        const metaColorScheme = document.querySelector('meta[name="color-scheme"]');
        if (metaColorScheme) metaColorScheme.setAttribute('content', isDark ? 'dark' : 'only light');
        document.querySelector('meta[name="theme-color"]')?.setAttribute('content', HEADER_COLORS[themeMode] || HEADER_COLORS.light);
        safeStorage.setItem('theme', themeMode);
    }, [themeMode]);

    // Sync UI Scale (sm / md / lg / xl) with HTML root font-size
    useEffect(() => {
        if (uiScale === 'sm' || uiScale === 'lg' || uiScale === 'xl') {
            document.documentElement.dataset.uiScale = uiScale;
        } else {
            delete document.documentElement.dataset.uiScale;
        }
        safeStorage.setItem('ui_scale', uiScale || 'md');
    }, [uiScale]);

    const goBack = () => {
        if (viewMode === 'playlist_view') { closePlaylist(); return; }
        if (viewMode === 'playlists_list' || viewMode === 'my_notes') { navigate('reader'); return; }
        if (viewMode === 'search') {
            lastSubmittedInputRef.current = '';
            setSearchInput('');
            exitSearch();
            return;
        }
    };

    const handleBulkAdd = () => {
        if (!newListName.trim()) return;
        const trimmed = newListName.trim();
        const newP = { id: Date.now() + Math.floor(Math.random() * 1000), name: trimmed, items: [...selectedAyahs] };
        setPlaylists(prev => [...prev, newP]);
        setNewListName('');
        showToast(`${selectedAyahs.length} ayet '${trimmed}' listesine eklendi.`);
        setSelectedAyahs([]);
        setPlaylistModal(false);
    };

    const runSearchQuery = async (q, opts) => {
        lastSubmittedInputRef.current = q;
        await handleSearch(q, opts);
    };

    const renderUiScaleDropdown = () => (
        <div
            data-testid="quran-ui-scale-menu"
            role="menu"
            aria-label="Arayüz yazı boyutu seçenekleri"
            className="absolute right-0 top-full mt-2 z-[260] w-[min(14rem,calc(100vw-16px))] rounded-xl bg-white dark:bg-neutral-900 border border-gray-200 dark:border-neutral-700 ring-1 ring-black/5 dark:ring-white/10 shadow-2xl p-1.5 text-left fade-in"
        >
            <div className="px-2.5 py-1.5 text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-gray-400 border-b border-gray-100 dark:border-neutral-800 mb-1">
                Arayüz Yazı Boyutu
            </div>
            {UI_SCALES.map((opt) => {
                const isSelected = (uiScale || 'md') === opt.id;
                return (
                    <button
                        key={opt.id}
                        type="button"
                        role="menuitemradio"
                        aria-checked={isSelected}
                        data-testid={`quran-ui-scale-opt-${opt.id}`}
                        onClick={() => {
                            setUiScale(opt.id);
                            showToast(`Arayüz boyutu: ${opt.label} (${opt.pct})`);
                            setUiScaleMenuAnchor(null);
                        }}
                        className={`w-full text-left flex items-center justify-between gap-2 px-3 py-2 min-h-[40px] rounded-lg text-xs font-semibold transition-colors cursor-pointer ${
                            isSelected
                                ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-bold'
                                : 'text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-neutral-800'
                        }`}
                    >
                        <span>{opt.label}</span>
                        <span className="font-mono opacity-75">{opt.pct}</span>
                    </button>
                );
            })}
        </div>
    );

    const activeScaleMeta = UI_SCALES.find(s => s.id === (uiScale || 'md')) || UI_SCALES[1];

    return (
        <div className="flex flex-col h-full font-sans relative">
            <ChunkErrorBoundary overlay onDismiss={() => { setShowHelp(false); setShowViewSettings(false); closeShareCard(); }}>
                <Suspense fallback={<ModalLoadingFallback />}>
                    {showHelp && <HelpModal isOpen={showHelp} onClose={() => setShowHelp(false)} />}
                    {showViewSettings && <ViewSettingsModal isOpen={showViewSettings} onClose={() => setShowViewSettings(false)} />}
                    {shareCardAyah && <ShareCardModal />}
                </Suspense>
            </ChunkErrorBoundary>

            <header
                ref={headerRef}
                onFocusCapture={() => setMobileHeaderHidden(false, { graceMs: 0 })}
                className={`bg-emerald-700 dark:bg-emerald-900 text-white px-2 sm:px-4 pb-2 shadow-lg z-20 sticky top-0 border-b border-transparent dark:border-emerald-800 ${
                    mobileHeaderHidden ? 'quran-header-hidden' : ''
                }`}
            >
                <div className="max-w-md md:max-w-xl mx-auto relative pt-2">
                    <div className="mb-2 flex items-center justify-between gap-1">
                        <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1">
                            {viewMode !== 'reader' && (
                                <button type="button" onClick={goBack} aria-label="Önceki görünüme dön" title="Önceki görünüme dön" className="bg-emerald-800 p-1.5 sm:p-2 rounded-lg hover:bg-emerald-600 transition h-[30px] w-[30px] sm:h-9 sm:w-9 flex items-center justify-center shrink-0">
                                    <i className="fa-solid fa-arrow-left text-sm"></i>
                                </button>
                            )}
                            <div className="min-w-0 flex-1">
                                <h1 className="text-[0.8125rem] sm:text-lg font-bold mb-0.5 flex items-center leading-tight gap-1 min-w-0">
                                    <button
                                        type="button"
                                        onClick={() => {
                                            setMobileHeaderHidden(false, { graceMs: 0 });
                                            if (viewMode === 'reader') document.getElementById('main-scroll')?.scrollTo({ top: 0, behavior: 'smooth' });
                                            else navigate('reader');
                                        }}
                                        title={viewMode === 'reader' ? 'En üste çık' : 'Okuma görünümüne dön'}
                                        className="inline-flex items-center gap-1.5 min-w-0 text-left hover:opacity-90 active:opacity-80 transition-opacity focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-300 rounded cursor-pointer"
                                    >
                                        <span className={`${viewMode !== 'reader' ? 'hidden sm:inline ' : ''}shrink-0`} aria-hidden="true"><i className="fa-solid fa-book-open text-sm"></i></span>
                                        <span className="truncate">Kuran Talebesi</span>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setShowHelp(true)}
                                        aria-label="Kullanım rehberi"
                                        className="w-[24px] h-[24px] sm:w-7 sm:h-7 rounded-full bg-emerald-800/50 hover:bg-emerald-600 text-emerald-100 hover:text-white inline-flex items-center justify-center transition-colors shrink-0"
                                        title="Yardım"
                                    >
                                        <i className="fa-solid fa-circle-question text-xs"></i>
                                    </button>
                                </h1>
                                <p className="text-emerald-50 text-[0.6875rem] sm:text-xs leading-tight truncate">Oku, Dinle, Tefekkür Et</p>
                            </div>
                        </div>

                        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                            <div ref={desktopUiScaleRef} className="hidden sm:block relative shrink-0">
                                <button
                                    type="button"
                                    data-testid="quran-ui-scale-btn-desktop"
                                    onClick={() => setUiScaleMenuAnchor(prev => prev === 'desktop' ? null : 'desktop')}
                                    aria-label={`Arayüz yazı boyutu: ${activeScaleMeta.label}`}
                                    aria-haspopup="menu"
                                    aria-expanded={uiScaleMenuAnchor === 'desktop'}
                                    title={`Arayüz Yazı Boyutu: ${activeScaleMeta.label} (${activeScaleMeta.pct})`}
                                    className={`bg-emerald-600 px-2 rounded-full h-9 min-w-[2.25rem] flex items-center justify-center hover:bg-emerald-500 transition text-xs font-extrabold tracking-tight ${
                                        uiScale && uiScale !== 'md' ? 'ring-2 ring-amber-300/85' : ''
                                    }`}
                                >
                                    Aa
                                </button>
                                {uiScaleMenuAnchor === 'desktop' && renderUiScaleDropdown()}
                            </div>
                            <button
                                onClick={() => setShowViewSettings(true)}
                                aria-label="Görünüm ve meal ayarları"
                                title="Görünüm, Yazı Boyutu & Meal Seçici"
                                className="bg-emerald-600 p-1 rounded-full w-[28px] h-[28px] sm:w-9 sm:h-9 flex items-center justify-center hover:bg-emerald-500 transition shrink-0"
                            >
                                <i className="fa-solid fa-sliders text-xs"></i>
                            </button>
                            <button
                                onClick={() => setDarkMode(!darkMode)}
                                aria-label={darkMode ? 'Açık temaya geç' : 'Koyu temaya geç'}
                                aria-pressed={darkMode}
                                className="bg-emerald-600 p-1 rounded-full w-[28px] h-[28px] sm:w-9 sm:h-9 flex items-center justify-center hover:bg-emerald-500 transition shrink-0"
                            >
                                {darkMode ? <i className="fa-solid fa-sun text-xs"></i> : <i className="fa-solid fa-moon text-xs"></i>}
                            </button>
                            <div title="Ayet ve meal yazı boyutu" className="flex items-center bg-emerald-800 rounded-lg px-1 py-0.5 sm:py-1 gap-0.5 sm:gap-1 shrink-0">
                                <button onClick={() => setFontSize(prev => Math.max(14, prev - 2))} aria-label="Küçült" className="w-[24px] h-[24px] sm:w-7 sm:h-7 flex items-center justify-center bg-emerald-600 rounded text-xs hover:bg-emerald-500 font-bold">-</button>
                                <span className="text-xs font-mono min-w-[1.2rem] text-center">{fontSize}</span>
                                <button onClick={() => setFontSize(prev => Math.min(32, prev + 2))} aria-label="Büyüt" className="w-[24px] h-[24px] sm:w-7 sm:h-7 flex items-center justify-center bg-emerald-600 rounded text-xs hover:bg-emerald-500 font-bold">+</button>
                            </div>
                        </div>
                    </div>

                    <div className="flex gap-1.5 sm:gap-2 items-center mb-2">
                        <form
                            onSubmit={(e) => {
                                e.preventDefault();
                                clearTimeout(searchTimerRef.current);
                                searchTimerRef.current = null;
                                setSearchFocused(false);
                                if (isMobileViewport()) searchInputRef.current?.blur(); // the keyboard makes room for what was found
                                if (searchInput.trim().length >= 1) runSearchQuery(searchInput, { isSubmit: true });
                            }}
                            className="relative group flex-1"
                        >
                            <input
                                type="text"
                                placeholder={SEARCH_PLACEHOLDERS[placeholderIndex]}
                                value={searchInput}
                                onFocus={() => {
                                    clearTimeout(blurTimerRef.current);
                                    setSearchFocused(true);
                                }}
                                onBlur={() => {
                                    clearTimeout(blurTimerRef.current);
                                    blurTimerRef.current = setTimeout(() => setSearchFocused(false), 160);
                                }}
                                onKeyDown={(e) => {
                                    if (e.key === 'Escape') {
                                        clearTimeout(searchTimerRef.current);
                                        searchTimerRef.current = null;
                                        setSearchFocused(false);
                                        if (searchInput) {
                                            lastSubmittedInputRef.current = '';
                                            setSearchInput('');
                                            exitSearch();
                                        }
                                        e.currentTarget.blur();
                                    }
                                }}
                                onChange={(e) => {
                                    const val = e.target.value;
                                    setSearchInput(val);
                                    clearTimeout(searchTimerRef.current);
                                    searchTimerRef.current = null;
                                    const trimmed = val.trim();
                                    if (trimmed.length === 0) {
                                        lastSubmittedInputRef.current = '';
                                        exitSearch();
                                    } else if (trimmed.length >= 3) {
                                        searchTimerRef.current = setTimeout(() => {
                                            runSearchQuery(val, { isSubmit: false });
                                        }, 400);
                                    }
                                }}
                                ref={searchInputRef}
                                data-search-box=""
                                aria-label="Ayet, sure, cüz veya sayfa ara"
                                className="w-full p-2 pl-9 pr-10 rounded-lg text-sm text-gray-800 bg-white dark:bg-black dark:text-white border-0 focus:ring-2 focus:ring-emerald-400 shadow-sm dark:border dark:border-neutral-700"
                            />
                            <div className="absolute left-0 top-0 h-full w-10 flex items-center justify-center text-gray-400 pointer-events-none">
                                {searching ? <i className="fa-solid fa-circle-notch fa-spin text-emerald-500"></i> : <i className="fa-solid fa-search"></i>}
                            </div>
                            {searchInput && (
                                <button
                                    type="button"
                                    aria-label="Aramayı temizle"
                                    onClick={() => {
                                        clearTimeout(searchTimerRef.current);
                                        searchTimerRef.current = null;
                                        setSearchFocused(false);
                                        lastSubmittedInputRef.current = '';
                                        setSearchInput('');
                                        exitSearch();
                                    }}
                                    className="absolute right-0 top-0 h-full w-8 flex items-center justify-center text-gray-400 hover:text-red-500"
                                >
                                    <i className="fa-solid fa-xmark text-sm"></i>
                                </button>
                            )}

                            {/* Recent Searches Dropdown (shown when input is focused & empty) */}
                            {searchFocused && !searchInput.trim() && recentSearches.length > 0 && (
                                <div
                                    data-testid="recent-searches-dropdown"
                                    onMouseDown={(e) => e.preventDefault()}
                                    className="absolute left-0 right-0 top-full mt-1.5 z-50 bg-white dark:bg-neutral-950 rounded-xl shadow-xl border border-slate-200 dark:border-neutral-800 p-2.5 text-slate-800 dark:text-slate-100 fade-in"
                                >
                                    <div className="flex items-center justify-between mb-2 px-1">
                                        <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
                                            <i className="fa-solid fa-clock-rotate-left text-xs"></i> Son Aramalar
                                        </span>
                                        <button
                                            type="button"
                                            onClick={clearRecentSearches}
                                            className="text-xs text-slate-500 hover:text-red-500 transition-colors font-medium"
                                        >
                                            Temizle
                                        </button>
                                    </div>
                                    <div className="flex flex-wrap gap-1.5">
                                        {recentSearches.map(term => (
                                            <div key={term} className="inline-flex items-center bg-slate-100 dark:bg-neutral-900 border border-slate-200/80 dark:border-neutral-800 rounded-full overflow-hidden">
                                                <button
                                                    type="button"
                                                    onClick={() => {
                                                        clearTimeout(searchTimerRef.current);
                                                        searchTimerRef.current = null;
                                                        lastSubmittedInputRef.current = term;
                                                        setSearchInput(term);
                                                        setSearchFocused(false);
                                                        handleSearch(term, { isSubmit: true });
                                                    }}
                                                    className="px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 hover:text-emerald-700 dark:hover:text-emerald-400 transition-colors"
                                                >
                                                    {term}
                                                </button>
                                                <button
                                                    type="button"
                                                    aria-label={`${term} aramasını geçmişten sil`}
                                                    onClick={() => removeRecentSearch(term)}
                                                    className="pr-2 pl-0.5 py-1 text-xs text-slate-400 hover:text-red-500 transition-colors"
                                                >
                                                    <i className="fa-solid fa-xmark"></i>
                                                </button>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </form>
                        <div ref={mobileUiScaleRef} className="sm:hidden relative shrink-0">
                            <button
                                type="button"
                                data-testid="quran-ui-scale-btn-mobile"
                                onClick={() => setUiScaleMenuAnchor(prev => prev === 'mobile' ? null : 'mobile')}
                                aria-label={`Arayüz yazı boyutu: ${activeScaleMeta.label}`}
                                aria-haspopup="menu"
                                aria-expanded={uiScaleMenuAnchor === 'mobile'}
                                title={`Arayüz Yazı Boyutu: ${activeScaleMeta.label} (${activeScaleMeta.pct})`}
                                className={`bg-emerald-600 hover:bg-emerald-500 text-white px-2.5 min-h-[2.25rem] py-1.5 rounded-lg text-xs font-extrabold tracking-tight flex items-center justify-center transition shadow-sm ${
                                    uiScale && uiScale !== 'md' ? 'ring-2 ring-amber-300/85' : ''
                                }`}
                            >
                                Aa
                            </button>
                            {uiScaleMenuAnchor === 'mobile' && renderUiScaleDropdown()}
                        </div>
                    </div>

                    <div className="flex gap-1.5 mt-2 mb-1">
                        <button
                            aria-current={viewMode === 'reader' ? 'page' : undefined}
                            onClick={() => {
                                setMobileHeaderHidden(false, { graceMs: 0 });
                                if (viewMode === 'reader') document.getElementById('main-scroll')?.scrollTo({ top: 0, behavior: 'smooth' });
                                else navigate('reader');
                            }}
                            className={`flex-1 py-2 min-h-[2.25rem] px-2 rounded-lg text-[0.8125rem] sm:text-sm font-semibold transition-colors flex items-center justify-center gap-1.5 ${viewMode === 'reader' ? 'bg-white text-emerald-800 shadow-sm' : 'text-emerald-100 hover:bg-emerald-600'}`}
                        >
                            <i className="fa-solid fa-book-open text-xs"></i> Kur'an
                        </button>
                        <button
                            aria-current={viewMode === 'my_notes' ? 'page' : undefined}
                            onClick={() => {
                                setMobileHeaderHidden(false, { graceMs: 0 });
                                if (viewMode === 'my_notes') {
                                    window.dispatchEvent(new Event('quran_notes_home'));
                                    document.getElementById('main-scroll')?.scrollTo({ top: 0, behavior: 'smooth' });
                                } else navigate('my_notes');
                            }}
                            className={`flex-1 py-2 min-h-[2.25rem] px-2 rounded-lg text-[0.8125rem] sm:text-sm font-semibold transition-colors flex items-center justify-center gap-1.5 ${viewMode === 'my_notes' ? 'bg-white text-emerald-800 shadow-sm' : 'text-emerald-100 hover:bg-emerald-600'}`}
                        >
                            <i className="fa-solid fa-comment text-xs"></i> Notlarım
                        </button>
                        <button
                            aria-current={(viewMode === 'playlists_list' || viewMode === 'playlist_view') ? 'page' : undefined}
                            onClick={() => {
                                setMobileHeaderHidden(false, { graceMs: 0 });
                                if (viewMode === 'playlists_list') {
                                    document.getElementById('main-scroll')?.scrollTo({ top: 0, behavior: 'smooth' });
                                } else if (viewMode === 'playlist_view') {
                                    closePlaylist();
                                } else if (activePlaylist) {
                                    openPlaylist(activePlaylist);
                                } else {
                                    navigate('playlists_list');
                                }
                            }}
                            className={`flex-1 py-2 min-h-[2.25rem] px-2 rounded-lg text-[0.8125rem] sm:text-sm font-semibold transition-colors flex items-center justify-center gap-1.5 ${viewMode === 'playlists_list' || viewMode === 'playlist_view' ? 'bg-white text-emerald-800 shadow-sm' : 'text-emerald-100 hover:bg-emerald-600'}`}
                        >
                            <i className="fa-solid fa-layer-group text-xs"></i> Listelerim
                        </button>
                    </div>
                </div>
            </header>

            <div className="flex flex-1 overflow-hidden relative">
                <SurahSidebar mobileOpen={mobileSidebarOpen} onCloseMobile={() => setMobileSidebarOpen(false)} />
                <div className="flex-1 flex flex-col relative overflow-hidden">
                    <MainContent
                        onOpenMobileSidebar={() => setMobileSidebarOpen(true)}
                        mobileHeaderHidden={mobileHeaderHidden}
                        setMobileHeaderHidden={setMobileHeaderHidden}
                        ignoreHeaderScrollUntilRef={ignoreHeaderScrollUntilRef}
                    />
                    <PlayerBar />

                    {/* Toast anchored INSIDE content area (mathematically ALWAYS below sticky/absolute mobile header!) */}
                    <ToastOverlay mobileHeaderHidden={mobileHeaderHidden} />
                </div>
            </div>

            {/* Bulk Actions Floating Bar (automatically clears PlayerBar when open!) */}
            <BulkSelectionBar onOpenModal={() => setPlaylistModal(true)} />

            {/* Bulk Add Modal */}
            {playlistModal && (
                <div role="dialog" aria-modal="true" aria-label="Seçilenleri Listeye Ekle" className="fixed inset-0 z-[100] bg-black/50 flex items-center justify-center p-4" onClick={closeBulkModal}>
                    <div ref={bulkDialogRef} tabIndex={-1} className="bg-white dark:bg-black dark:border dark:border-neutral-800 p-6 rounded-xl w-full max-w-sm outline-none" onClick={e => e.stopPropagation()}>
                        <h3 className="font-bold mb-4 dark:text-white">Seçilenleri Listeye Ekle</h3>
                        <input
                            type="text"
                            placeholder="Yeni Liste Adı"
                            value={newListName}
                            onChange={(e) => setNewListName(e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter') handleBulkAdd(); }}
                            className="w-full p-2 bg-white border border-gray-200 rounded mb-4 outline-none focus:ring-2 focus:ring-emerald-500 dark:bg-neutral-800 dark:border-neutral-800 dark:text-white"
                        />
                        <div className="flex justify-end gap-2">
                            <button onClick={() => { setPlaylistModal(false); setNewListName(''); }} className="px-4 py-2 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-700 rounded">İptal</button>
                            <button onClick={handleBulkAdd} className="px-4 py-2 bg-emerald-600 text-white rounded hover:bg-emerald-700">Oluştur ve Ekle</button>
                        </div>
                        {playlists.length > 0 && (
                            <div className="mt-4 pt-4 border-t dark:border-neutral-800">
                                <p className="text-xs text-gray-500 mb-2">Veya mevcut listeye ekle:</p>
                                <div className="flex flex-col gap-2 max-h-40 overflow-y-auto">
                                    {playlists.map(p => (
                                        <button
                                            key={p.id}
                                            onClick={() => {
                                                const toAdd = selectedAyahs.filter(s => !p.items.some(pi => pi.number === s.number));
                                                if (toAdd.length === 0) {
                                                    showToast(`Seçilen ayetler zaten '${p.name}' listesinde.`);
                                                } else {
                                                    setPlaylists(prev => prev.map(pr => {
                                                        if (pr.id !== p.id) return pr;
                                                        const existingNums = new Set(pr.items.map(pi => pi.number));
                                                        const fresh = selectedAyahs.filter(s => !existingNums.has(s.number));
                                                        return { ...pr, items: [...pr.items, ...fresh] };
                                                    }));
                                                    showToast(`${toAdd.length} ayet '${p.name}' listesine eklendi.`);
                                                }
                                                setSelectedAyahs([]);
                                                setPlaylistModal(false);
                                            }}
                                            className="text-left text-sm p-2 bg-gray-50 dark:bg-gray-700 text-gray-800 dark:text-gray-100 rounded hover:bg-emerald-50 dark:hover:bg-emerald-900/20 flex items-center justify-between gap-2"
                                        >
                                            <span className="truncate font-medium">{p.name}</span>
                                            <span className="text-xs text-gray-400 shrink-0">{p.items.length} ayet</span>
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
};

const QuranApp = () => (
    <QuranProvider>
        <AppContainer />
    </QuranProvider>
);

const root = ReactDOM.createRoot(document.getElementById('quran-root'));
root.render(
    <ErrorBoundary>
        <QuranApp />
    </ErrorBoundary>
);
