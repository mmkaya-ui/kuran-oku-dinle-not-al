import React, { createContext, useContext, useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { bigCache, playlists as dbPlaylists, migrateFromLocalStorage } from '../lib/storage.js';
import { useQuranPrefs } from './QuranPrefsContext.jsx';
import {
    API_BASE,
    ARABIC_SCRIPTS,
    AYAH_COUNTS,
    EDITIONS,
    JUZ_DATA,
    REVELATION_ORDER_MAP,
    SURAH_NAMES_AR,
    SURAH_NAMES_TR,
    analyzeQuranQuery,
    combineAyahEditions,
    fetchWithRetry,
    findSurahID,
    findVisibleAyahElement,
    getSurahNameTR,
    matchesSearchTerms,
    normalizeText,
    safeStorage,
    sortMatches,
    stripArabicDiacritics
} from './constants.js';
import { fetchSurahWordByWord } from './wordByWord.js';

const buildOfflineSurahCatalog = () => SURAH_NAMES_TR.map((trName, idx) => ({
    number: idx + 1,
    name: SURAH_NAMES_AR[idx] || trName,
    englishName: trName,
    numberOfAyahs: AYAH_COUNTS[idx] || 7,
    revelationType: ''
}));

const globalAyahToCoords = (globalNum) => {
    const target = Number(globalNum);
    if (!Number.isInteger(target) || target < 1 || target > 6236) return null;
    let remaining = target;
    for (let i = 0; i < AYAH_COUNTS.length; i++) {
        if (remaining <= AYAH_COUNTS[i]) {
            return { surahNumber: i + 1, numberInSurah: remaining };
        }
        remaining -= AYAH_COUNTS[i];
    }
    return null;
};

const QuranDataContext = createContext(null);

export const QuranDataProvider = ({ children }) => {
    const { sortType, showToast, viewPrefs } = useQuranPrefs();

    const [surahs, setSurahs] = useState([]);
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
        document.getElementById('main-scroll')?.scrollTo({ top: 0, behavior: 'auto' });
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
    const [loading, setLoading] = useState(false);
    const [loadingText, setLoadingText] = useState('');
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
    const pageMetaCacheRef = useRef(null);
    const fetchSurahAbortRef = useRef(null);
    const searchAbortControllerRef = useRef(null);
    const lastSearchDetailsSigRef = useRef('');
    const pageJumpReqIdRef = useRef(0);
    const wbwOrderRef = useRef([]);
    const jumpScrollTimersRef = useRef(new Set());
    const scrollPositionsRef = useRef({ reader: 0, search: 0, my_notes: 0, playlists_list: 0, playlist_view: 0 });
    const expandedTafsirsRef = useRef(new Set());
    const expandedNotesRef = useRef(new Set());
    const cachedFootnotesRef = useRef(new Map());
    const cachedDiyanetRef = useRef(new Map());

    // Decoupled hooks populated by QuranAudioProvider (no circular imports!)
    const audioHooksRef = useRef({
        stopForNavigation: null,
        setActiveAyah: null,
        playAyah: null,
        prefetchSurahAudioMeta: null,
        prefetchAudio: null,
        isUserPlaying: () => false
    });

    const clearJumpScrollTimers = useCallback(() => {
        jumpScrollTimersRef.current.forEach(id => clearTimeout(id));
        jumpScrollTimersRef.current.clear();
    }, []);

    const scheduleJumpScroll = useCallback((target, { shouldPlay = false, initialDelayMs = 120, retryDelayMs = 80, setActiveEvenIfPlaying = false } = {}) => {
        clearJumpScrollTimers();
        if (!target) return;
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
            const userAlreadyPlaying = !shouldPlay && !setActiveEvenIfPlaying && audioHooksRef.current.isUserPlaying?.();
            if (!userAlreadyPlaying) {
                audioHooksRef.current.setActiveAyah?.(target);
            }
            if (shouldPlay) {
                audioHooksRef.current.playAyah?.(target, { forcePlay: true, automatic: true, isAdvance: true });
            }
            // Don't hijack scroll if the user already started manual playback during the delay
            if (userAlreadyPlaying) return;
            let attempts = 0;
            const tryScroll = () => {
                const el = findVisibleAyahElement(target.number);
                if (el) {
                    const mainScroll = document.getElementById('main-scroll');
                    const alreadyAtTopForFirstAyah = Number(target.numberInSurah) === 1 && (!mainScroll || mainScroll.scrollTop < 80);
                    if (!alreadyAtTopForFirstAyah) {
                        el.scrollIntoView({ behavior: 'smooth', block: 'center' });
                    }
                    el.classList.add('ring-2', 'ring-amber-400');
                    schedule(() => { if (el.isConnected) el.classList.remove('ring-2', 'ring-amber-400'); }, 2200);
                    return;
                }
                if (++attempts < 12) schedule(tryScroll, retryDelayMs);
            };
            tryScroll();
        }, initialDelayMs);
    }, [clearJumpScrollTimers]);

    useEffect(() => () => {
        clearJumpScrollTimers();
        fetchSurahAbortRef.current?.abort();
        searchAbortControllerRef.current?.abort();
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

    const openCuratedCollection = useCallback((collection) => {
        if (!collection) return;
        const copy = {
            ...collection,
            isCurated: true,
            items: (collection.items || []).map(it => ({ ...it }))
        };
        setCuratedCollection(copy);
        setActivePlaylistId(null);
        activePlaylistIdRef.current = null;
        setViewMode('playlist_view');
    }, []);

    const sortedSurahs = useMemo(() => {
        return [...surahs].sort((a, b) => {
            if (sortType === 'mushaf') return a.number - b.number;
            return (REVELATION_ORDER_MAP[a.number] || 999) - (REVELATION_ORDER_MAP[b.number] || 999);
        });
    }, [surahs, sortType]);

    // Reset reader scroll memory only when the surah actually changes
    useEffect(() => {
        scrollPositionsRef.current.reader = 0;
    }, [activeSurah?.number]);

    // Opening a DIFFERENT playlist / collection always starts from the top
    useEffect(() => {
        scrollPositionsRef.current.playlist_view = 0;
    }, [activePlaylist?.id]);

    // Independent scroll position memory per view (Reader / Search / Notes / Lists / Playlist)
    const viewModeRef = useRef(viewMode);
    viewModeRef.current = viewMode;
    const lastNonSearchViewRef = useRef('reader');
    if (viewMode !== 'search') lastNonSearchViewRef.current = viewMode;
    useEffect(() => {
        const mainScroll = document.getElementById('main-scroll');
        if (!mainScroll) return;

        const savedScroll = scrollPositionsRef.current[viewMode] || 0;
        let cancelled = false;
        let timerId = null;
        const stopRestore = () => { cancelled = true; clearTimeout(timerId); };
        const userEvents = ['wheel', 'touchstart', 'pointerdown', 'keydown'];

        if (savedScroll > 0 && !jumpTargetRef.current && jumpScrollTimersRef.current.size === 0) {
            userEvents.forEach(ev => mainScroll.addEventListener(ev, stopRestore, { passive: true }));
            let attempts = 0;
            const restoreScroll = () => {
                if (cancelled || jumpTargetRef.current || jumpScrollTimersRef.current.size > 0) return;
                mainScroll.scrollTo({ top: savedScroll, behavior: 'auto' });
                if (Math.abs(mainScroll.scrollTop - savedScroll) <= 2) return;
                if (attempts++ < 40) timerId = setTimeout(restoreScroll, 40);
            };
            requestAnimationFrame(restoreScroll);
        } else if (!jumpTargetRef.current && jumpScrollTimersRef.current.size === 0) {
            mainScroll.scrollTo({ top: 0, behavior: 'auto' });
        }

        const handleScroll = () => {
            scrollPositionsRef.current[viewModeRef.current] = mainScroll.scrollTop;
        };
        mainScroll.addEventListener('scroll', handleScroll, { passive: true });
        return () => {
            stopRestore();
            userEvents.forEach(ev => mainScroll.removeEventListener(ev, stopRestore));
            mainScroll.removeEventListener('scroll', handleScroll);
        };
    }, [viewMode]);

    const activeSurahRef = useRef(activeSurah);
    activeSurahRef.current = activeSurah;
    const ayahsRef = useRef(ayahs);
    ayahsRef.current = ayahs;

    const navigate = useCallback((view, extraState = {}) => {
        const { skipHistory, ...cleanExtra } = extraState || {};
        const quranVisible = !document.getElementById('quran-root')?.classList.contains('hidden');
        if (quranVisible && !skipHistory) {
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
            if (window.__overlayRegistry?.consumeReplaceNavigation?.()) {
                history.replaceState(state, '', hash);
            } else {
                history.pushState(state, '', hash);
            }
        }
        setViewMode(view);
    }, []);

    const fetchSurah = useCallback(async (surah, { background = false, skipHistory = false, preserveSearchQuery = false } = {}) => {
        if (!surah) return;
        if (fetchSurahAbortRef.current) fetchSurahAbortRef.current.abort();
        fetchSurahAbortRef.current = new AbortController();
        const abortSignal = fetchSurahAbortRef.current;

        // Discard stale jump/autoplay instructions belonging to a different surah
        if (jumpTargetRef.current?.targetSurahNumber && Number(jumpTargetRef.current.targetSurahNumber) !== Number(surah.number)) {
            jumpTargetRef.current = null;
        }
        if (!background && autoPlayAfterLoadRef.current?.targetSurahNumber && Number(autoPlayAfterLoadRef.current.targetSurahNumber) !== Number(surah.number)) {
            autoPlayAfterLoadRef.current = false;
        }

        // Same surah already loaded + pending jump -> instant scroll without refetch
        if (!background && surah.number === activeSurahRef.current?.number && ayahsRef.current.length > 0 && jumpTargetRef.current) {
            const { ayahNumber, shouldPlay } = jumpTargetRef.current;
            jumpTargetRef.current = null;
            if (!preserveSearchQuery) setSearchQuery('');
            const target = ayahsRef.current.find(a => a.numberInSurah === ayahNumber);
            if (target) {
                const idx = ayahsRef.current.indexOf(target);
                skipDisplayResetRef.current = true;
                if (!skipHistory) {
                    navigate('reader', { surahNumber: surah.number, ayahNumber });
                } else {
                    setViewMode('reader');
                }
                setDisplayLimit(Math.max(idx + 10, 10));
                scheduleJumpScroll(target, { shouldPlay, initialDelayMs: 120, retryDelayMs: 80 });
            }
            return;
        }
        if (!background) clearJumpScrollTimers();

        if (!background) {
            setLoading(true);
            setLoadingText(`${getSurahNameTR(surah.number)} suresi yükleniyor...`);
            const quranVisible = !document.getElementById('quran-root')?.classList.contains('hidden');
            if (quranVisible && !skipHistory) {
                navigate('reader', { surahNumber: surah.number, ayahNumber: jumpTargetRef.current?.ayahNumber });
            } else {
                setViewMode('reader');
            }
            if (!preserveSearchQuery) setSearchQuery('');
            setAllSearchMatches([]);
            setSearchSurahFilterState(null);
            setSearchTerms([]);
            setSearchSuggestions({ surahId: null, scopeOffer: null });
            setDetailedResults([]);
        }
        setActiveSurah(surah);

        try {
            const cacheKey = `quran_surah_v1_${surah.number}`;
            const cachedData = await bigCache.get(cacheKey);
            if (cachedData && cachedData.ayahs && cachedData.ayahs.length > 0) {
                if (abortSignal.signal.aborted) return;
                if (cachedData.meta) setActiveSurah(prev => ({ ...prev, ...cachedData.meta }));
                setAyahs(cachedData.ayahs);
                setFetchError(null);
                if (!background) setLoading(false);
                return;
            }

            if (!navigator.onLine) {
                jumpTargetRef.current = null;
                autoPlayAfterLoadRef.current = false;
                if (!background) {
                    setAyahs([]);
                    setFetchError({ surah });
                }
                showToast('Bu sure çevrimdışı için henüz indirilmemiş.');
                return;
            }

            const editionsStr = `${EDITIONS.arabic},${EDITIONS.transliteration},${EDITIONS.tr_diyanet},${EDITIONS.tr_yazir},${EDITIONS.tr_ates},${EDITIONS.tr_ozturk},${EDITIONS.tr_yildirim},${EDITIONS.tr_yuksel},${EDITIONS.audio}`;
            const editionsRes = await fetchWithRetry(`${API_BASE}/surah/${surah.number}/editions/${editionsStr}`, { signal: abortSignal.signal });
            if (abortSignal.signal.aborted) return;

            const editionsData = await editionsRes.json();
            if (abortSignal.signal.aborted) return;

            const firstEd = Array.isArray(editionsData?.data) ? editionsData.data[0] : null;
            const baseAyahs = Array.isArray(firstEd?.ayahs) ? firstEd.ayahs : [];
            const { ayahs: _stripAyahs, ...slimMeta } = firstEd || {};
            if (slimMeta.number) setActiveSurah(prev => ({ ...prev, ...slimMeta }));

            const combinedAyahs = combineAyahEditions(baseAyahs, editionsData.data, surah.number);
            if (combinedAyahs.length === 0) throw new Error('Sure ayetleri alınamadı');
            setAyahs(combinedAyahs);
            setFetchError(null);

            bigCache.set(cacheKey, { meta: slimMeta, ayahs: combinedAyahs }).catch(() => {});
        } catch (e) {
            if (abortSignal.signal.aborted || e?.name === 'AbortError') return;
            console.error(e);
            jumpTargetRef.current = null;
            autoPlayAfterLoadRef.current = false;
            if (!background) {
                setAyahs([]);
                setFetchError({ surah });
            }
            showToast('Sure yüklenemedi.');
        } finally {
            if (!abortSignal.signal.aborted) {
                if (!background) setLoading(false);
                if (fetchSurahAbortRef.current === abortSignal) fetchSurahAbortRef.current = null;
            }
        }
    }, [navigate, showToast, scheduleJumpScroll, clearJumpScrollTimers]);

    const prefetchSurah = useCallback(async (surah) => {
        if (!surah) return;
        try {
            const cacheKey = `quran_surah_v1_${surah.number}`;
            const cached = await bigCache.get(cacheKey);
            if (cached && Array.isArray(cached.ayahs) && cached.ayahs.length > 0) {
                nextSurahCacheRef.current = { surah: { ...surah, ...(cached.meta || {}) }, ayahs: cached.ayahs };
                audioHooksRef.current.prefetchSurahAudioMeta?.(surah.number);
                return;
            }
            if (!navigator.onLine) return;
            const editionsStr = `${EDITIONS.arabic},${EDITIONS.transliteration},${EDITIONS.tr_diyanet},${EDITIONS.tr_yazir},${EDITIONS.tr_ates},${EDITIONS.tr_ozturk},${EDITIONS.tr_yildirim},${EDITIONS.tr_yuksel},${EDITIONS.audio}`;
            const editionsRes = await fetchWithRetry(`${API_BASE}/surah/${surah.number}/editions/${editionsStr}`);
            const editionsData = await editionsRes.json();
            const firstEd = Array.isArray(editionsData?.data) ? editionsData.data[0] : null;
            const baseAyahs = Array.isArray(firstEd?.ayahs) ? firstEd.ayahs : [];
            const prefetchAyahs = combineAyahEditions(baseAyahs, editionsData.data, surah.number);
            if (prefetchAyahs.length === 0) return;
            const { ayahs: _stripAyahs, ...slimMeta } = firstEd || {};
            nextSurahCacheRef.current = { surah: { ...surah, ...slimMeta }, ayahs: prefetchAyahs };
            bigCache.set(cacheKey, { meta: slimMeta, ayahs: prefetchAyahs }).catch(() => {});
            audioHooksRef.current.prefetchSurahAudioMeta?.(surah.number);
            if (audioHooksRef.current.isUserPlaying?.() && prefetchAyahs.length > 0) {
                audioHooksRef.current.prefetchAudio?.(prefetchAyahs[0]);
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
            const { ayahNumber, shouldPlay, targetSurahNumber } = jumpTargetRef.current;
            if (!targetSurahNumber || Number(targetSurahNumber) === loadedSurahNum) {
                jumpTargetRef.current = null;
                const target = ayahs.find(a => a.numberInSurah === ayahNumber);
                if (target) {
                    const idx = ayahs.indexOf(target);
                    skipDisplayResetRef.current = true;
                    setDisplayLimit(Math.max(idx + 10, 10));
                    scheduleJumpScroll(target, { shouldPlay, initialDelayMs: 220, retryDelayMs: 100 });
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

    // Boot storage & initial surahs list
    useEffect(() => {
        const initStorageAndBoot = async () => {
            try { await migrateFromLocalStorage(); } catch (e) { console.warn('Migration failed', e); }
            try { setPlaylists(await dbPlaylists.getAll()); } catch (e) { console.error('Failed to load playlists', e); }
            setStorageLoaded(true);
        };
        initStorageAndBoot();
    }, []);

    useEffect(() => {
        if (!storageLoaded) return;

        const savedBookmarkRaw = safeStorage.getItem('quran_bookmark');
        if (savedBookmarkRaw) {
            let b; try { b = JSON.parse(savedBookmarkRaw); } catch { safeStorage.removeItem('quran_bookmark'); }
            if (b) {
                if (b.number && (!b.numberInSurah || !b.surahNumber)) {
                    const coords = globalAyahToCoords(b.number);
                    if (coords) {
                        b = {
                            ...b,
                            surahNumber: coords.surahNumber,
                            numberInSurah: coords.numberInSurah,
                            surah: getSurahNameTR(coords.surahNumber)
                        };
                        safeStorage.setItem('quran_bookmark', JSON.stringify(b));
                    }
                }
                setBookmark(b);
            }
        }

        setLoading(true);
        setLoadingText('Sure verileri yükleniyor...');

        const bootWithSurahList = (surahList) => {
            setSurahs(surahList);

            if (window.__pendingQuranRoute) {
                const route = window.__pendingQuranRoute;
                window.__pendingQuranRoute = null;
                if (route.view === 'my_notes') { setViewMode('my_notes'); setLoading(false); return; }
                if (route.view === 'playlists_list') { setViewMode('playlists_list'); setLoading(false); return; }
                if (route.view === 'reader' && route.surahNumber) {
                    const targetSurah = surahList.find(s => s.number === route.surahNumber);
                    if (targetSurah) {
                        if (route.ayahNumber) {
                            jumpTargetRef.current = { targetSurahNumber: targetSurah.number, ayahNumber: route.ayahNumber, shouldPlay: false };
                        }
                        fetchSurah(targetSurah, { skipHistory: true });
                        return;
                    }
                }
            }

            if (window.__pendingQuranSurah) {
                const surahNum = window.__pendingQuranSurah;
                const ayahNum = window.__pendingQuranAyah || null;
                window.__pendingQuranSurah = null;
                window.__pendingQuranAyah = null;
                const targetSurah = surahList.find(s => s.number === surahNum);
                if (targetSurah) {
                    if (ayahNum) {
                        jumpTargetRef.current = { targetSurahNumber: targetSurah.number, ayahNumber: ayahNum, shouldPlay: false };
                    }
                    fetchSurah(targetSurah, { skipHistory: true });
                    return;
                }
            }

            const bRaw = safeStorage.getItem('quran_bookmark');
            if (bRaw) {
                let bParsed; try { bParsed = JSON.parse(bRaw); } catch { safeStorage.removeItem('quran_bookmark'); }
                if (bParsed && bParsed.surahNumber) {
                    const targetSurah = surahList.find(s => s.number === bParsed.surahNumber);
                    if (targetSurah) { fetchSurah(targetSurah, { skipHistory: true }); return; }
                }
            }

            if (surahList && surahList.length > 0) {
                if (!navigator.onLine) {
                    (async () => {
                        try {
                            const hasFatiha = await bigCache.get('quran_surah_v1_1');
                            if (hasFatiha?.ayahs?.length) {
                                fetchSurah(surahList[0], { skipHistory: true });
                                return;
                            }
                            const allKeys = await bigCache.keys();
                            const cachedNums = allKeys
                                .map(k => {
                                    const m = String(k).match(/^quran_surah_v1_(\d+)$/);
                                    return m ? parseInt(m[1], 10) : null;
                                })
                                .filter(n => n >= 1 && n <= 114)
                                .sort((a, b) => a - b);
                            const fallbackSurah = cachedNums.length > 0
                                ? surahList.find(s => s.number === cachedNums[0])
                                : null;
                            fetchSurah(fallbackSurah || surahList[0], { skipHistory: true });
                        } catch {
                            fetchSurah(surahList[0], { skipHistory: true });
                        }
                    })();
                } else {
                    fetchSurah(surahList[0], { skipHistory: true });
                }
            } else {
                setLoading(false);
            }
        };

        (async () => {
            try {
                const cachedCatalog = await bigCache.get('quran_surah_list_v1');
                if (Array.isArray(cachedCatalog) && cachedCatalog.length === 114) {
                    bootWithSurahList(cachedCatalog);
                    // Refresh silently in background if online
                    if (navigator.onLine) {
                        fetch(`${API_BASE}/surah`)
                            .then(r => r.ok ? r.json() : null)
                            .then(d => {
                                if (Array.isArray(d?.data) && d.data.length === 114) {
                                    setSurahs(d.data);
                                    bigCache.set('quran_surah_list_v1', d.data).catch(() => {});
                                }
                            }).catch(() => {});
                    }
                    return;
                }
            } catch {}

            try {
                const res = await fetchWithRetry(`${API_BASE}/surah`);
                const data = await res.json();
                if (Array.isArray(data?.data) && data.data.length === 114) {
                    bigCache.set('quran_surah_list_v1', data.data).catch(() => {});
                    bootWithSurahList(data.data);
                    return;
                }
                throw new Error('Unexpected surah list');
            } catch (e) {
                // 100% Offline fallback: use built-in 114-surah catalog so offline downloads ALWAYS open!
                console.warn('[Boot] Using built-in offline surah catalog:', e);
                bootWithSurahList(buildOfflineSurahCatalog());
            }
        })();
    }, [storageLoaded, fetchSurah, showToast]);

    // Persist playlists to IndexedDB (deduped so chunked hydration doesn't rewrite identical JSON!)
    const playlistsInitialisedRef = useRef(false);
    const lastSavedPlaylistsSigRef = useRef('');
    useEffect(() => {
        if (!storageLoaded) return;
        const lightweightPlaylists = playlists.map(p => ({
            ...p,
            items: p.items.map(item => ({
                number: item.number,
                surahNumber: item.surahNumber || item.surah?.number,
                numberInSurah: item.numberInSurah,
                isPartial: true
            }))
        }));
        const sig = JSON.stringify(lightweightPlaylists);
        if (!playlistsInitialisedRef.current) {
            playlistsInitialisedRef.current = true;
            lastSavedPlaylistsSigRef.current = sig;
            return;
        }
        if (sig === lastSavedPlaylistsSigRef.current) return;
        lastSavedPlaylistsSigRef.current = sig;
        dbPlaylists.setAll(lightweightPlaylists).catch(e => console.error('Failed to save playlists', e));
    }, [playlists, storageLoaded]);

    const fetchDetailsForMatches = useCallback(async (matchesToFetch) => {
        if (!Array.isArray(matchesToFetch) || matchesToFetch.length === 0) return [];

        // Check IndexedDB surah cache first (100% instant & zero-network when Tier 1 or Surah is cached!)
        const uniqueSurahs = [...new Set(matchesToFetch.map(m => Number(m?.surah?.number)).filter(Boolean))];
        const cachedSurahMap = new Map();
        await Promise.all(uniqueSurahs.map(async (sNum) => {
            try {
                const cached = await bigCache.get(`quran_surah_v1_${sNum}`);
                if (cached && Array.isArray(cached.ayahs) && cached.ayahs.length > 0) {
                    cachedSurahMap.set(sNum, cached.ayahs);
                }
            } catch {}
        }));

        const editionsStr = `${EDITIONS.arabic},${EDITIONS.transliteration},${EDITIONS.tr_diyanet},${EDITIONS.tr_yazir},${EDITIONS.tr_ates},${EDITIONS.tr_ozturk},${EDITIONS.tr_yildirim},${EDITIONS.tr_yuksel},${EDITIONS.audio}`;
        const promises = matchesToFetch.map(async (match) => {
            const sNum = Number(match?.surah?.number);
            const aNum = Number(match?.numberInSurah);
            const cachedList = cachedSurahMap.get(sNum);
            if (cachedList) {
                const hit = cachedList.find(a => Number(a.numberInSurah) === aNum);
                if (hit) return hit;
            }
            if (!navigator.onLine) return null;
            try {
                const res = await fetchWithRetry(`${API_BASE}/ayah/${sNum}:${aNum}/editions/${editionsStr}`);
                const data = await res.json();
                const d = data.data;
                return {
                    number: d[0].number,
                    numberInSurah: d[0].numberInSurah,
                    surahName: getSurahNameTR(sNum),
                    surahNumber: sNum,
                    text: d[0].text,
                    transliteration: d[1].text,
                    diyanet: d[2].text,
                    yazir: d[3].text,
                    ates: d[4].text,
                    ozturk: d[5].text,
                    yildirim: d[6].text,
                    yuksel: d[7].text,
                    audio: d[8].audio
                };
            } catch { return null; }
        });
        return (await Promise.all(promises)).filter(Boolean);
    }, []);

    // Hydrate partial items in active playlist (cancellable on playlist switch!)
    useEffect(() => {
        if (!activePlaylist || !activePlaylist.items.some(i => i.isPartial)) return;
        const partials = activePlaylist.items.filter(i => i.isPartial);
        const uniquePartials = [...new Map(partials.map(item => [item.number, item])).values()];
        if (uniquePartials.length === 0) return;

        let cancelled = false;
        const targetPlaylistId = activePlaylist.id;
        const targetIsCurated = !!activePlaylist.isCurated;

        const hydrate = async () => {
            setLoadingText('Liste detayları güncelleniyor...');
            try {
                for (let i = 0; i < uniquePartials.length; i += 5) {
                    if (cancelled) return;
                    const chunk = uniquePartials.slice(i, i + 5);
                    const chunkIds = new Set(chunk.map(c => c.number));
                    const matches = chunk.map(p => ({ surah: { number: p.surahNumber }, numberInSurah: p.numberInSurah }));
                    const applyChunkUpdate = (chunkMap, clearUnresolved) => {
                        const mergeItems = (items) => items.map(item => {
                            if (chunkMap[item.number]) return chunkMap[item.number];
                            if (clearUnresolved && chunkIds.has(item.number)) {
                                const { isPartial, ...rest } = item;
                                return rest;
                            }
                            return item;
                        });
                        if (targetIsCurated) {
                            setCuratedCollection(prev => prev && prev.id === targetPlaylistId
                                ? { ...prev, items: mergeItems(prev.items) }
                                : prev
                            );
                        } else {
                            setPlaylists(prev => prev.map(p => String(p.id) === String(targetPlaylistId)
                                ? { ...p, items: mergeItems(p.items) }
                                : p
                            ));
                        }
                    };
                    try {
                        const details = await fetchDetailsForMatches(matches);
                        if (cancelled) return;
                        const chunkMap = {};
                        details.forEach(d => { chunkMap[d.number] = d; });
                        // Keep isPartial: true when offline so reconnecting automatically hydrates the missing ayahs
                        applyChunkUpdate(chunkMap, navigator.onLine !== false);
                    } catch {
                        if (!cancelled && navigator.onLine !== false) applyChunkUpdate({}, true);
                    }
                }
            } finally {
                if (!cancelled) {
                    setLoadingText('');
                }
            }
        };
        hydrate();
        return () => {
            cancelled = true;
        };
    }, [activePlaylist?.id, fetchDetailsForMatches]);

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
    const jumpToPage = useCallback(async (pageNumber, { preserveSearchQuery = false } = {}) => {
        const pNum = parseInt(pageNumber, 10);
        if (!(pNum >= 1 && pNum <= 604)) {
            showToast('Sayfa numarası 1 ile 604 arasında olmalıdır.');
            return;
        }
        const reqId = ++pageJumpReqIdRef.current;
        try {
            let pages = pageMetaCacheRef.current || await bigCache.get('quran_meta_pages_v1');
            if (reqId !== pageJumpReqIdRef.current) return;
            if (!Array.isArray(pages) || pages.length < 604) {
                if (!navigator.onLine) {
                    showToast('Mushaf sayfa haritası çevrimdışı için henüz indirilmemiş.');
                    return;
                }
                setLoadingText('Mushaf sayfa haritası indiriliyor...');
                const res = await fetchWithRetry(`${API_BASE}/meta`, {}, 2, 400);
                const data = await res.json();
                if (reqId !== pageJumpReqIdRef.current) return;
                pages = data?.data?.pages?.references || null;
                setLoadingText('');
                if (Array.isArray(pages) && pages.length >= 604) {
                    bigCache.set('quran_meta_pages_v1', pages).catch(() => {});
                }
            }
            if (!Array.isArray(pages) || !pages[pNum - 1]) {
                showToast('Sayfa bilgisi alınamadı.');
                return;
            }
            pageMetaCacheRef.current = pages;
            const ref = pages[pNum - 1];
            const targetSurah = surahs.find(s => s.number === ref.surah);
            if (!targetSurah) return;
            setActivePageNumber(pNum);
            jumpTargetRef.current = { targetSurahNumber: targetSurah.number, ayahNumber: ref.ayah, shouldPlay: false };
            fetchSurah(targetSurah, { preserveSearchQuery });
            showToast(`Sayfa ${pNum} — ${getSurahNameTR(ref.surah)} ${ref.ayah}. Ayet`);
        } catch (e) {
            if (reqId === pageJumpReqIdRef.current) {
                setLoadingText('');
                console.error('jumpToPage failed:', e);
                showToast('Mushaf sayfasına gidilemedi.');
            }
        }
    }, [surahs, fetchSurah, showToast]);

    const currentMushafPage = activePageNumber || ayahs[0]?.page || null;
    const goToNextPage = useCallback(() => {
        const cur = activePageNumber || ayahsRef.current[0]?.page || 1;
        if (cur < 604) jumpToPage(cur + 1);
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
        searchAbortControllerRef.current?.abort();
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
        }
    }, []);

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
        if (sNum === activeSurahRef.current?.number && ayahsRef.current.length > 0) {
            jumpTargetRef.current = { targetSurahNumber: sNum, ayahNumber: aNum, shouldPlay: false };
            fetchSurah(sInfo, { preserveSearchQuery });
        } else {
            if (aNum > 1) jumpTargetRef.current = { targetSurahNumber: sNum, ayahNumber: aNum, shouldPlay: false };
            fetchSurah(sInfo, { preserveSearchQuery });
        }
        return true;
    }, [surahs, fetchSurah, showToast]);

    const handleSearch = useCallback(async (queryRaw, { isSubmit = false } = {}) => {
        searchAbortControllerRef.current?.abort();
        const controller = new AbortController();
        searchAbortControllerRef.current = controller;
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
            await jumpToPage(analysis.page, { preserveSearchQuery: true });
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
        if (viewModeRef.current === 'search') document.getElementById('main-scroll')?.scrollTo({ top: 0, behavior: 'auto' });
        setSearching(true);
        setViewMode('search');
        setAllSearchMatches([]);
        setDetailedResults([]);
        setSearchSurahFilterState(analysis.scopedSurahId || null);
        setCurrentSearchTerm(displaySearchTerm);
        setSearchTerms(analysis.terms || []);
        setSearchSuggestions({ surahId: bareSurahSuggestion, scopeOffer: null });

        try {
            let quranData = fullQuranIndexRef.current;
            if (!quranData) {
                const CACHE_KEY = 'quran_index_v3';
                let cached = null;
                try {
                    cached = await bigCache.get(CACHE_KEY);
                } catch {}

                if (cached && Array.isArray(cached) && cached.length >= 114) {
                    const alreadySlim = !cached[0]?.text && typeof cached[0]?.normalizedText === 'string';
                    const needsReNorm = !alreadySlim || cached.slice(0, 50).some(
                        item => typeof item?.normalizedText === 'string' && normalizeText(item.normalizedText) !== item.normalizedText
                    );
                    if (!needsReNorm) {
                        quranData = cached;
                    } else {
                        quranData = cached.map(item => ({
                            surah: item.surah,
                            number: item.number,
                            numberInSurah: item.numberInSurah,
                            normalizedText: normalizeText(item.normalizedText || item.text || '')
                        }));
                        bigCache.set(CACHE_KEY, quranData).catch(() => {});
                    }
                    fullQuranIndexRef.current = quranData;
                }

                if (!quranData) {
                    if (!navigator.onLine) {
                        showToast('Arama indeksi çevrimdışı için henüz indirilmemiş.');
                        setSearching(false);
                        setLoadingText('');
                        if (viewModeRef.current === 'search') setViewMode(lastNonSearchViewRef.current || 'reader');
                        return;
                    }
                    setLoadingText('Mealler hazırlanıyor (0/8)...');
                    try {
                        const editionsToFetch = [
                            { key: 'diyanet', ed: EDITIONS.tr_diyanet },
                            { key: 'yazir', ed: EDITIONS.tr_yazir },
                            { key: 'ates', ed: EDITIONS.tr_ates },
                            { key: 'ozturk', ed: EDITIONS.tr_ozturk },
                            { key: 'yildirim', ed: EDITIONS.tr_yildirim },
                            { key: 'yuksel', ed: EDITIONS.tr_yuksel },
                            { key: 'transliteration', ed: EDITIONS.transliteration },
                            { key: 'arabic', ed: EDITIONS.arabic }
                        ];

                        let doneCount = 0;
                        const settled = await Promise.allSettled(
                            editionsToFetch.map(async ({ key, ed }) => {
                                const res = await fetchWithRetry(`${API_BASE}/quran/${ed}`, { signal: controller.signal }, 2, 400);
                                const data = await res.json();
                                doneCount++;
                                if (!controller.signal.aborted && currentRequestId === searchRequestIdRef.current) {
                                    setLoadingText(`Mealler hazırlanıyor (${doneCount}/${editionsToFetch.length})...`);
                                }
                                return { key, surahs: data?.data?.surahs || null };
                            })
                        );

                        if (controller.signal.aborted || currentRequestId !== searchRequestIdRef.current) return;

                        const loaded = settled
                            .filter(r => r.status === 'fulfilled' && Array.isArray(r.value?.surahs) && r.value.surahs.length === 114)
                            .map(r => r.value);

                        if (loaded.length === 0) throw new Error('Hiçbir meal indirilemedi.');

                        quranData = [];
                        const baseSurahs = loaded[0].surahs;
                        for (let i = 0; i < baseSurahs.length; i++) {
                            const sBase = baseSurahs[i];
                            for (let j = 0; j < sBase.ayahs.length; j++) {
                                const combinedText = loaded.map(({ key, surahs: edSurahs }) => {
                                    const raw = edSurahs[i]?.ayahs?.[j]?.text || '';
                                    return key === 'arabic' ? stripArabicDiacritics(raw) : raw;
                                }).join(' ');
                                quranData.push({
                                    surah: { number: sBase.number },
                                    number: sBase.ayahs[j].number,
                                    numberInSurah: sBase.ayahs[j].numberInSurah,
                                    normalizedText: normalizeText(combinedText)
                                });
                            }
                        }

                        // Persist to IndexedDB ONLY when all 8 editions loaded cleanly (all 114 surahs present)
                        if (loaded.length === editionsToFetch.length && quranData.length >= 114) {
                            try {
                                await bigCache.set(CACHE_KEY, quranData);
                                await bigCache.remove('quran_index_v2');
                                await bigCache.remove('quran_index_v2_ts');
                            } catch {}
                            fullQuranIndexRef.current = quranData;
                        }
                    } catch (err) {
                        if (err?.name === 'AbortError' || controller.signal.aborted) return;
                        console.error('Indexing failed:', err);
                        showToast('Arama hazırlanamadı: ' + err.message);
                        setSearching(false);
                        setLoadingText('');
                        if (viewModeRef.current === 'search') setViewMode(lastNonSearchViewRef.current || 'reader');
                        return;
                    }
                }
            }

            if (controller.signal.aborted || currentRequestId !== searchRequestIdRef.current) return;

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

            if (currentRequestId !== searchRequestIdRef.current) return;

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
            if (e?.name !== 'AbortError') console.error('Search error:', e);
        } finally {
            if (currentRequestId === searchRequestIdRef.current) {
                setSearching(false);
                setLoadingText('');
            }
        }
    }, [sortType, fetchDetailsForMatches, jumpToJuz, jumpToPage, jumpToSurahAyah, exitSearch, saveRecentSearch, showToast]);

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
                searchLoadedOffsetRef.current = startOffset + nextBatch.length;
                const ordered = nextBatch.map(m => newDetails.find(d =>
                    Number(d.number) === Number(m.number)
                    || (Number(d.surahNumber) === Number(m.surah?.number) && Number(d.numberInSurah) === Number(m.numberInSurah))
                )).filter(Boolean);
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

    // Global Navigation Handler (PopState, Hash Changes & Schedule <-> Quran Bridge)
    useEffect(() => {
        window.__getActiveQuranRoute = () => ({
            view: viewModeRef.current,
            surahNumber: activeSurahRef.current?.number || null
        });
        window.dispatchQuranNavigation = (state) => {
            if (!state) return;
            const skipHistory = !!state.fromHistory;
            if (state.surahNumber || state.ayahNumber) {
                audioHooksRef.current.stopForNavigation?.();
            }
            if (state.view) {
                if (state.view === 'playlists_list' && activePlaylistIdRef.current) setViewMode('playlist_view');
                else setViewMode(state.view);

                if (state.view === 'reader' && state.surahNumber) {
                    const targetSurahNum = Number(state.surahNumber);
                    const targetAyahNum = state.ayahNumber ? Number(state.ayahNumber) : null;

                    if (activeSurah?.number !== targetSurahNum) {
                        const s = surahs.find(x => x.number === targetSurahNum);
                        if (s) {
                            if (targetAyahNum) {
                                jumpTargetRef.current = { targetSurahNumber: targetSurahNum, ayahNumber: targetAyahNum, shouldPlay: false };
                            }
                            fetchSurah(s, { skipHistory });
                        } else if (!surahs.length) {
                            window.__pendingQuranRoute = { view: 'reader', surahNumber: targetSurahNum, ayahNumber: targetAyahNum };
                        }
                    } else if (targetAyahNum && ayahs.length > 0) {
                        const target = ayahs.find(a => a.numberInSurah === targetAyahNum);
                        if (target) {
                            const idx = ayahs.indexOf(target);
                            skipDisplayResetRef.current = true;
                            setDisplayLimit(Math.max(idx + 10, 10));
                            scheduleJumpScroll(target, { shouldPlay: false, initialDelayMs: 80, retryDelayMs: 80, setActiveEvenIfPlaying: true });
                        }
                    } else {
                        document.getElementById('main-scroll')?.scrollTo({ top: 0, behavior: 'smooth' });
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
    }, [surahs, activeSurah, ayahs, searchQuery, fetchSurah, handleSearch, scheduleJumpScroll]);

    // Fetch & cache Uthmani or Tajweed script text for activeSurah on demand (0 extra calls in 'simple' mode)
    const activeScript = viewPrefs?.arabicScript || 'simple';
    useEffect(() => {
        if (!activeSurah?.number || activeScript === 'simple') {
            setScriptState({ surahNumber: null, map: null });
            setLoadingScript(false);
            return;
        }
        const scriptDef = ARABIC_SCRIPTS.find(s => s.id === activeScript);
        if (!scriptDef) { setScriptState({ surahNumber: null, map: null }); return; }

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
                if (!cancelled && cached && typeof cached === 'object') {
                    setScriptState({ surahNumber: sNum, map: cached });
                    setLoadingScript(false);
                    return;
                }
                if (!navigator.onLine) {
                    if (!cancelled) { setScriptState({ surahNumber: sNum, map: null }); setLoadingScript(false); }
                    return;
                }
                const res = await fetchWithRetry(`${API_BASE}/surah/${sNum}/${scriptDef.edition}`, { signal: controller.signal });
                const data = await res.json();
                if (cancelled) return;
                const list = data?.data?.ayahs || [];
                const map = {};
                list.forEach(a => { map[a.numberInSurah] = a.text; });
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
        playlists, setPlaylists, renamePlaylist, movePlaylistItem, selectedAyahs, setSelectedAyahs, activePlaylist, setActivePlaylist, openCuratedCollection, curatedCollectionRef,
        bookmark, setBookmark, ribbons, setRibbonBookmark, clearRibbonBookmark, reloadBookmarkFromStorage,
        loading, loadingText, fetchError, setFetchError, searching,
        displayLimit, setDisplayLimit, playlistLimit, setPlaylistLimit,
        jumpTargetRef, skipDisplayResetRef, autoPlayAfterLoadRef, nextSurahCacheRef, clearJumpScrollTimers,
        navigate, jumpToJuz, jumpToPage, currentMushafPage, goToNextPage, goToPrevPage,
        scrollPositionsRef, expandedTafsirsRef, expandedNotesRef, cachedFootnotesRef, cachedDiyanetRef,
        audioHooksRef
    }), [
        surahs, sortedSurahs, ayahs, scriptTexts, loadingScript, wbwBySurah, loadWbwForSurah, viewMode, activeSurah, fetchSurah,
        searchQuery, handleSearch, exitSearch, jumpToSurahAyah, currentSearchTerm, searchTerms,
        allSearchMatches, searchSurahFilter, searchSuggestions,
        recentSearches, removeRecentSearch, clearRecentSearches,
        rawMatches, detailedResults, fetchDetailsForMatches, loadMoreSearchResults,
        playlists, renamePlaylist, movePlaylistItem, selectedAyahs, activePlaylist, setActivePlaylist, openCuratedCollection,
        bookmark, ribbons, setRibbonBookmark, clearRibbonBookmark, reloadBookmarkFromStorage, loading, loadingText, fetchError, searching,
        displayLimit, playlistLimit, clearJumpScrollTimers, navigate, jumpToJuz, jumpToPage, currentMushafPage, goToNextPage, goToPrevPage
    ]);

    return <QuranDataContext.Provider value={value}>{children}</QuranDataContext.Provider>;
};

export const useQuranData = () => useContext(QuranDataContext);
