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
    describeFullTextPackage,
    isFullTextPackageComplete,
    downloadFullQuranAudio,
    downloadFullQuranTextAndTafsir,
    downloadSurahForOffline,
    getOfflineSummary,
    loadFullTextOfflineMeta,
    loadOfflineManifest,
    reconcileOfflineState,
    removeOfflineSurah
} from './offlineManager.js';
import { NOTES_LOAD_FAILED_EVENT, NOTE_SAVE_FAILED_EVENT } from './notesStore.js';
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
    const [toastTone, setToastTone] = useState('ok');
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
        setToastTone(options?.tone === 'warn' ? 'warn' : 'ok');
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
        const handleStorageFull = () => showToast('Cihaz hafızası dolu, yapılan değişiklikler kaydedilemedi!', { tone: 'warn' });
        window.addEventListener('quran_storage_full', handleStorageFull);
        return () => window.removeEventListener('quran_storage_full', handleStorageFull);
    }, [showToast]);

    // A note that could not be written must be visible to the user, not only in the console
    useEffect(() => {
        const onSaveFailed = () => showToast('Not cihaza kaydedilemedi! Sayfayı kapatmayın, depolama alanı açın.', { tone: 'warn', duration: 9000 });
        const onLoadFailed = () => showToast('Notlar şu an okunamadı. Sayfayı yenileyip tekrar deneyin.', { tone: 'warn', duration: 9000 });
        window.addEventListener(NOTE_SAVE_FAILED_EVENT, onSaveFailed);
        window.addEventListener(NOTES_LOAD_FAILED_EVENT, onLoadFailed);
        return () => {
            window.removeEventListener(NOTE_SAVE_FAILED_EVENT, onSaveFailed);
            window.removeEventListener(NOTES_LOAD_FAILED_EVENT, onLoadFailed);
        };
    }, [showToast]);

    // Another tab changed hatim, stats or downloads: take over its value, so this tab never writes an old copy back
    useEffect(() => {
        const keepIfEqual = (prev, next) => (JSON.stringify(prev) === JSON.stringify(next) ? prev : next);
        const pull = (key) => {
            if (key === 'quran_hatim_v1') setHatimSurahs(prev => keepIfEqual(prev, loadInitialHatim()));
            else if (key === 'quran_reading_stats_v1') setReadingStats(prev => keepIfEqual(prev, loadReadingStats()));
            else if (key === 'quran_offline_surahs_v1') setOfflineManifest(prev => keepIfEqual(prev, loadOfflineManifest()));
            else if (key === 'quran_offline_fulltext_v1') setFullTextOffline(prev => keepIfEqual(prev, loadFullTextOfflineMeta()));
        };
        const pullAll = () => ['quran_hatim_v1', 'quran_reading_stats_v1', 'quran_offline_surahs_v1', 'quran_offline_fulltext_v1'].forEach(pull);
        const onStorage = (e) => { if (e.key) pull(e.key); };
        // Phones freeze background tabs, which then miss storage events: catch up when the tab is shown again
        const onVisible = () => { if (document.visibilityState === 'visible') pullAll(); };
        window.addEventListener('storage', onStorage);
        document.addEventListener('visibilitychange', onVisible);
        return () => {
            window.removeEventListener('storage', onStorage);
            document.removeEventListener('visibilitychange', onVisible);
        };
    }, []);

    // Check shortly after start that everything listed as "çevrimdışı hazır" is really still on the device
    useEffect(() => {
        const timer = setTimeout(async () => {
            if (bulkAbortRef.current || downloadingSurahInFlightRef.current) return;
            try {
                const { manifest, fullText, lostSurahs, fullTextLost } = await reconcileOfflineState();
                if (lostSurahs.length === 0 && !fullTextLost) return;
                setOfflineManifest({ ...manifest });
                setFullTextOffline(fullText);
                showToast(fullTextLost
                    ? 'Tarayıcı çevrimdışı metin paketini silmiş. Çevrimdışı sekmesinden yeniden indirebilirsiniz.'
                    : `Tarayıcı ${lostSurahs.length} surenin çevrimdışı sesini silmiş. Gerekirse yeniden indirin.`, { duration: 7000 });
            } catch (err) {
                console.warn('[Offline] check failed:', err);
            }
        }, 2500);
        return () => clearTimeout(timer);
    }, [showToast]);

    // Lazy-load the optional Arabic font ONLY when user picks Scheherazade or Noto Naskh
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
        const previous = loadOfflineManifest()[sNum];
        const replaced = previous && Number(previous.reciterId) !== Number(reciter.id) ? previous : null;
        try {
            const { manifest } = await downloadSurahForOffline({
                surahNumber: sNum,
                reciter,
                onProgress: (progress) => setDownloadingSurah({ surahNumber: sNum, progress })
            });
            setOfflineManifest({ ...manifest });
            showToast(replaced
                ? `${getSurahNameTR(sNum)} indirildi ✓ (${replaced.reciterName} kaydının yerine geçti)`
                : `${getSurahNameTR(sNum)} çevrimdışı için indirildi ✓`);
        } catch (err) {
            if (err?.name !== 'AbortError') {
                console.error('[Offline] download failed:', err);
                showToast(err?.name === 'StorageWriteError'
                    ? `${getSurahNameTR(sNum)} indirilemedi: ${err.message}`
                    : `${getSurahNameTR(sNum)} indirilemedi. Bağlantınızı kontrol edin.`, { tone: 'warn', duration: 5000 });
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
                onProgress: (p) => { if (bulkAbortRef.current === controller) setBulkDownload({ kind: 'full_text', ...p }); }
            });
            setFullTextOffline(meta);
            showToast(describeFullTextPackage(meta), { tone: isFullTextPackageComplete(meta) ? 'ok' : 'warn', duration: 6000 });
        } catch (err) {
            if (err?.name !== 'AbortError') {
                console.error('[Offline FullText] failed:', err);
                showToast(err?.name === 'StorageWriteError'
                    ? `Paket kaydedilemedi: ${err.message}`
                    : 'Tam Kur’an paketi indirilemedi. Bağlantınızı kontrol edin.', { tone: 'warn', duration: 6000 });
            }
        } finally {
            // A newer download may already have started after "Durdur": leave its state alone
            if (bulkAbortRef.current === controller || bulkAbortRef.current === null) {
                bulkAbortRef.current = null;
                setBulkDownload(null);
            }
        }
    }, [showToast]);

    const clearFullTextOfflineData = useCallback(async () => {
        if (bulkAbortRef.current) return;
        const { keptSurahs } = await clearFullTextOffline();
        setFullTextOffline(null);
        showToast(keptSurahs.length > 0
            ? `Metin ve tefsir paketi silindi. Sesini indirdiğiniz ${keptSurahs.length} surenin metni korundu.`
            : 'Çevrimdışı metin, meal ve tefsir önbelleği silindi.');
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
                onProgress: (p) => { if (bulkAbortRef.current === controller) setBulkDownload({ kind: 'full_audio', ...p }); },
                onSurahComplete: (manifest) => setOfflineManifest({ ...manifest })
            });
            setOfflineManifest({ ...res.manifest });
            showToast(res.failed.length === 0
                ? `${res.completed} sure ses paketi çevrimdışı hazır ✓`
                : `${res.completed} sure hazır, ${res.failed.length} sure indirilemedi. Tekrar başlatınca yalnızca eksikler iner.`, { tone: res.failed.length === 0 ? 'ok' : 'warn', duration: 6000 });
        } catch (err) {
            if (err?.name !== 'AbortError') {
                console.error('[Offline FullAudio] failed:', err);
                showToast(err?.name === 'StorageWriteError'
                    ? `İndirme durdu: ${err.message} İnen sureler korundu.`
                    : 'Ses indirme yarıda kaldı — tekrar başlatınca kaldığı yerden devam eder.', { tone: 'warn', duration: 6000 });
            }
            setOfflineManifest({ ...loadOfflineManifest() });
        } finally {
            if (bulkAbortRef.current === controller || bulkAbortRef.current === null) {
                bulkAbortRef.current = null;
                setBulkDownload(null);
            }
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
        () => ({ toastMessage, toastAction, toastTone, dismissToast }),
        [toastMessage, toastAction, toastTone, dismissToast]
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
