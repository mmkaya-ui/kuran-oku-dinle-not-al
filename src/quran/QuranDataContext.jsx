import React, { createContext, useContext, useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { bigCache, playlists as dbPlaylists, migrateFromLocalStorage } from '../lib/storage.js';
import { publish, subscribeTabSync, withStorageLock } from '../lib/tabSync.js';
import { useQuranPrefs } from './QuranPrefsContext.jsx';
import {
    ARABIC_SCRIPTS,
    AYAH_COUNTS,
    JUZ_DATA,
    REVELATION_ORDER_MAP,
    TEXT_FIELDS,
    analyzeQuranQuery,
    buildSurahCatalog,
    findSurahID,
    findVisibleAyahElement,
    getSurahNameTR,
    isCacheableSurah,
    isCompleteSurah,
    matchesSearchTerms,
    normalizeText,
    safeStorage,
    sortMatches,
    stripArabicDiacritics,
    withTimeout
} from './constants.js';
import {
    globalAyahToCoords,
    hydrateFromCurrent,
    mergePlaylistLists,
    playlistsSignature,
    toLightPlaylists
} from './playlistsSync.js';
import { MUSHAF_PAGE_COUNT, firstAyahOfPage } from './mushafPages.js';
import { CURATED_COLLECTIONS } from './sajdahAndCollections.js';
import {
    BULK_TEXT_COUNT,
    fetchOwnFullText,
    fetchScriptText,
    fetchSearchTextsFromApi,
    fetchSurahText,
    fetchVerseText
} from './textSource.js';
import { fetchSurahWordByWord } from './wordByWord.js';
import { holdCard, onFirstGesture, readingPlaceOf, rememberReadingPlace, topCard } from './readingPlace.js';
import { isGlideUnderWay, markOpenedAyah, scrollMainTo, scrollToAyahElement } from './scrollUtils.js';

const SEARCH_OVERLAY_ID = 'search-view';

const surahCacheKey = (surahNumber) => `quran_surah_v1_${surahNumber}`;

/** Reads a surah from the device; an incomplete or damaged copy counts as "not there" and is fetched again. */
const readCachedSurah = async (surahNumber) => {
    const cached = await bigCache.get(surahCacheKey(surahNumber));
    return isCompleteSurah(cached?.ayahs, surahNumber) ? cached : null;
};

const keepSurah = (surahNumber, { meta, ayahs }) => {
    if (isCacheableSurah(ayahs, surahNumber)) bigCache.set(surahCacheKey(surahNumber), { meta, ayahs }).catch(() => {});
};

/** Downloads a whole surah (Arabic, reading, 6 translations). Stored only when nothing is missing. */
const downloadSurah = async (surahNumber, options) => {
    const surah = await fetchSurahText(surahNumber, options);
    keepSurah(surahNumber, surah);
    return surah;
};

/** The search has just downloaded the whole text: keep it, so results and all surahs also open without internet. */
const keepAllSurahsQuietly = async (surahList) => {
    for (const { meta, ayahs } of surahList) {
        await new Promise(resolve => (window.requestIdleCallback ? window.requestIdleCallback(resolve, { timeout: 400 }) : setTimeout(resolve, 60)));
        const key = surahCacheKey(meta.number);
        if (await readCachedSurah(meta.number)) continue;
        if (!await bigCache.set(key, { meta, ayahs })) return; // device full: reading online keeps working
    }
};

const QuranDataContext = createContext(null);

export const QuranDataProvider = ({ children }) => {
    const { sortType, showToast, viewPrefs } = useQuranPrefs();

    const [surahs] = useState(buildSurahCatalog); // built in: opening the app never waits for a server
    const [ayahs, setAyahs] = useState([]);
    const [scriptState, setScriptState] = useState({ surahNumber: null, map: null });
    const [loadingScript, setLoadingScript] = useState(false);
    const [wbwBySurah, setWbwBySurah] = useState({});     // { [surahNumber]: { [ayahNum]: { [wordPos]: { ar, tr, translit } } } }
    const [activePageNumber, setActivePageNumber] = useState(null);
    const [curatedCollection, setCuratedCollection] = useState(null);
    const curatedCollectionRef = useRef(curatedCollection);
    curatedCollectionRef.current = curatedCollection;
    const [viewMode, setViewMode] = useState('reader');
    const [activeSurah, setActiveSurah] = useState(null);
    const scriptTexts = (scriptState.surahNumber && scriptState.surahNumber === activeSurah?.number) ? scriptState.map : null;
    const [searchQuery, setSearchQuery] = useState('');
    const [currentSearchTerm, setCurrentSearchTerm] = useState('');
    const [searchTerms, setSearchTerms] = useState([]);
    const [allSearchMatches, setAllSearchMatches] = useState([]);
    const [searchSurahFilter, setSearchSurahFilterState] = useState(null);
    const [searchSuggestions, setSearchSuggestions] = useState({ surahId: null, scopeOffer: null });
    const currentSearchTermRef = useRef(currentSearchTerm);
    currentSearchTermRef.current = currentSearchTerm;

    const searchRequestIdRef = useRef(0);
    const searchLoadedOffsetRef = useRef(0);
    const loadingMoreSearchPromiseRef = useRef(null);

    const setSearchSurahFilter = useCallback((nextSurahId) => {
        searchRequestIdRef.current++;
        searchLoadedOffsetRef.current = 0;
        loadingMoreSearchPromiseRef.current = null;
        lastSearchDetailsSigRef.current = '';
        setDetailedResults([]);
        const normalizedId = nextSurahId ? Number(nextSurahId) : null;
        setSearchSurahFilterState(normalizedId);
        const term = currentSearchTermRef.current;
        if (term) {
            setSearchQuery(normalizedId ? `${getSurahNameTR(normalizedId)}: ${term}` : term);
        }
        scrollMainTo(0, { behavior: 'auto' });
    }, []);
    const [recentSearches, setRecentSearches] = useState(() => {
        try {
            const raw = safeStorage.getItem('quran_recent_searches_v1');
            const parsed = raw ? JSON.parse(raw) : [];
            return Array.isArray(parsed) ? parsed.filter(x => typeof x === 'string' && x.trim()).slice(0, 6) : [];
        } catch {
            return [];
        }
    });
    const [detailedResults, setDetailedResults] = useState([]);
    const rawMatches = useMemo(() => {
        const scoped = searchSurahFilter
            ? allSearchMatches.filter(m => Number(m.surah?.number) === Number(searchSurahFilter))
            : allSearchMatches;
        return sortMatches(scoped, sortType);
    }, [allSearchMatches, searchSurahFilter, sortType]);
    const setRawMatches = setAllSearchMatches;
    const [loading, setLoading] = useState(true);
    const [loadingText, setLoadingText] = useState('Kur’an açılıyor...');
    const [fetchError, setFetchError] = useState(null);
    const [searching, setSearching] = useState(false);
    const [displayLimit, setDisplayLimit] = useState(10);
    const [playlistLimit, setPlaylistLimit] = useState(10);

    const [playlists, setPlaylists] = useState([]);
    const [selectedAyahs, setSelectedAyahs] = useState([]);
    const [activePlaylistId, setActivePlaylistId] = useState(null);
    const [bookmark, setBookmark] = useState(null);
    const [ribbons, setRibbons] = useState(() => {
        try {
            const raw = safeStorage.getItem('quran_ribbons_v1');
            const parsed = raw ? JSON.parse(raw) : {};
            return {
                hatim: parsed?.hatim || null,
                ezber: parsed?.ezber || null,
                ders: parsed?.ders || null
            };
        } catch {
            return { hatim: null, ezber: null, ders: null };
        }
    });
    const [storageLoaded, setStorageLoaded] = useState(false);

    // Stable refs shared with Audio & UI without forcing re-renders
    const activePlaylistIdRef = useRef(activePlaylistId);
    const jumpTargetRef = useRef(null);
    const skipDisplayResetRef = useRef(false);
    const autoPlayAfterLoadRef = useRef(false);
    const nextSurahCacheRef = useRef(null);
    const fullQuranIndexRef = useRef(null);
    const searchIndexPromiseRef = useRef(null);
    const searchIndexProgressRef = useRef(null);
    const surahRequestRef = useRef(null); // { controller, surahNumber, background }
    const lastSearchDetailsSigRef = useRef('');
    const wbwOrderRef = useRef([]);
    const jumpScrollTimersRef = useRef(new Set());
    // The verse the reader is on its way to: { target, offset, interrupted }. Leaving the reader meanwhile interrupts it,
    // and the reader then opens at that verse next time instead of somewhere on the way
    const openJumpRef = useRef(null);
    const stopHoldRef = useRef(() => {}); // ends putting a verse back where it stood
    // Set by Back, which returns to a place: { ayah } = the verse that was the active one then. It is not scrolled to
    const keepPlaceRef = useRef(null);
    const scrollPositionsRef = useRef({ reader: 0, search: 0, my_notes: 0, playlists_list: 0, playlist_view: 0 });
    const expandedTafsirsRef = useRef(new Set());
    const expandedNotesRef = useRef(new Set());
    const cachedDiyanetRef = useRef(new Map());

    // Decoupled hooks populated by QuranAudioProvider (no circular imports!)
    const audioHooksRef = useRef({
        stopForNavigation: null,
        setActiveAyah: null,
        playAyah: null,
        prefetchSurahAudioMeta: null,
        prefetchAudio: null,
        autoPlayFailed: null,
        isUserPlaying: () => false
    });

    const clearJumpScrollTimers = useCallback(() => {
        jumpScrollTimersRef.current.forEach(id => clearTimeout(id));
        jumpScrollTimersRef.current.clear();
        openJumpRef.current = null;
        stopHoldRef.current();
    }, []);

    // With `offset` it is no jump to a verse but the return to a place: the verse stands exactly where it stood
    const scheduleJumpScroll = useCallback((target, { shouldPlay = false, initialDelayMs = 120, retryDelayMs = 80, setActiveEvenIfPlaying = false, offset = null } = {}) => {
        clearJumpScrollTimers();
        if (!target) return;
        const jump = { target, offset, interrupted: false };
        openJumpRef.current = jump;
        if (offset === null) keepPlaceRef.current = null;
        let stopWaiting = () => {};
        const arrived = () => {
            stopWaiting();
            if (openJumpRef.current === jump) openJumpRef.current = null;
        };
        const schedule = (fn, ms) => {
            const id = setTimeout(() => {
                jumpScrollTimersRef.current.delete(id);
                fn();
            }, ms);
            jumpScrollTimersRef.current.add(id);
            return id;
        };
        schedule(() => {
            if (target.page) setActivePageNumber(Number(target.page));
            const isReturn = offset !== null;
            const userAlreadyPlaying = !isReturn && !shouldPlay && !setActiveEvenIfPlaying && audioHooksRef.current.isUserPlaying?.();
            if (!userAlreadyPlaying && !isReturn) {
                audioHooksRef.current.setActiveAyah?.(target);
            }
            if (shouldPlay) {
                audioHooksRef.current.playAyah?.(target, { forcePlay: true, automatic: true, isAdvance: true });
            }
            // Don't hijack scroll if the user already started manual playback during the delay
            if (userAlreadyPlaying) { arrived(); return; }
            let attempts = 0;
            const tryScroll = () => {
                if (viewModeRef.current !== 'reader') { jump.interrupted = true; return; } // never scroll another view
                const el = findVisibleAyahElement(target.number);
                if (el && isReturn) {
                    arrived();
                    stopHoldRef.current = holdCard({ number: target.number, offset }, findVisibleAyahElement);
                    return;
                }
                if (el) {
                    const mainScroll = document.getElementById('main-scroll');
                    const alreadyAtTopForFirstAyah = Number(target.numberInSurah) === 1 && (!mainScroll || mainScroll.scrollTop < 80);
                    const goal = alreadyAtTopForFirstAyah ? null : scrollToAyahElement(el, { behavior: 'smooth', isAutoFollow: !!shouldPlay });
                    markOpenedAyah(el);
                    // On a slow phone the smooth scroll takes its time: on the way until the place is really reached
                    stopWaiting = onFirstGesture(() => { if (!jump.interrupted) arrived(); });
                    let looks = 0;
                    const lookAround = () => {
                        if (jump.interrupted) return;
                        if (goal === null || Math.abs(mainScroll.scrollTop - goal) < 60 || ++looks > 20) arrived();
                        else schedule(lookAround, 250);
                    };
                    schedule(lookAround, 500);
                    return;
                }
                if (++attempts < 12) schedule(tryScroll, retryDelayMs);
                else arrived();
            };
            tryScroll();
        }, initialDelayMs);
    }, [clearJumpScrollTimers]);

    useEffect(() => () => {
        clearJumpScrollTimers();
        surahRequestRef.current?.controller.abort();
    }, [clearJumpScrollTimers]);

    const setActivePlaylist = useCallback((p) => {
        if (p && p.isCurated) {
            setCuratedCollection(p);
            setActivePlaylistId(null);
            activePlaylistIdRef.current = null;
            return;
        }
        setCuratedCollection(null);
        const id = p ? p.id : null;
        setActivePlaylistId(id);
        activePlaylistIdRef.current = id;
    }, []);

    const activePlaylist = useMemo(
        () => curatedCollection || playlists.find(p => p.id === activePlaylistId) || null,
        [curatedCollection, playlists, activePlaylistId]
    );

    const sortedSurahs = useMemo(() => {
        return [...surahs].sort((a, b) => {
            if (sortType === 'mushaf') return a.number - b.number;
            return (REVELATION_ORDER_MAP[a.number] || 999) - (REVELATION_ORDER_MAP[b.number] || 999);
        });
    }, [surahs, sortType]);

    // Reset reader scroll memory only when the surah actually changes
    useEffect(() => {
        scrollPositionsRef.current.reader = 0;
        if (viewModeRef.current !== 'reader' || jumpTargetRef.current || jumpScrollTimersRef.current.size > 0) return;
        // A smooth scroll still on its way to a verse of the previous surah would carry on in this one (Safari)
        document.getElementById('main-scroll')?.scrollTo({ top: 0, behavior: 'instant' });
    }, [activeSurah?.number]);

    // Opening a DIFFERENT playlist / collection always starts from the top
    useEffect(() => {
        scrollPositionsRef.current.playlist_view = 0;
    }, [activePlaylist?.id]);

    // Independent scroll position memory per view (Reader / Search / Notes / Lists / Playlist)
    const viewModeRef = useRef(viewMode);
    // The view that stands at its place. None while one is being put back there: scroll events are then late news of the
    // view that was left (Safari reports them up to half a second later)
    const placedViewRef = useRef(null);
    if (viewModeRef.current !== viewMode) {
        // Last look at the view that is being left, while it is still on the screen: its own last event may still be on its way
        const left = viewModeRef.current;
        const main = document.getElementById('main-scroll');
        if (main && placedViewRef.current === left) scrollPositionsRef.current[left] = main.scrollTop;
        placedViewRef.current = null;
        viewModeRef.current = viewMode;
    }
    const lastNonSearchViewRef = useRef('reader');
    if (viewMode !== 'search') lastNonSearchViewRef.current = viewMode;
    useEffect(() => {
        const mainScroll = document.getElementById('main-scroll');
        if (!mainScroll) return;

        const savedScroll = scrollPositionsRef.current[viewMode] || 0;
        const inReader = viewMode === 'reader';
        // A jump belongs to the reader alone: on its account no other view may lose the place it was left at
        const isJumping = () => inReader && !!(jumpTargetRef.current || jumpScrollTimersRef.current.size > 0);
        const leftOnTheWayTo = inReader && openJumpRef.current?.interrupted ? openJumpRef.current : null;
        if (leftOnTheWayTo) clearJumpScrollTimers();
        let cancelled = false;
        let timerId = null;
        const placed = () => { placedViewRef.current = viewMode; };
        const stopRestore = () => { cancelled = true; clearTimeout(timerId); };
        let stopWaiting = () => {};

        if (!isJumping()) {
            stopWaiting = onFirstGesture(() => { stopRestore(); placed(); }, { anywhere: true });
            let attempts = 0;
            // A smooth scroll of the view that was just left carries on in this one (Safari): then stay for a second
            let holdsLeft = isGlideUnderWay() ? 10 : 0;
            const restoreScroll = () => {
                if (cancelled) return;
                if (isJumping()) { placed(); return; }
                const el = leftOnTheWayTo && findVisibleAyahElement(leftOnTheWayTo.target.number);
                if (el && leftOnTheWayTo.offset !== null) {
                    placed();
                    stopHoldRef.current = holdCard({ number: leftOnTheWayTo.target.number, offset: leftOnTheWayTo.offset }, findVisibleAyahElement);
                    return;
                }
                if (el) {
                    scrollToAyahElement(el, { behavior: 'auto' });
                    markOpenedAyah(el);
                    placed();
                    return;
                }
                if (!leftOnTheWayTo) {
                    scrollMainTo(savedScroll, { behavior: 'auto', guardMs: 450 });
                    if (Math.abs(mainScroll.scrollTop - savedScroll) <= 2) {
                        placed();
                        const result = viewMode === 'search' ? resultToHoldRef.current : null;
                        resultToHoldRef.current = null;
                        if (result) stopHoldRef.current = holdCard(result, findVisibleAyahElement);
                        else if (holdsLeft-- > 0) timerId = setTimeout(restoreScroll, 120);
                        return;
                    }
                }
                if (attempts++ < 40) timerId = setTimeout(restoreScroll, 40);
                else placed();
            };
            if (savedScroll > 0 || leftOnTheWayTo) requestAnimationFrame(restoreScroll);
            else restoreScroll();
        } else {
            placed();
        }

        const handleScroll = () => {
            if (placedViewRef.current === viewMode) scrollPositionsRef.current[viewMode] = mainScroll.scrollTop;
        };
        mainScroll.addEventListener('scroll', handleScroll, { passive: true });
        return () => {
            if (inReader && openJumpRef.current) openJumpRef.current.interrupted = true;
            stopHoldRef.current();
            stopRestore();
            stopWaiting();
            mainScroll.removeEventListener('scroll', handleScroll);
        };
    }, [viewMode]);

    const activeSurahRef = useRef(activeSurah);
    activeSurahRef.current = activeSurah;
    const ayahsRef = useRef(ayahs);
    ayahsRef.current = ayahs;

    // Search results left open in the history: key of their entry -> everything needed to show them again
    const keptSearchesRef = useRef(new Map());
    const underResultsRef = useRef(null); // what lies under results that were reached with Back
    const resultToHoldRef = useRef(null); // the result that stood at the top of them
    const searchStateRef = useRef(null);
    searchStateRef.current = { searchQuery, currentSearchTerm, searchTerms, allSearchMatches, searchSurahFilter, searchSuggestions, detailedResults };
    const keepSearchResults = () => {
        const placeKey = history.state?.placeKey;
        if (!placeKey || searchStateRef.current.allSearchMatches.length === 0) return false;
        if (!window.__overlayRegistry?.leaveOpen?.(SEARCH_OVERLAY_ID)) return false;
        const kept = keptSearchesRef.current;
        kept.delete(placeKey);
        kept.set(placeKey, {
            ...searchStateRef.current,
            detailsSig: lastSearchDetailsSigRef.current,
            loadedOffset: searchLoadedOffsetRef.current,
            scrollTop: document.getElementById('main-scroll')?.scrollTop || 0,
            top: topCard()
        });
        if (kept.size > 5) kept.delete(kept.keys().next().value);
        return true;
    };

    const navigate = useCallback((view, extraState = {}) => {
        const { skipHistory, keepResults, ...cleanExtra } = extraState || {};
        const quranVisible = !document.getElementById('quran-root')?.classList.contains('hidden');
        if (quranVisible && !skipHistory) {
            if (viewModeRef.current === 'reader') rememberReadingPlace(ayahsRef.current);
            const state = { quran: true, view, ...cleanExtra };
            const surahNum = cleanExtra.surahNumber || activeSurahRef.current?.number;
            let hash = '#quran';
            if (view === 'reader' && surahNum) {
                hash = cleanExtra.ayahNumber ? `#quran/${surahNum}/${cleanExtra.ayahNumber}` : `#quran/${surahNum}`;
            } else if (view === 'my_notes') {
                hash = '#quran/notes';
            } else if (view === 'playlists_list' || view === 'playlist_view') {
                hash = '#quran/playlists';
            }
            if (viewModeRef.current === 'search' && view !== 'search') {
                // A verse opened from the results: they stay in the history and Back returns to them.
                // Leaving them any other way replaces their entry
                const kept = keepResults && view === 'reader' && keepSearchResults();
                if (!kept) window.__overlayRegistry?.consumeForNavigation?.(SEARCH_OVERLAY_ID);
                underResultsRef.current = null;
            }
            const here = history.state;
            const isSamePlace = !!here?.quran && !here.__overlayId && here.view === view && window.location.hash === hash;
            if (window.__overlayRegistry?.consumeReplaceNavigation?.() || isSamePlace) {
                history.replaceState(state, '', hash);
            } else {
                history.pushState(state, '', hash);
            }
        }
        setViewMode(view);
    }, []);

    // Opens a personal list or a curated collection with its own history entry, so Back returns to the lists
    const openPlaylist = useCallback((playlist) => {
        if (!playlist) return;
        setActivePlaylist(playlist);
        navigate('playlist_view', { playlistId: String(playlist.id), fromList: viewModeRef.current === 'playlists_list' });
    }, [navigate, setActivePlaylist]);

    const openCuratedCollection = useCallback((collection) => {
        if (!collection) return;
        openPlaylist({
            ...collection,
            isCurated: true,
            items: (collection.items || []).map(it => ({ ...it }))
        });
    }, [openPlaylist]);

    const closePlaylist = useCallback(() => {
        if (history.state?.view === 'playlist_view' && history.state?.fromList) {
            history.back(); // the popstate handler below shows the lists
            return;
        }
        setActivePlaylist(null);
        setViewMode('playlists_list');
        try { history.replaceState({ quran: true, view: 'playlists_list' }, '', '#quran/playlists'); } catch {}
    }, [setActivePlaylist]);

    /**
     * Opens a surah. Guarantees:
     *  - the loading state always ends: in the surah, or in an error with "Tekrar Dene"
     *  - a second request for the surah that is already being loaded joins that load (only the target verse changes)
     *  - verses of one surah are never searched for a target that belongs to another surah
     */
    const fetchSurah = useCallback(async (surah, { background = false, skipHistory = false, preserveSearchQuery = false, resetJump = false } = {}) => {
        if (!surah) return;
        const surahNumber = Number(surah.number);
        if (resetJump) jumpTargetRef.current = null;
        if (jumpTargetRef.current?.offset === undefined) keepPlaceRef.current = null;

        // Discard stale jump/autoplay instructions belonging to a different surah
        if (jumpTargetRef.current?.targetSurahNumber && Number(jumpTargetRef.current.targetSurahNumber) !== surahNumber) {
            jumpTargetRef.current = null;
        }
        if (!background && autoPlayAfterLoadRef.current?.targetSurahNumber && Number(autoPlayAfterLoadRef.current.targetSurahNumber) !== surahNumber) {
            autoPlayAfterLoadRef.current = false;
            audioHooksRef.current.autoPlayFailed?.();
        }

        const running = surahRequestRef.current;
        if (!background && running && !running.background && running.surahNumber === surahNumber && !running.controller.signal.aborted) {
            if (!preserveSearchQuery) setSearchQuery('');
            if (!skipHistory) navigate('reader', { surahNumber, ayahNumber: jumpTargetRef.current?.ayahNumber, keepResults: !preserveSearchQuery });
            else setViewMode('reader');
            return;
        }

        const surahIsShown = surahNumber === Number(activeSurahRef.current?.number)
            && Number(ayahsRef.current[0]?.surahNumber) === surahNumber;

        if (running) {
            running.controller.abort();
            surahRequestRef.current = null;
            if (!running.background) setLoading(false);
        }

        // Same surah already on screen + pending jump -> instant scroll without refetch
        if (!background && surahIsShown && jumpTargetRef.current) {
            const { ayahNumber, shouldPlay } = jumpTargetRef.current;
            jumpTargetRef.current = null;
            if (!preserveSearchQuery) setSearchQuery('');
            const idx = ayahsRef.current.findIndex(a => a.numberInSurah === ayahNumber);
            const target = idx >= 0 ? ayahsRef.current[idx] : null;
            skipDisplayResetRef.current = !!target;
            if (!skipHistory) navigate('reader', { surahNumber, ayahNumber: target ? ayahNumber : undefined, keepResults: !preserveSearchQuery });
            else setViewMode('reader');
            if (target) {
                setDisplayLimit(Math.max(idx + 10, 10));
                scheduleJumpScroll(target, { shouldPlay, initialDelayMs: 120, retryDelayMs: 80 });
            }
            return;
        }

        // Same surah already on screen, nothing to jump to: start its audio or go to the top, without a reload
        if (surahIsShown && !jumpTargetRef.current) {
            const autoPlay = autoPlayAfterLoadRef.current;
            autoPlayAfterLoadRef.current = false;
            if (!background) {
                if (!preserveSearchQuery) setSearchQuery('');
                if (!skipHistory) navigate('reader', { surahNumber, keepResults: !preserveSearchQuery });
                else setViewMode('reader');
                openJumpRef.current = null;
                scrollPositionsRef.current.reader = 0;
                if (viewModeRef.current === 'reader') scrollMainTo(0, { behavior: 'auto' }); // else the list or note left now would lose its place
            }
            if (autoPlay) audioHooksRef.current.playAyah?.(ayahsRef.current[0], { automatic: autoPlay.automatic, isAdvance: true });
            return;
        }

        const request = { controller: new AbortController(), surahNumber, background };
        surahRequestRef.current = request;
        const isCurrent = () => surahRequestRef.current === request && !request.controller.signal.aborted;

        if (!background) {
            clearJumpScrollTimers();
            setLoading(true);
            setLoadingText(`${getSurahNameTR(surahNumber)} suresi yükleniyor...`);
            setFetchError(null);
            if (!skipHistory) navigate('reader', { surahNumber, ayahNumber: jumpTargetRef.current?.ayahNumber, keepResults: !preserveSearchQuery });
            else setViewMode('reader');
            if (!preserveSearchQuery) setSearchQuery('');
            setAllSearchMatches([]);
            setSearchSurahFilterState(null);
            setSearchTerms([]);
            setSearchSuggestions({ surahId: null, scopeOffer: null });
            setDetailedResults([]);
            skipDisplayResetRef.current = false;
            setActiveSurah(surah);
        }

        const show = ({ meta, ayahs: nextAyahs }) => {
            setActiveSurah({ ...surah, ...(meta || {}), number: surahNumber });
            setAyahs(nextAyahs);
            setFetchError(null);
        };
        const fail = (message) => {
            jumpTargetRef.current = null;
            const wasAutoPlay = !!autoPlayAfterLoadRef.current;
            autoPlayAfterLoadRef.current = false;
            // In the background the reader keeps showing the surah the user was reading
            if (!background) {
                setAyahs([]);
                setFetchError({ surah });
            }
            if (wasAutoPlay) audioHooksRef.current.autoPlayFailed?.();
            showToast(message, { tone: 'warn', duration: 5000 });
        };

        try {
            const cached = await readCachedSurah(surahNumber);
            if (!isCurrent()) return;
            if (cached) {
                show(cached);
                return;
            }
            if (!navigator.onLine) {
                fail('Bu sure çevrimdışı için henüz indirilmemiş.');
                return;
            }
            const fresh = await downloadSurah(surahNumber, { signal: request.controller.signal });
            if (isCurrent()) show(fresh);
        } catch (e) {
            if (!isCurrent() || e?.name === 'AbortError') return;
            console.error(e);
            fail('Sure yüklenemedi.');
        } finally {
            if (surahRequestRef.current === request) {
                surahRequestRef.current = null;
                if (!background) setLoading(false);
            }
        }
    }, [navigate, showToast, scheduleJumpScroll, clearJumpScrollTimers]);

    const prefetchSurah = useCallback(async (surah) => {
        if (!surah) return;
        try {
            let data = await readCachedSurah(surah.number);
            const fromNetwork = !data;
            if (!data) {
                if (!navigator.onLine) return;
                data = await downloadSurah(surah.number);
            }
            nextSurahCacheRef.current = { surah: { ...surah, ...(data.meta || {}) }, ayahs: data.ayahs };
            audioHooksRef.current.prefetchSurahAudioMeta?.(surah.number);
            if (fromNetwork && audioHooksRef.current.isUserPlaying?.()) {
                audioHooksRef.current.prefetchAudio?.(data.ayahs[0]);
            }
        } catch (e) {
            console.warn(`[Prefetch] Failed for surah ${surah.number}:`, e);
        }
    }, []);

    // Prefetch next Surah
    useEffect(() => {
        if (!activeSurah || sortedSurahs.length === 0) return;
        nextSurahCacheRef.current = null;
        const currentIdx = sortedSurahs.findIndex(s => s.number === activeSurah.number);
        const nextSurah = (currentIdx !== -1 && currentIdx < sortedSurahs.length - 1) ? sortedSurahs[currentIdx + 1] : null;
        if (nextSurah) {
            const timer = setTimeout(() => prefetchSurah(nextSurah), 3000);
            return () => clearTimeout(timer);
        }
    }, [activeSurah, sortedSurahs, prefetchSurah]);

    // Jump target & autoPlayAfterLoad handler when ayahs load
    useEffect(() => {
        if (ayahs.length === 0) return;
        const loadedSurahNum = Number(ayahs[0]?.surahNumber);

        if (jumpTargetRef.current) {
            const { ayahNumber, shouldPlay, targetSurahNumber, offset } = jumpTargetRef.current;
            if (!targetSurahNumber || Number(targetSurahNumber) === loadedSurahNum) {
                jumpTargetRef.current = null;
                const target = ayahs.find(a => a.numberInSurah === ayahNumber);
                if (target) {
                    const idx = ayahs.indexOf(target);
                    skipDisplayResetRef.current = true;
                    setDisplayLimit(Math.max(idx + 10, 10));
                    scheduleJumpScroll(target, offset === undefined
                        ? { shouldPlay, initialDelayMs: 220, retryDelayMs: 100 }
                        : { initialDelayMs: 0, offset });
                    return;
                }
            }
        }

        if (autoPlayAfterLoadRef.current) {
            const instruction = autoPlayAfterLoadRef.current;
            if (!instruction.targetSurahNumber || Number(instruction.targetSurahNumber) === loadedSurahNum) {
                autoPlayAfterLoadRef.current = false;
                audioHooksRef.current.playAyah?.(ayahs[0], { automatic: instruction.automatic, isAdvance: true });
            }
        }
    }, [ayahs, scheduleJumpScroll]);

    // --- Playlists: loading, saving, and staying in step with other tabs ---
    const playlistsBaseRef = useRef([]);   // storage form of what this tab knows to be saved
    const playlistsStateRef = useRef(playlists);
    playlistsStateRef.current = playlists;
    const playlistSyncChainRef = useRef(Promise.resolve());

    /** Merges this tab's lists with the saved ones under a lock, saves, and shows the result. */
    const syncPlaylists = useCallback(({ failMessage = 'Listeler kaydedilemedi! Cihazın depolama alanını kontrol edin.' } = {}) => {
        const run = () => withStorageLock('playlists', async () => {
            // A hanging database must end in a visible error, not in lists that silently stop being saved
            const stored = await withTimeout(dbPlaylists.getStored(), 8000);
            const local = toLightPlaylists(playlistsStateRef.current);
            // No record at all although there was one: the browser wiped it. That is not "deleted in another tab".
            const remote = stored ? toLightPlaylists(stored) : playlistsBaseRef.current;
            const merged = mergePlaylistLists(playlistsBaseRef.current, local, remote);
            const mergedSig = playlistsSignature(merged);
            if (mergedSig !== playlistsSignature(remote) || (!stored && merged.length > 0)) {
                await withTimeout(dbPlaylists.setAll(merged), 15000);
                publish('playlists');
            }
            playlistsBaseRef.current = merged;
            if (mergedSig !== playlistsSignature(local)) {
                // `current` may already hold a change made while we were saving: merge, never overwrite
                setPlaylists(current => hydrateFromCurrent(
                    mergePlaylistLists(local, toLightPlaylists(current), merged),
                    current
                ));
            }
        });
        playlistSyncChainRef.current = playlistSyncChainRef.current.then(run).catch((err) => {
            console.error('[Playlists] sync failed:', err);
            showToast(failMessage, { tone: 'warn', duration: 7000 });
        });
        return playlistSyncChainRef.current;
    }, [showToast]);

    useEffect(() => {
        const load = async () => {
            try { await migrateFromLocalStorage(); } catch (e) { console.warn('Migration failed', e); }
            await syncPlaylists({ failMessage: 'Listeler şu an okunamadı. Sayfayı yenileyip tekrar deneyin.' });
        };
        // A stuck IndexedDB (seen on iOS) must not keep the app closed; the lists simply appear when they arrive
        withTimeout(load(), 4000, null).catch(() => {}).finally(() => setStorageLoaded(true));

        const unsubscribe = subscribeTabSync('playlists', () => { syncPlaylists(); });
        const onVisible = () => { if (document.visibilityState === 'visible') syncPlaylists(); };
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            unsubscribe();
            document.removeEventListener('visibilitychange', onVisible);
        };
    }, [syncPlaylists]);

    useEffect(() => {
        if (!storageLoaded) return;
        if (playlistsSignature(toLightPlaylists(playlists)) === playlistsSignature(playlistsBaseRef.current)) return;
        syncPlaylists();
    }, [playlists, storageLoaded, syncPlaylists]);

    // The open list was deleted (here or in another tab): never leave an empty page behind
    useEffect(() => {
        if (viewMode === 'playlist_view' && storageLoaded && !activePlaylist) setViewMode('playlists_list');
    }, [viewMode, storageLoaded, activePlaylist]);

    // Initial route: shared link -> "Son Okunan" surah -> first surah available
    useEffect(() => {
        if (!storageLoaded) return;

        let saved = null;
        const savedRaw = safeStorage.getItem('quran_bookmark');
        if (savedRaw) {
            try { saved = JSON.parse(savedRaw); } catch { safeStorage.removeItem('quran_bookmark'); }
        }
        if (saved && typeof saved === 'object') {
            if (saved.number && (!saved.numberInSurah || !saved.surahNumber)) {
                const coords = globalAyahToCoords(saved.number);
                if (coords) {
                    saved = { ...saved, ...coords, surah: getSurahNameTR(coords.surahNumber) };
                    safeStorage.setItem('quran_bookmark', JSON.stringify(saved));
                }
            }
            setBookmark(saved);
        }

        const open = (surahNumber, ayahNumber = null) => {
            const target = surahs.find(x => x.number === Number(surahNumber));
            if (!target) return false;
            if (ayahNumber) {
                jumpTargetRef.current = { targetSurahNumber: target.number, ayahNumber, shouldPlay: false };
            }
            fetchSurah(target, { skipHistory: true });
            return true;
        };

        const route = window.__pendingQuranRoute;
        window.__pendingQuranRoute = null;
        if (route?.view === 'my_notes' || route?.view === 'playlists_list') {
            setViewMode(route.view);
            setLoading(false);
            setLoadingText('');
            return;
        }
        if (route?.view === 'reader' && route.surahNumber && open(route.surahNumber, route.ayahNumber)) return;
        if (saved?.surahNumber && open(saved.surahNumber)) return;
        if (navigator.onLine) { open(1); return; }

        // Offline without a bookmark: prefer a surah that is really on the device
        (async () => {
            let first = 1;
            if (!(await readCachedSurah(1))) {
                const stored = (await bigCache.keys())
                    .map(k => Number(/^quran_surah_v1_(\d+)$/.exec(String(k))?.[1]))
                    .filter(n => n >= 1 && n <= 114)
                    .sort((x, y) => x - y);
                if (stored.length > 0) first = stored[0];
            }
            open(first);
        })();
    }, [storageLoaded, fetchSurah, surahs]);

    const fetchDetailsForMatches = useCallback(async (matchesToFetch) => {
        if (!Array.isArray(matchesToFetch) || matchesToFetch.length === 0) return [];

        // Check IndexedDB surah cache first (100% instant & zero-network when Tier 1 or Surah is cached!)
        const uniqueSurahs = [...new Set(matchesToFetch.map(m => Number(m?.surah?.number)).filter(Boolean))];
        const cachedSurahMap = new Map();
        await Promise.all(uniqueSurahs.map(async (sNum) => {
            const cached = await readCachedSurah(sNum);
            if (cached) cachedSurahMap.set(sNum, cached.ayahs);
        }));

        const promises = matchesToFetch.map(async (match) => {
            const sNum = Number(match?.surah?.number);
            const aNum = Number(match?.numberInSurah);
            const hit = cachedSurahMap.get(sNum)?.[aNum - 1];
            if (hit) return hit;
            if (!navigator.onLine) return null;
            try {
                return await fetchVerseText(sNum, aNum, {
                    onSurah: (surah) => {
                        if (cachedSurahMap.has(sNum)) return;
                        cachedSurahMap.set(sNum, surah.ayahs);
                        keepSurah(sNum, surah);
                    }
                });
            } catch (err) {
                console.warn(`[Ayah] ${sNum}:${aNum} alınamadı:`, err);
                return null;
            }
        });
        return (await Promise.all(promises)).filter(Boolean);
    }, []);

    // Load the verse texts of the open list, five at a time. Whatever fails stays marked and is tried again
    // when the list is reopened or the connection comes back.
    const [onlineTick, setOnlineTick] = useState(0);
    const hydrationTriedRef = useRef({ scope: '', numbers: new Set() });
    useEffect(() => {
        const onOnline = () => setOnlineTick(t => t + 1);
        window.addEventListener('online', onOnline);
        return () => window.removeEventListener('online', onOnline);
    }, []);

    const hydrationScope = activePlaylist ? `${activePlaylist.id}|${onlineTick}` : '';
    const nextPartialsKey = useMemo(() => {
        if (!activePlaylist) return '';
        const tried = hydrationTriedRef.current.scope === hydrationScope ? hydrationTriedRef.current.numbers : new Set();
        return [...new Set(activePlaylist.items.filter(i => i.isPartial && !tried.has(Number(i.number))).map(i => Number(i.number)))]
            .slice(0, 5)
            .join(',');
    }, [activePlaylist, hydrationScope]);

    useEffect(() => {
        if (hydrationTriedRef.current.scope !== hydrationScope) {
            hydrationTriedRef.current = { scope: hydrationScope, numbers: new Set() };
        }
        if (!activePlaylist || !nextPartialsKey) return;
        const numbers = nextPartialsKey.split(',').map(Number);
        const playlistId = activePlaylist.id;
        const isCurated = !!activePlaylist.isCurated;
        let cancelled = false;

        (async () => {
            const matches = numbers.map(globalAyahToCoords).filter(Boolean)
                .map(c => ({ surah: { number: c.surahNumber }, numberInSurah: c.numberInSurah }));
            const details = await fetchDetailsForMatches(matches).catch(() => []);
            if (cancelled) return;
            numbers.forEach(n => hydrationTriedRef.current.numbers.add(n));
            const loaded = new Map(details.map(d => [Number(d.number), d]));
            // A new items array is made even when nothing loaded, so the next five are tried
            const mergeItems = (items) => items.map(item => loaded.get(Number(item.number)) || item);
            if (isCurated) {
                setCuratedCollection(prev => (prev && prev.id === playlistId ? { ...prev, items: mergeItems(prev.items) } : prev));
            } else {
                setPlaylists(prev => prev.map(p => (String(p.id) === String(playlistId) ? { ...p, items: mergeItems(p.items) } : p)));
            }
        })();
        return () => { cancelled = true; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [hydrationScope, nextPartialsKey, fetchDetailsForMatches]);

    // Jump to Juz (1-30)
    const jumpToJuz = useCallback((juzNumber, { preserveSearchQuery = false } = {}) => {
        const jNum = parseInt(juzNumber, 10);
        const entry = JUZ_DATA[jNum - 1];
        if (!entry) return;
        const targetSurah = surahs.find(s => s.number === entry.surah);
        if (!targetSurah) return;
        jumpTargetRef.current = { targetSurahNumber: targetSurah.number, ayahNumber: entry.ayah, shouldPlay: false };
        fetchSurah(targetSurah, { preserveSearchQuery });
        showToast(`${jNum}. Cüz — ${getSurahNameTR(entry.surah)} ${entry.ayah}. Ayet`);
    }, [surahs, fetchSurah, showToast]);

    // Jump to Mushaf Page (1-604)
    const jumpToPage = useCallback((pageNumber, { preserveSearchQuery = false } = {}) => {
        const pNum = parseInt(pageNumber, 10);
        const start = firstAyahOfPage(pNum);
        if (!start) {
            showToast(`Sayfa numarası 1 ile ${MUSHAF_PAGE_COUNT} arasında olmalıdır.`);
            return;
        }
        setActivePageNumber(pNum);
        jumpTargetRef.current = { targetSurahNumber: start.surah, ayahNumber: start.ayah, shouldPlay: false };
        fetchSurah(surahs[start.surah - 1], { preserveSearchQuery });
        showToast(`Sayfa ${pNum} — ${getSurahNameTR(start.surah)} ${start.ayah}. Ayet`);
    }, [surahs, fetchSurah, showToast]);

    const currentMushafPage = activePageNumber || ayahs[0]?.page || null;
    const goToNextPage = useCallback(() => {
        const cur = activePageNumber || ayahsRef.current[0]?.page || 1;
        if (cur < MUSHAF_PAGE_COUNT) jumpToPage(cur + 1);
    }, [activePageNumber, jumpToPage]);

    const goToPrevPage = useCallback(() => {
        const cur = activePageNumber || ayahsRef.current[0]?.page || 1;
        if (cur > 1) jumpToPage(cur - 1);
    }, [activePageNumber, jumpToPage]);

    // Sync activePageNumber with newly loaded surah's opening page if not explicitly jumped
    useEffect(() => {
        if (ayahs.length > 0 && ayahs[0]?.page) {
            setActivePageNumber(prev => {
                const inThisSurah = ayahs.some(a => Number(a.page) === Number(prev));
                return inThisSurah ? prev : Number(ayahs[0].page);
            });
        }
    }, [ayahs]);

    // Load Turkish WBW meanings on-demand with true recency LRU (bounded to 12 surahs in React RAM)
    const loadWbwForSurah = useCallback(async (surahNum) => {
        const sNum = parseInt(surahNum || activeSurahRef.current?.number, 10);
        if (!(sNum >= 1 && sNum <= 114)) return null;
        const data = await fetchSurahWordByWord(sNum);
        if (data) {
            const order = wbwOrderRef.current;
            const existingIdx = order.indexOf(sNum);
            if (existingIdx !== -1) order.splice(existingIdx, 1);
            order.push(sNum);
            const evicted = [];
            while (order.length > 12) {
                evicted.push(order.shift());
            }
            setWbwBySurah(prev => {
                if (prev[sNum] === data && evicted.length === 0) return prev;
                const next = { ...prev, [sNum]: data };
                for (const oldNum of evicted) delete next[oldNum];
                return next;
            });
        }
        return data;
    }, []);

    const reloadBookmarkFromStorage = useCallback(() => {
        try {
            const raw = safeStorage.getItem('quran_bookmark');
            setBookmark(raw ? JSON.parse(raw) : null);
        } catch {}
        try {
            const rawRibbons = safeStorage.getItem('quran_ribbons_v1');
            const parsed = rawRibbons ? JSON.parse(rawRibbons) : {};
            setRibbons({
                hatim: parsed?.hatim || null,
                ezber: parsed?.ezber || null,
                ders: parsed?.ders || null
            });
        } catch {}
    }, []);

    const setRibbonBookmark = useCallback((slotId, ayahObj) => {
        if (!['hatim', 'ezber', 'ders'].includes(slotId) || !ayahObj) return;
        const entry = {
            surah: ayahObj.surahName || getSurahNameTR(ayahObj.surahNumber) || '',
            surahNumber: Number(ayahObj.surahNumber),
            numberInSurah: Number(ayahObj.numberInSurah),
            number: Number(ayahObj.number),
            savedAt: Date.now()
        };
        setRibbons(prev => {
            const next = { ...prev, [slotId]: entry };
            safeStorage.setItem('quran_ribbons_v1', JSON.stringify(next));
            return next;
        });
    }, []);

    const clearRibbonBookmark = useCallback((slotId) => {
        if (!['hatim', 'ezber', 'ders'].includes(slotId)) return;
        setRibbons(prev => {
            const next = { ...prev, [slotId]: null };
            safeStorage.setItem('quran_ribbons_v1', JSON.stringify(next));
            return next;
        });
    }, []);

    const renamePlaylist = useCallback((playlistId, nextName) => {
        const clean = String(nextName || '').trim();
        if (!clean) return false;
        setPlaylists(prev => prev.map(p => (String(p.id) === String(playlistId) ? { ...p, name: clean } : p)));
        showToast(`Liste adı '${clean}' olarak güncellendi ✓`);
        return true;
    }, [showToast]);

    const movePlaylistItem = useCallback((playlistId, fromIndex, toIndex) => {
        setPlaylists(prev => prev.map(p => {
            if (String(p.id) !== String(playlistId)) return p;
            const items = [...(p.items || [])];
            if (fromIndex < 0 || toIndex < 0 || fromIndex >= items.length || toIndex >= items.length || fromIndex === toIndex) {
                return p;
            }
            const [moved] = items.splice(fromIndex, 1);
            items.splice(toIndex, 0, moved);
            return { ...p, items };
        }));
    }, []);

    const saveRecentSearch = useCallback((term) => {
        const clean = String(term || '').trim();
        if (clean.length < 2 || /^\d+$/.test(clean)) return;
        setRecentSearches(prev => {
            const normClean = normalizeText(clean);
            const next = [clean, ...prev.filter(x => normalizeText(x) !== normClean)].slice(0, 6);
            safeStorage.setItem('quran_recent_searches_v1', JSON.stringify(next));
            return next;
        });
    }, []);

    const removeRecentSearch = useCallback((term) => {
        setRecentSearches(prev => {
            const next = prev.filter(x => x !== term);
            safeStorage.setItem('quran_recent_searches_v1', JSON.stringify(next));
            return next;
        });
    }, []);

    const clearRecentSearches = useCallback(() => {
        setRecentSearches([]);
        safeStorage.removeItem('quran_recent_searches_v1');
    }, []);

    const exitSearch = useCallback(() => {
        searchRequestIdRef.current++;
        setSearchQuery('');
        setCurrentSearchTerm('');
        setSearchTerms([]);
        setAllSearchMatches([]);
        setSearchSurahFilterState(null);
        setSearchSuggestions({ surahId: null, scopeOffer: null });
        setDetailedResults([]);
        setSearching(false);
        setLoadingText('');
        if (viewModeRef.current === 'search') {
            setViewMode(lastNonSearchViewRef.current || 'reader');
            // Results that were reached with Back: under them lies what was open before the search
            const under = underResultsRef.current;
            underResultsRef.current = null;
            if (under) window.dispatchQuranNavigation?.(under);
        }
    }, []);

    // Phone "Back" on the search results closes the search instead of leaving the app
    const exitSearchRef = useRef(exitSearch);
    exitSearchRef.current = exitSearch;
    useEffect(() => {
        if (viewMode !== 'search') return;
        window.__overlayRegistry?.push(SEARCH_OVERLAY_ID, () => exitSearchRef.current());
        // Does nothing when Back or navigate() has already taken the entry off
        return () => { window.__overlayRegistry?.pop(SEARCH_OVERLAY_ID); };
    }, [viewMode]);

    const jumpToSurahAyah = useCallback((surahNumber, ayahNumber = 1, { stopAudio = false, preserveSearchQuery = false } = {}) => {
        const sNum = Number(surahNumber);
        const aNum = Number(ayahNumber) || 1;
        const sInfo = surahs.find(s => s.number === sNum);
        if (!sInfo) return false;
        if (aNum > sInfo.numberOfAyahs) {
            showToast(`${getSurahNameTR(sNum)} suresi ${sInfo.numberOfAyahs} ayettir.`);
            return false;
        }
        if (stopAudio) audioHooksRef.current.stopForNavigation?.();
        const isShown = Number(ayahsRef.current[0]?.surahNumber) === sNum;
        // Always set or clear it, so an older jump to another verse of this surah can never win
        jumpTargetRef.current = (aNum > 1 || isShown)
            ? { targetSurahNumber: sNum, ayahNumber: aNum, shouldPlay: false }
            : null;
        fetchSurah(sInfo, { preserveSearchQuery });
        return true;
    }, [surahs, fetchSurah, showToast]);

    /**
     * The full-text index: from memory, from the device, or built once from the server.
     * All searches share ONE download; typing on never cancels or restarts it.
     */
    const ensureSearchIndex = useCallback(() => {
        if (fullQuranIndexRef.current) return Promise.resolve(fullQuranIndexRef.current);
        if (searchIndexPromiseRef.current) return searchIndexPromiseRef.current;

        const build = async () => {
            const CACHE_KEY = 'quran_index_v3';
            const cached = await bigCache.get(CACHE_KEY);
            if (Array.isArray(cached) && cached.length === 6236 && cached.every(x => x?.surah?.number && x.number && x.numberInSurah)) {
                const isCurrentForm = typeof cached[0].normalizedText === 'string'
                    && !cached.slice(0, 50).some(x => normalizeText(x.normalizedText) !== x.normalizedText);
                if (isCurrentForm) {
                    fullQuranIndexRef.current = cached;
                    return cached;
                }
            }
            if (!navigator.onLine) {
                const err = new Error('offline');
                err.name = 'OfflineIndexError';
                throw err;
            }

            let textsByKey; // { diyanet: [[verse texts of surah 1], ...], ... }
            let complete = true;
            searchIndexProgressRef.current?.(0, BULK_TEXT_COUNT);
            const own = await fetchOwnFullText();
            if (own) {
                searchIndexProgressRef.current?.(BULK_TEXT_COUNT, BULK_TEXT_COUNT);
                textsByKey = Object.fromEntries(TEXT_FIELDS.map(f => [f === 'text' ? 'arabic' : f, own.map(s => s.ayahs.map(a => a[f]))]));
            } else {
                const loaded = await fetchSearchTextsFromApi({ onProgress: (done, total) => searchIndexProgressRef.current?.(done, total) });
                if (loaded.length === 0) throw new Error('Hiçbir meal indirilemedi.');
                textsByKey = Object.fromEntries(loaded.map(({ key, surahs: list }) => [key, list.map(s => (s.ayahs || []).map(a => a?.text || ''))]));
                complete = loaded.length === BULK_TEXT_COUNT;
                if (!complete) {
                    // Usable now, but not remembered: the next search tries to complete it
                    showToast(`${BULK_TEXT_COUNT - loaded.length} metin indirilemedi; arama sonuçları eksik olabilir.`, { tone: 'warn', duration: 6000 });
                }
            }

            const index = [];
            const keys = Object.keys(textsByKey);
            let number = 0;
            AYAH_COUNTS.forEach((count, i) => {
                for (let j = 0; j < count; j++) {
                    const combined = keys.map((key) => {
                        const raw = textsByKey[key][i]?.[j] || '';
                        return key === 'arabic' ? stripArabicDiacritics(raw) : raw;
                    }).join(' ');
                    index.push({ surah: { number: i + 1 }, number: ++number, numberInSurah: j + 1, normalizedText: normalizeText(combined) });
                }
            });

            if (complete) {
                fullQuranIndexRef.current = index;
                // Only a complete index is kept on the device
                bigCache.set(CACHE_KEY, index)
                    .then(() => Promise.all([bigCache.remove('quran_index_v2'), bigCache.remove('quran_index_v2_ts')]))
                    .then(() => (own ? keepAllSurahsQuietly(own) : null))
                    .catch(() => {});
            }
            return index;
        };

        const promise = build().finally(() => { searchIndexPromiseRef.current = null; });
        searchIndexPromiseRef.current = promise;
        return promise;
    }, [showToast]);

    const handleSearch = useCallback(async (queryRaw, { isSubmit = false } = {}) => {
        const currentRequestId = ++searchRequestIdRef.current;
        searchLoadedOffsetRef.current = 0;
        loadingMoreSearchPromiseRef.current = null;

        const trimmed = String(queryRaw || '').trim();
        if (!trimmed) {
            exitSearch();
            return 'empty';
        }

        const analysis = analyzeQuranQuery(trimmed, { isSubmit });

        // 1. Direct unambiguous navigation commands (Juz / Page / Surah+Ayah / "X suresi" / Enter on pure Surah#)
        // Keep the typed query visible in the search box so users can see/adjust (e.g. "kehf 35" -> "kehf 36")!
        if (analysis.type === 'juz') {
            setSearchQuery(queryRaw);
            if (isSubmit) saveRecentSearch(trimmed);
            jumpToJuz(analysis.juz, { preserveSearchQuery: true });
            setSearching(false);
            return 'command';
        }
        if (analysis.type === 'page') {
            setSearchQuery(queryRaw);
            if (isSubmit) saveRecentSearch(trimmed);
            setSearching(true);
            jumpToPage(analysis.page, { preserveSearchQuery: true });
            if (currentRequestId === searchRequestIdRef.current) {
                setSearching(false);
            }
            return 'command';
        }
        if (analysis.type === 'surah_ayah' || analysis.type === 'surah_direct') {
            const targetVerseNum = analysis.type === 'surah_ayah' ? analysis.ayahNum : 1;
            setSearchQuery(queryRaw);
            const ok = jumpToSurahAyah(analysis.surahId, targetVerseNum, { stopAudio: true, preserveSearchQuery: true });
            if (ok && isSubmit) saveRecentSearch(trimmed);
            setSearching(false);
            if (!ok && viewModeRef.current === 'search') {
                setViewMode(lastNonSearchViewRef.current || 'reader');
            }
            return 'command';
        }

        // 2. Full-text search (with non-hijacking quick-jump & surah-scope offers)
        const displaySearchTerm = analysis.searchText || trimmed;
        const wordSurahId = !displaySearchTerm.includes('"')
            ? findSurahID(displaySearchTerm, { allowPrefix: false })
            : null;
        const bareSurahSuggestion = analysis.scopedSurahId ? wordSurahId : (analysis.suggestedSurahId || null);

        setSearchQuery(queryRaw);
        scrollPositionsRef.current.search = 0;
        if (viewModeRef.current === 'search') {
            scrollMainTo(0, { behavior: 'auto' });
        }
        if (viewModeRef.current === 'reader') rememberReadingPlace(ayahsRef.current);
        setSearching(true);
        setViewMode('search');
        setAllSearchMatches([]);
        setDetailedResults([]);
        setSearchSurahFilterState(analysis.scopedSurahId || null);
        setCurrentSearchTerm(displaySearchTerm);
        setSearchTerms(analysis.terms || []);
        setSearchSuggestions({ surahId: bareSurahSuggestion, scopeOffer: null });

        // Progress of the (shared) first-time index download is shown by the newest search only
        searchIndexProgressRef.current = (done, total) => {
            if (currentRequestId === searchRequestIdRef.current) setLoadingText(`Mealler hazırlanıyor (${done}/${total})...`);
        };

        try {
            let quranData;
            try {
                quranData = await ensureSearchIndex();
            } catch (err) {
                if (currentRequestId !== searchRequestIdRef.current) return;
                console.error('Indexing failed:', err);
                showToast(err?.name === 'OfflineIndexError'
                    ? 'Arama indeksi çevrimdışı için henüz indirilmemiş.'
                    : 'Arama hazırlanamadı. Bağlantınızı kontrol edip tekrar deneyin.', { tone: 'warn', duration: 5000 });
                if (viewModeRef.current === 'search') setViewMode(lastNonSearchViewRef.current || 'reader');
                return;
            }
            if (currentRequestId !== searchRequestIdRef.current) return;

            const terms = analysis.terms || [];
            const fullMatches = terms.length > 0
                ? quranData.filter(item => matchesSearchTerms(item.normalizedText, terms))
                : [];

            // Compute 1-tap surah-scope offer count (e.g. "bakara namaz" -> "Bakara Suresi içinde 'namaz' ara (X)")
            let scopeOffer = null;
            if (analysis.suggestedScope) {
                const { surahId, remainder, terms: scopeTerms } = analysis.suggestedScope;
                let count = 0;
                for (const item of quranData) {
                    if (item.surah.number === surahId && matchesSearchTerms(item.normalizedText, scopeTerms)) {
                        count++;
                    }
                }
                if (count > 0) scopeOffer = { surahId, remainder, count };
            }

            const scopedForInitial = analysis.scopedSurahId
                ? fullMatches.filter(m => Number(m.surah?.number) === Number(analysis.scopedSurahId))
                : fullMatches;
            const sortedInitial = sortMatches(scopedForInitial, sortType);
            const top5 = sortedInitial.slice(0, 5);
            lastSearchDetailsSigRef.current = `${analysis.scopedSurahId || 'all'}|${sortType}|${top5.map(m => m.number).join(',')}`;
            searchLoadedOffsetRef.current = top5.length;

            setSearchSuggestions({ surahId: bareSurahSuggestion, scopeOffer });
            setAllSearchMatches(fullMatches);
            setSearchSurahFilterState(analysis.scopedSurahId || null);
            if (isSubmit) saveRecentSearch(trimmed);

            if (top5.length === 0) {
                setDetailedResults([]);
            } else {
                const details = await fetchDetailsForMatches(top5);
                if (currentRequestId !== searchRequestIdRef.current) return;
                setDetailedResults(details);
            }
            return 'search';
        } catch (e) {
            console.error('Search error:', e);
        } finally {
            if (currentRequestId === searchRequestIdRef.current) {
                setSearching(false);
                setLoadingText('');
            }
        }
    }, [sortType, ensureSearchIndex, fetchDetailsForMatches, jumpToJuz, jumpToPage, jumpToSurahAyah, exitSearch, saveRecentSearch, showToast]);

    const rawMatchesRef = useRef(rawMatches);
    rawMatchesRef.current = rawMatches;
    const detailedResultsRef = useRef(detailedResults);
    detailedResultsRef.current = detailedResults;

    // Shared race-safe next-page search hydration (cursor-based so failed items never stall pagination)
    const loadMoreSearchResults = useCallback(() => {
        if (loadingMoreSearchPromiseRef.current) return loadingMoreSearchPromiseRef.current;
        const all = rawMatchesRef.current;
        const startOffset = Math.max(searchLoadedOffsetRef.current, detailedResultsRef.current.length);
        if (startOffset >= all.length) return Promise.resolve([]);
        const nextBatch = all.slice(startOffset, startOffset + 5);
        if (nextBatch.length === 0) return Promise.resolve([]);

        const reqId = searchRequestIdRef.current;
        const task = (async () => {
            try {
                const newDetails = await fetchDetailsForMatches(nextBatch);
                if (reqId !== searchRequestIdRef.current) return [];
                const ordered = nextBatch.map(m => newDetails.find(d =>
                    Number(d.number) === Number(m.number)
                    || (Number(d.surahNumber) === Number(m.surah?.number) && Number(d.numberInSurah) === Number(m.numberInSurah))
                )).filter(Boolean);
                // Nothing arrived (connection lost): stay here, so these results are tried again on the next scroll
                if (ordered.length === 0) return [];
                searchLoadedOffsetRef.current = startOffset + nextBatch.length;
                setDetailedResults(prev => {
                    const existing = new Set(prev.map(x => x.number));
                    const unique = ordered.filter(x => !existing.has(x.number));
                    return unique.length ? [...prev, ...unique] : prev;
                });
                return ordered;
            } catch (err) {
                console.error('[SearchLoadMore] Failed:', err);
                return [];
            } finally {
                if (loadingMoreSearchPromiseRef.current === task) {
                    loadingMoreSearchPromiseRef.current = null;
                }
            }
        })();
        loadingMoreSearchPromiseRef.current = task;
        return task;
    }, [fetchDetailsForMatches]);

    const prevSortTypeRef = useRef(sortType);
    useEffect(() => {
        if (prevSortTypeRef.current === sortType) return;
        prevSortTypeRef.current = sortType;
        searchRequestIdRef.current++;
        loadingMoreSearchPromiseRef.current = null;
        searchLoadedOffsetRef.current = 0;
        lastSearchDetailsSigRef.current = '';
        setDetailedResults([]);
    }, [sortType]);

    useEffect(() => {
        if (viewMode !== 'search') return;
        if (rawMatches.length === 0) {
            lastSearchDetailsSigRef.current = '';
            searchLoadedOffsetRef.current = 0;
            setDetailedResults([]);
            return;
        }
        const top5 = rawMatches.slice(0, 5);
        const sig = `${searchSurahFilter || 'all'}|${sortType}|${top5.map(m => m.number).join(',')}`;
        if (sig === lastSearchDetailsSigRef.current) return;
        lastSearchDetailsSigRef.current = sig;
        searchLoadedOffsetRef.current = top5.length;

        let active = true;
        const fetchTopDetails = async () => {
            setLoadingText('Sonuçlar güncelleniyor...');
            try {
                const details = await fetchDetailsForMatches(top5);
                if (active) setDetailedResults(details);
            } catch (err) { console.error('[SearchDetails] Failed', err); }
            finally { if (active) setLoadingText(''); }
        };
        fetchTopDetails();
        return () => { active = false; };
    }, [rawMatches, viewMode, searchSurahFilter, sortType, fetchDetailsForMatches]);

    const showKeptSearch = (kept, under) => {
        searchRequestIdRef.current++;
        loadingMoreSearchPromiseRef.current = null;
        lastSearchDetailsSigRef.current = kept.detailsSig;
        searchLoadedOffsetRef.current = kept.loadedOffset;
        scrollPositionsRef.current.search = kept.scrollTop;
        resultToHoldRef.current = kept.top;
        underResultsRef.current = under;
        setSearching(false);
        setSearchQuery(kept.searchQuery);
        setCurrentSearchTerm(kept.currentSearchTerm);
        setSearchTerms(kept.searchTerms);
        setAllSearchMatches(kept.allSearchMatches);
        setSearchSurahFilterState(kept.searchSurahFilter);
        setSearchSuggestions(kept.searchSuggestions);
        setDetailedResults(kept.detailedResults);
        setViewMode('search');
    };

    // Global Navigation Handler (PopState, Hash Changes & Schedule <-> Quran Bridge)
    useEffect(() => {
        window.__getActiveQuranRoute = () => ({
            view: viewModeRef.current,
            surahNumber: activeSurahRef.current?.number || null
        });
        window.dispatchQuranNavigation = (asked) => {
            if (!asked) return;
            const skipHistory = !!asked.fromHistory;
            const keptSearch = skipHistory && asked.__overlayId === SEARCH_OVERLAY_ID && keptSearchesRef.current.get(asked.placeKey);
            if (keptSearch) {
                showKeptSearch(keptSearch, { ...asked, __overlayId: undefined });
                return;
            }
            // Back to a surah: it opens where it was left, not at its beginning
            let state = asked;
            const place = skipHistory && asked.view === 'reader' ? readingPlaceOf(asked) : null;
            const isPlaceOfSurah = place && (!asked.surahNumber || Number(asked.surahNumber) === place.surahNumber);
            if (isPlaceOfSurah) {
                const ayahNumber = globalAyahToCoords(place.number)?.numberInSurah;
                if (ayahNumber) {
                    state = { ...asked, surahNumber: place.surahNumber, ayahNumber, offset: place.offset };
                    keepPlaceRef.current = {};
                }
            }
            // (Back from the lists or the notes to the surah that is still open does not interrupt the recitation)
            const isStillOpen = isPlaceOfSurah && Number(activeSurah?.number) === place.surahNumber;
            if ((state.surahNumber || state.ayahNumber) && !isStillOpen) {
                audioHooksRef.current.stopForNavigation?.();
            }
            if (state.view) {
                if (state.view === 'playlist_view') {
                    // Forward to a list: open the same one again if it still exists
                    const id = String(state.playlistId ?? '');
                    const curated = CURATED_COLLECTIONS.find(c => c.id === id);
                    const mine = playlistsStateRef.current.find(p => String(p.id) === id);
                    if (String(curatedCollectionRef.current?.id ?? activePlaylistIdRef.current ?? '') !== id) {
                        if (curated) setActivePlaylist({ ...curated, isCurated: true, items: curated.items.map(it => ({ ...it })) });
                        else setActivePlaylist(mine || null);
                    }
                    setViewMode(curated || mine ? 'playlist_view' : 'playlists_list');
                } else {
                    if (state.view === 'playlists_list') setActivePlaylist(null);
                    setViewMode(state.view);
                }

                if (state.view === 'reader' && state.surahNumber) {
                    const targetSurahNum = Number(state.surahNumber);
                    const targetAyahNum = state.ayahNumber ? Number(state.ayahNumber) : null;

                    if (activeSurah?.number !== targetSurahNum) {
                        const s = surahs.find(x => x.number === targetSurahNum);
                        if (s) {
                            if (targetAyahNum) {
                                jumpTargetRef.current = { targetSurahNumber: targetSurahNum, ayahNumber: targetAyahNum, shouldPlay: false, offset: state.offset };
                            }
                            fetchSurah(s, { skipHistory });
                        } else if (!surahs.length) {
                            window.__pendingQuranRoute = { view: 'reader', surahNumber: targetSurahNum, ayahNumber: targetAyahNum };
                        }
                    } else if (targetAyahNum && Number(ayahs[0]?.surahNumber) !== targetSurahNum) {
                        // That surah is still loading: only change which verse it will open at
                        jumpTargetRef.current = { targetSurahNumber: targetSurahNum, ayahNumber: targetAyahNum, shouldPlay: false, offset: state.offset };
                        if (!surahRequestRef.current) fetchSurah(activeSurah, { skipHistory });
                    } else if (targetAyahNum && ayahs.length > 0) {
                        const target = ayahs.find(a => a.numberInSurah === targetAyahNum);
                        if (target) {
                            const idx = ayahs.indexOf(target);
                            skipDisplayResetRef.current = true;
                            setDisplayLimit(Math.max(idx + 10, 10));
                            scheduleJumpScroll(target, state.offset === undefined
                                ? { shouldPlay: false, initialDelayMs: 80, retryDelayMs: 80, setActiveEvenIfPlaying: true }
                                : { initialDelayMs: 0, offset: state.offset });
                        }
                    } else {
                        scrollMainTo(0, { behavior: 'smooth' });
                    }
                }
                if (state.view === 'search' && state.query && searchQuery !== state.query) {
                    setSearchQuery(state.query);
                    handleSearch(state.query);
                }
            }
        };
        return () => {
            window.dispatchQuranNavigation = null;
            window.__getActiveQuranRoute = null;
        };
    }, [surahs, activeSurah, ayahs, searchQuery, fetchSurah, handleSearch, scheduleJumpScroll, setActivePlaylist]);

    // Fetch & cache Uthmani or Tajweed script text for activeSurah on demand (0 extra calls in 'simple' mode)
    const activeScript = viewPrefs?.arabicScript || 'simple';
    useEffect(() => {
        if (!activeSurah?.number || activeScript === 'simple') {
            setScriptState({ surahNumber: null, map: null });
            setLoadingScript(false);
            return;
        }
        if (!ARABIC_SCRIPTS.some(s => s.id === activeScript)) { setScriptState({ surahNumber: null, map: null }); return; }

        let cancelled = false;
        const controller = new AbortController();
        const sNum = activeSurah.number;
        const cacheKey = `quran_script_v1_${activeScript}_${sNum}`;

        // Immediately clear previous surah's scriptTexts so stale Arabic text never flashes under new surah meals
        setScriptState({ surahNumber: sNum, map: null });

        const loadScript = async () => {
            setLoadingScript(true);
            try {
                const cached = await bigCache.get(cacheKey);
                if (cancelled) return;
                if (cached && typeof cached === 'object' && Object.keys(cached).length === AYAH_COUNTS[sNum - 1]) {
                    setScriptState({ surahNumber: sNum, map: cached });
                    setLoadingScript(false);
                    return;
                }
                if (!navigator.onLine) {
                    if (!cancelled) { setScriptState({ surahNumber: sNum, map: null }); setLoadingScript(false); }
                    return;
                }
                const map = await fetchScriptText(sNum, activeScript, { signal: controller.signal });
                if (cancelled) return;
                setScriptState({ surahNumber: sNum, map });
                bigCache.set(cacheKey, map).catch(() => {});
            } catch (err) {
                if (!cancelled && err?.name !== 'AbortError') {
                    console.warn(`[Script] Failed to load ${activeScript} for surah ${sNum}:`, err);
                    setScriptState({ surahNumber: sNum, map: null });
                }
            } finally {
                if (!cancelled) setLoadingScript(false);
            }
        };
        loadScript();
        return () => {
            cancelled = true;
            controller.abort();
        };
    }, [activeSurah?.number, activeScript]);

    const value = useMemo(() => ({
        surahs, sortedSurahs, ayahs, setAyahs, scriptTexts, loadingScript, wbwBySurah, loadWbwForSurah,
        viewMode, setViewMode, activeSurah, setActiveSurah, fetchSurah,
        searchQuery, setSearchQuery, handleSearch, exitSearch, jumpToSurahAyah, currentSearchTerm, searchTerms,
        allSearchMatches, searchSurahFilter, setSearchSurahFilter, searchSuggestions,
        recentSearches, removeRecentSearch, clearRecentSearches,
        rawMatches, setRawMatches, detailedResults, setDetailedResults, fetchDetailsForMatches, loadMoreSearchResults,
        storageLoaded, playlists, setPlaylists, renamePlaylist, movePlaylistItem, selectedAyahs, setSelectedAyahs, activePlaylist, setActivePlaylist, openPlaylist, closePlaylist, openCuratedCollection, curatedCollectionRef,
        bookmark, setBookmark, ribbons, setRibbonBookmark, clearRibbonBookmark, reloadBookmarkFromStorage,
        loading, loadingText, fetchError, setFetchError, searching,
        displayLimit, setDisplayLimit, playlistLimit, setPlaylistLimit,
        jumpTargetRef, skipDisplayResetRef, autoPlayAfterLoadRef, nextSurahCacheRef, clearJumpScrollTimers,
        navigate, jumpToJuz, jumpToPage, currentMushafPage, goToNextPage, goToPrevPage,
        scrollPositionsRef, keepPlaceRef, expandedTafsirsRef, expandedNotesRef, cachedDiyanetRef,
        audioHooksRef
    }), [
        surahs, sortedSurahs, ayahs, scriptTexts, loadingScript, wbwBySurah, loadWbwForSurah, viewMode, activeSurah, fetchSurah,
        searchQuery, handleSearch, exitSearch, jumpToSurahAyah, currentSearchTerm, searchTerms,
        allSearchMatches, searchSurahFilter, searchSuggestions,
        recentSearches, removeRecentSearch, clearRecentSearches,
        rawMatches, detailedResults, fetchDetailsForMatches, loadMoreSearchResults,
        playlists, renamePlaylist, movePlaylistItem, selectedAyahs, activePlaylist, setActivePlaylist, openPlaylist, closePlaylist, openCuratedCollection,
        bookmark, ribbons, setRibbonBookmark, clearRibbonBookmark, reloadBookmarkFromStorage, loading, loadingText, fetchError, searching,
        displayLimit, playlistLimit, clearJumpScrollTimers, navigate, jumpToJuz, jumpToPage, currentMushafPage, goToNextPage, goToPrevPage
    ]);

    return <QuranDataContext.Provider value={value}>{children}</QuranDataContext.Provider>;
};

export const useQuranData = () => useContext(QuranDataContext);
