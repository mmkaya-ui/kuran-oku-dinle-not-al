import React, { createContext, useContext, useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
    AYAH_COUNTS,
    DEFAULT_VIEW_PREFS,
    getArabicFontMeta,
    getSurahNameTR,
    safeStorage
} from './constants.js';
import {
    clearAllOfflineSurahs,
    clearFullTextOffline,
    downloadFullQuranAudio,
    downloadFullQuranTextAndTafsir,
    downloadSurahForOffline,
    getOfflineSummary,
    loadFullTextOfflineMeta,
    loadOfflineManifest,
    removeOfflineSurah
} from './offlineManager.js';
import {
    loadKeepScreenAwake,
    setKeepScreenAwakeEnabled
} from '../lib/wakeLock.js';
import {
    computeHatimPlan,
    computeStreak,
    getTodayDateKey,
    loadReadingStats,
    recordActivity,
    saveReadingStats
} from './readingStats.js';

const QuranPrefsContext = createContext(null);
const QuranDownloadContext = createContext({ downloadingSurah: null, bulkDownload: null });
const QuranToastContext = createContext({ toastMessage: '', toastAction: null, dismissToast: () => {} });
const EMPTY_DAY_STATS = Object.freeze({ ayahs: 0, minutes: 0 });

const loadInitialThemeMode = () => {
    const t = safeStorage.getItem('theme');
    if (t === 'dark' || t === 'sepia' || t === 'light') return t;
    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-color-scheme: dark)')?.matches) return 'dark';
    return 'light';
};

const VALID_UI_SCALES = new Set(['sm', 'md', 'lg', 'xl']);
const loadInitialUiScale = () => {
    const s = safeStorage.getItem('ui_scale');
    return VALID_UI_SCALES.has(s) ? s : 'md';
};

const loadInitialViewPrefs = () => {
    try {
        const raw = safeStorage.getItem('quran_viewPrefs_v1');
        if (!raw) return DEFAULT_VIEW_PREFS;
        const parsed = JSON.parse(raw);
        return {
            readingMode: parsed.readingMode === 'flow' ? 'flow' : 'card',
            flowShowMeal: parsed.flowShowMeal !== undefined ? !!parsed.flowShowMeal : DEFAULT_VIEW_PREFS.flowShowMeal,
            arabicScript: ['simple', 'uthmani', 'tajweed'].includes(parsed.arabicScript) ? parsed.arabicScript : 'simple',
            arabicFont: ['amiri', 'scheherazade', 'naskh'].includes(parsed.arabicFont) ? parsed.arabicFont : 'amiri',
            wordHighlight: parsed.wordHighlight !== undefined ? !!parsed.wordHighlight : DEFAULT_VIEW_PREFS.wordHighlight,
            hifzBlurMode: parsed.hifzBlurMode !== undefined ? !!parsed.hifzBlurMode : DEFAULT_VIEW_PREFS.hifzBlurMode,
            wbwTooltip: parsed.wbwTooltip !== undefined ? !!parsed.wbwTooltip : DEFAULT_VIEW_PREFS.wbwTooltip,
            showArabic: parsed.showArabic !== undefined ? !!parsed.showArabic : DEFAULT_VIEW_PREFS.showArabic,
            showTransliteration: parsed.showTransliteration !== undefined ? !!parsed.showTransliteration : DEFAULT_VIEW_PREFS.showTransliteration,
            translations: {
                ...DEFAULT_VIEW_PREFS.translations,
                ...(parsed.translations || {})
            }
        };
    } catch {
        return DEFAULT_VIEW_PREFS;
    }
};

const loadInitialHatim = () => {
    try {
        const raw = safeStorage.getItem('quran_hatim_v1');
        if (!raw) return [];
        const arr = JSON.parse(raw);
        if (!Array.isArray(arr)) return [];
        return [...new Set(arr.map(Number).filter(n => n >= 1 && n <= 114))].sort((a, b) => a - b);
    } catch {
        return [];
    }
};

export const QuranPrefsProvider = ({ children }) => {
    const [fontSize, setFontSize] = useState(() => {
        const s = parseInt(safeStorage.getItem('quran_fontSize'), 10);
        return (s >= 14 && s <= 32) ? s : 18;
    });
    const [themeMode, setThemeModeState] = useState(loadInitialThemeMode);
    const [uiScale, setUiScaleState] = useState(loadInitialUiScale);
    const setUiScale = useCallback((scale) => {
        setUiScaleState(VALID_UI_SCALES.has(scale) ? scale : 'md');
    }, []);
    const [keepScreenAwake, setKeepScreenAwakeState] = useState(loadKeepScreenAwake);
    const setKeepScreenAwake = useCallback((nextVal) => {
        const resolved = !!nextVal;
        setKeepScreenAwakeState(resolved);
        setKeepScreenAwakeEnabled(resolved, { persist: true, notifyReact: false });
    }, []);
    const [sortType, setSortType] = useState(() => {
        const s = safeStorage.getItem('quran_sortType');
        return s === 'revelation' ? 'revelation' : 'mushaf';
    });
    const [viewPrefs, setViewPrefs] = useState(loadInitialViewPrefs);
    const [hatimSurahs, setHatimSurahs] = useState(loadInitialHatim);
    const hatimSurahsRef = useRef(hatimSurahs);
    hatimSurahsRef.current = hatimSurahs;
    const [readingStats, setReadingStats] = useState(loadReadingStats);
    const [offlineManifest, setOfflineManifest] = useState(loadOfflineManifest);
    const [fullTextOffline, setFullTextOffline] = useState(loadFullTextOfflineMeta);
    const [downloadingSurah, setDownloadingSurah] = useState(null); // { surahNumber, progress }
    const [bulkDownload, setBulkDownload] = useState(null);         // { kind, percent, label }
    const [shareCardAyah, setShareCardAyah] = useState(null);
    const [toastMessage, setToastMessage] = useState('');
    const [toastAction, setToastAction] = useState(null);
    const [todayKey, setTodayKey] = useState(getTodayDateKey);
    const toastTimerRef = useRef(null);
    const bulkAbortRef = useRef(null);
    const downloadingSurahInFlightRef = useRef(false);
    const creditedSurahsTodayRef = useRef({ day: getTodayDateKey(), set: new Set() });
    const didMountPersistRef = useRef(false);

    const setThemeMode = useCallback((mode) => {
        const resolved = (mode === 'dark' || mode === 'sepia') ? mode : 'light';
        setThemeModeState(resolved);
    }, []);

    const darkMode = themeMode === 'dark';
    const setDarkMode = useCallback((nextOrFn) => {
        setThemeModeState(prev => {
            const wantDark = typeof nextOrFn === 'function' ? nextOrFn(prev === 'dark') : !!nextOrFn;
            return wantDark ? 'dark' : 'light';
        });
    }, []);

    const dismissToast = useCallback(() => {
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
        setToastMessage('');
        setToastAction(null);
    }, []);

    const showToast = useCallback((message, options = null) => {
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
        setToastMessage(message);
        if (options && typeof options.onAction === 'function' && options.actionLabel) {
            setToastAction({ label: options.actionLabel, onAction: options.onAction });
        } else {
            setToastAction(null);
        }
        const duration = options?.duration || (options?.onAction ? 5500 : 3200);
        toastTimerRef.current = setTimeout(() => {
            setToastMessage('');
            setToastAction(null);
        }, duration);
    }, []);

    useEffect(() => () => {
        if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
        if (bulkAbortRef.current) {
            bulkAbortRef.current.abort();
            bulkAbortRef.current = null;
        }
    }, []);

    // Keep todayKey fresh across midnight rollovers when tab returns to foreground
    useEffect(() => {
        const refreshDay = () => {
            const nextKey = getTodayDateKey();
            setTodayKey(prev => (prev === nextKey ? prev : nextKey));
        };
        const onVis = () => { if (document.visibilityState === 'visible') refreshDay(); };
        document.addEventListener('visibilitychange', onVis);
        const timer = setInterval(refreshDay, 60000);
        return () => {
            document.removeEventListener('visibilitychange', onVis);
            clearInterval(timer);
        };
    }, []);

    useEffect(() => {
        window.syncReactKeepAwake = (val) => setKeepScreenAwakeState(!!val);
        return () => { window.syncReactKeepAwake = null; };
    }, []);

    useEffect(() => {
        const handleStorageFull = () => showToast('Cihaz hafızası dolu, yapılan değişiklikler kaydedilemedi!');
        window.addEventListener('quran_storage_full', handleStorageFull);
        return () => window.removeEventListener('quran_storage_full', handleStorageFull);
    }, [showToast]);

    // Lazy-load optional Arabic Google Font stylesheet ONLY when user picks Scheherazade or Noto Naskh
    useEffect(() => {
        const fontMeta = getArabicFontMeta(viewPrefs?.arabicFont);
        if (!fontMeta?.cssUrl) return;
        const linkId = `quran-font-${fontMeta.id}`;
        if (document.getElementById(linkId)) return;
        const link = document.createElement('link');
        link.id = linkId;
        link.rel = 'stylesheet';
        link.href = fontMeta.cssUrl;
        document.head.appendChild(link);
    }, [viewPrefs?.arabicFont]);

    // Skip redundant initial-mount localStorage writes; persist only on subsequent changes
    useEffect(() => {
        if (!didMountPersistRef.current) return;
        safeStorage.setItem('quran_viewPrefs_v1', JSON.stringify(viewPrefs));
    }, [viewPrefs]);
    useEffect(() => {
        if (!didMountPersistRef.current) return;
        safeStorage.setItem('quran_hatim_v1', JSON.stringify(hatimSurahs));
    }, [hatimSurahs]);
    useEffect(() => {
        if (!didMountPersistRef.current) return;
        safeStorage.setItem('quran_fontSize', String(fontSize));
    }, [fontSize]);
    useEffect(() => {
        if (!didMountPersistRef.current) return;
        safeStorage.setItem('quran_sortType', sortType);
    }, [sortType]);
    useEffect(() => {
        if (!didMountPersistRef.current) return;
        saveReadingStats(readingStats);
    }, [readingStats]);
    useEffect(() => { didMountPersistRef.current = true; }, []);

    const resetViewPrefs = useCallback(() => setViewPrefs(DEFAULT_VIEW_PREFS), []);

    const recordReadingActivity = useCallback((delta) => {
        setReadingStats(prev => recordActivity(prev, delta));
    }, []);

    const setDailyGoalAyahs = useCallback((goal) => {
        const clamped = Math.max(5, Math.min(500, parseInt(goal, 10) || 20));
        setReadingStats(prev => ({ ...prev, dailyGoalAyahs: clamped }));
    }, []);

    const toggleSurahRead = useCallback((surahNumber) => {
        const num = parseInt(surahNumber, 10);
        if (!(num >= 1 && num <= 114)) return;
        const prev = hatimSurahsRef.current;
        const exists = prev.includes(num);
        const next = exists ? prev.filter(n => n !== num) : [...prev, num].sort((a, b) => a - b);
        hatimSurahsRef.current = next;
        setHatimSurahs(next);
        if (!exists) {
            const today = getTodayDateKey();
            if (creditedSurahsTodayRef.current.day !== today) {
                creditedSurahsTodayRef.current = { day: today, set: new Set() };
            }
            if (!creditedSurahsTodayRef.current.set.has(num)) {
                creditedSurahsTodayRef.current.set.add(num);
                setReadingStats(s => recordActivity(s, { ayahsDelta: AYAH_COUNTS[num - 1] || 0 }));
            }
        }
        showToast(exists
            ? `${getSurahNameTR(num)} hatim işaretinden kaldırıldı.`
            : `${getSurahNameTR(num)} okundu olarak işaretlendi (${next.length}/114) ✓`
        );
    }, [showToast]);

    const resetHatim = useCallback(() => {
        setHatimSurahs([]);
        showToast('Hatim takibi sıfırlandı.');
    }, [showToast]);

    const hatimStats = useMemo(() => {
        const readSet = new Set(hatimSurahs);
        let readAyahs = 0;
        readSet.forEach(num => { readAyahs += AYAH_COUNTS[num - 1] || 0; });
        const totalAyahs = 6236;
        return {
            readCount: readSet.size,
            totalSurahs: 114,
            readAyahs,
            totalAyahs,
            percent: Math.round((readAyahs / totalAyahs) * 100)
        };
    }, [hatimSurahs]);

    const todayStats = readingStats.dailyLog?.[todayKey] || EMPTY_DAY_STATS;
    const readingStreak = useMemo(() => computeStreak(readingStats.dailyLog), [readingStats.dailyLog, todayKey]);
    const hatimPlan = useMemo(
        () => computeHatimPlan(hatimStats.readAyahs, readingStats.dailyGoalAyahs),
        [hatimStats.readAyahs, readingStats.dailyGoalAyahs]
    );

    // Offline Surah Manager actions (3-tier)
    const downloadSurahOffline = useCallback(async (surahNumber, reciter) => {
        const sNum = parseInt(surahNumber, 10);
        if (!(sNum >= 1 && sNum <= 114) || !reciter) return;
        if (downloadingSurahInFlightRef.current || bulkAbortRef.current) return;
        downloadingSurahInFlightRef.current = true;
        setDownloadingSurah({ surahNumber: sNum, progress: 5 });
        try {
            const { manifest } = await downloadSurahForOffline({
                surahNumber: sNum,
                reciter,
                onProgress: (progress) => setDownloadingSurah({ surahNumber: sNum, progress })
            });
            setOfflineManifest({ ...manifest });
            showToast(`${getSurahNameTR(sNum)} çevrimdışı için indirildi ✓`);
        } catch (err) {
            if (err?.name !== 'AbortError') {
                console.error('[Offline] download failed:', err);
                showToast(`${getSurahNameTR(sNum)} indirilemedi. Bağlantınızı kontrol edin.`);
            }
        } finally {
            downloadingSurahInFlightRef.current = false;
            setDownloadingSurah(null);
        }
    }, [showToast]);

    const cancelBulkDownload = useCallback(() => {
        if (bulkAbortRef.current) {
            bulkAbortRef.current.abort();
            bulkAbortRef.current = null;
            showToast('Toplu indirme durduruldu. İnenler korundu.');
        }
    }, [showToast]);

    const downloadFullQuranText = useCallback(async ({ includeAltScripts = false, includeWbw = false } = {}) => {
        if (bulkAbortRef.current || downloadingSurahInFlightRef.current) return;
        const controller = new AbortController();
        bulkAbortRef.current = controller;
        setBulkDownload({ kind: 'full_text', percent: 2, label: 'Hazırlanıyor...' });
        try {
            const meta = await downloadFullQuranTextAndTafsir({
                includeAltScripts,
                includeWbw,
                signal: controller.signal,
                onProgress: (p) => setBulkDownload({ kind: 'full_text', ...p })
            });
            setFullTextOffline(meta);
            showToast('Tüm Kur’an (114 sure metin, 6 meal ve tefsir) çevrimdışı hazır ✓');
        } catch (err) {
            if (err?.name !== 'AbortError') {
                console.error('[Offline FullText] failed:', err);
                showToast('Tam Kur’an paketi indirilemedi. Bağlantınızı kontrol edin.');
            }
        } finally {
            bulkAbortRef.current = null;
            setBulkDownload(null);
        }
    }, [showToast]);

    const clearFullTextOfflineData = useCallback(async () => {
        if (bulkAbortRef.current) return;
        await clearFullTextOffline();
        setFullTextOffline(null);
        showToast('Çevrimdışı metin, meal ve tefsir önbelleği silindi.');
    }, [showToast]);

    const downloadFullQuranAudioPack = useCallback(async (reciter, surahNumbers) => {
        if (!reciter || bulkAbortRef.current || downloadingSurahInFlightRef.current) return;
        const controller = new AbortController();
        bulkAbortRef.current = controller;
        setBulkDownload({ kind: 'full_audio', percent: 1, label: `${reciter.shortName} ses paketi başlıyor...` });
        try {
            const res = await downloadFullQuranAudio({
                reciter,
                surahNumbers,
                signal: controller.signal,
                onProgress: (p) => setBulkDownload({ kind: 'full_audio', ...p }),
                onSurahComplete: (manifest) => setOfflineManifest({ ...manifest })
            });
            setOfflineManifest({ ...res.manifest });
            showToast(`${res.completed} sure ses paketi çevrimdışı hazır ✓`);
        } catch (err) {
            if (err?.name !== 'AbortError') {
                console.error('[Offline FullAudio] failed:', err);
                showToast('Ses indirme yarıda kaldı — tekrar başlatınca kaldığı yerden devam eder.');
            }
            setOfflineManifest({ ...loadOfflineManifest() });
        } finally {
            bulkAbortRef.current = null;
            setBulkDownload(null);
        }
    }, [showToast]);

    const deleteOfflineSurah = useCallback(async (surahNumber) => {
        if (bulkAbortRef.current || downloadingSurahInFlightRef.current) return;
        const sNum = parseInt(surahNumber, 10);
        const manifest = await removeOfflineSurah(sNum);
        setOfflineManifest({ ...manifest });
        showToast(`${getSurahNameTR(sNum)} çevrimdışı önbellekten silindi.`);
    }, [showToast]);

    const clearOfflineSurahs = useCallback(async () => {
        if (bulkAbortRef.current || downloadingSurahInFlightRef.current) return;
        const manifest = await clearAllOfflineSurahs();
        setOfflineManifest({ ...manifest });
        showToast('Tüm çevrimdışı sure sesleri temizlendi.');
    }, [showToast]);

    const offlineSummary = useMemo(() => getOfflineSummary(offlineManifest), [offlineManifest]);

    const openShareCard = useCallback((ayah) => setShareCardAyah(ayah || null), []);
    const closeShareCard = useCallback(() => setShareCardAyah(null), []);

    const reloadAllPrefsFromStorage = useCallback(() => {
        setThemeModeState(loadInitialThemeMode());
        setUiScaleState(loadInitialUiScale());
        const nextWake = loadKeepScreenAwake();
        setKeepScreenAwakeState(nextWake);
        setKeepScreenAwakeEnabled(nextWake, { persist: false, notifyReact: false });
        setViewPrefs(loadInitialViewPrefs());
        setHatimSurahs(loadInitialHatim());
        setReadingStats(loadReadingStats());
        setSortType(safeStorage.getItem('quran_sortType') === 'revelation' ? 'revelation' : 'mushaf');
        const s = parseInt(safeStorage.getItem('quran_fontSize'), 10);
        if (s >= 14 && s <= 32) setFontSize(s);
    }, []);

    const downloadValue = useMemo(
        () => ({ downloadingSurah, bulkDownload }),
        [downloadingSurah, bulkDownload]
    );

    const toastValue = useMemo(
        () => ({ toastMessage, toastAction, dismissToast }),
        [toastMessage, toastAction, dismissToast]
    );

    const value = useMemo(() => ({
        fontSize, setFontSize,
        themeMode, setThemeMode,
        uiScale, setUiScale,
        keepScreenAwake, setKeepScreenAwake,
        darkMode, setDarkMode,
        sortType, setSortType,
        viewPrefs, setViewPrefs, resetViewPrefs,
        hatimSurahs, toggleSurahRead, resetHatim, hatimStats,
        readingStats, todayStats, readingStreak, hatimPlan, recordReadingActivity, setDailyGoalAyahs,
        offlineManifest, offlineSummary, fullTextOffline,
        downloadSurahOffline, downloadFullQuranText, clearFullTextOfflineData, downloadFullQuranAudioPack, cancelBulkDownload,
        deleteOfflineSurah, clearOfflineSurahs,
        shareCardAyah, openShareCard, closeShareCard,
        reloadAllPrefsFromStorage,
        dismissToast, showToast
    }), [
        fontSize, themeMode, setThemeMode, uiScale, setUiScale, keepScreenAwake, setKeepScreenAwake, darkMode, setDarkMode, sortType, viewPrefs, resetViewPrefs,
        hatimSurahs, toggleSurahRead, resetHatim, hatimStats,
        readingStats, todayStats, readingStreak, hatimPlan, recordReadingActivity, setDailyGoalAyahs,
        offlineManifest, offlineSummary, fullTextOffline,
        downloadSurahOffline, downloadFullQuranText, clearFullTextOfflineData, downloadFullQuranAudioPack, cancelBulkDownload,
        deleteOfflineSurah, clearOfflineSurahs,
        shareCardAyah, openShareCard, closeShareCard,
        reloadAllPrefsFromStorage,
        dismissToast, showToast
    ]);

    return (
        <QuranPrefsContext.Provider value={value}>
            <QuranDownloadContext.Provider value={downloadValue}>
                <QuranToastContext.Provider value={toastValue}>
                    {children}
                </QuranToastContext.Provider>
            </QuranDownloadContext.Provider>
        </QuranPrefsContext.Provider>
    );
};

export const useQuranPrefs = () => useContext(QuranPrefsContext);
export const useQuranDownload = () => useContext(QuranDownloadContext);
export const useQuranToast = () => useContext(QuranToastContext);
