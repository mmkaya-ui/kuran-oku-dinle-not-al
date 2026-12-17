/**
 * Encapsulated Quran Audio Engine Hook:
 * - Persistent DOM <audio playsinline> attached directly to document.body
 * - Continuous single-file Surah MP3 + Quran.com v4 timestamps (zero lockscreen stops)
 * - Per-Ayah CORS/byte-range fallback + Blob prefetcher + native audio.loop Repeat One
 * - 6 verified Reciters with live mid-ayah switching
 * - Hıfz A–B Ayah range loop with <16ms zero-bleed precision boundary
 * - Wall-clock Sleep Timer (sleepEndsAt): drift-free even when screen is locked!
 *   Checked in setTimeout, audio.timeupdate (fires in background), and visibilitychange —
 *   ZERO 1-second React context re-renders!
 * - Spam-protected MediaSession (12s throttle, HTTPS artwork, iOS ⏮/⏭ handlers)
 */
import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { bigCache } from '../lib/storage.js';
import { suspendWakeLockForSleep } from '../lib/wakeLock.js';
import { requestMobileHeaderHidden } from './scrollUtils.js';
import {
    AUDIO_CACHE_NAME,
    AYAH_COUNTS,
    RECITERS,
    getBoundedMapEntry,
    getReciterById,
    getSurahNameTR,
    safeStorage,
    setBoundedMapEntry,
    viewToPlaybackContext
} from './constants.js';
import { globalAyahToCoords } from './playlistsSync.js';
import { QURAN_COM_REFRESH_MS, downloadSurahAudioMeta, surahAudioMetaKey } from './surahAudioMeta.js';
import { fetchVerseText } from './textSource.js';
import { computeSleepEndsAt, isSleepTimerExpired } from './sleepTimerUtils.js';
import {
    computeSurahResumeSec,
    isPrematureSurahEnded,
    isUnexpectedResetToStart,
    sanitizeSurahSegments
} from './audioRecoveryUtils.js';

/** (2, 5) -> 12: the verse's number in the whole Qur'an. */
const toGlobalAyahNumber = (surahNumber, numberInSurah) =>
    AYAH_COUNTS.slice(0, Number(surahNumber) - 1).reduce((sum, n) => sum + n, 0) + Number(numberInSurah);

export function useQuranAudio({ prefs, data }) {
    const { showToast, offlineManifest, recordReadingActivity } = prefs;
    const offlineManifestRef = useRef(offlineManifest);
    offlineManifestRef.current = offlineManifest;
    const recordActivityRef = useRef(recordReadingActivity);
    recordActivityRef.current = recordReadingActivity;
    const {
        surahs, sortedSurahs, ayahs, setAyahs,
        viewMode, activeSurah, setActiveSurah, fetchSurah,
        rawMatches, detailedResults, currentSearchTerm, loadMoreSearchResults, fetchDetailsForMatches, playlists, activePlaylist, curatedCollectionRef, setBookmark,
        autoPlayAfterLoadRef, nextSurahCacheRef, clearJumpScrollTimers, navigate, audioHooksRef
    } = data;

    const [activeAyah, setActiveAyah] = useState(null);
    const [isPlaying, setIsPlaying] = useState(false);
    const [isPlayerOpen, setIsPlayerOpen] = useState(false);
    const [segmentsReadyVersion, setSegmentsReadyVersion] = useState(0);
    // Authoritative playback origin: isolates highlight, auto-scroll, next/prev order & PlayerBar "Git"
    const [playbackSource, setPlaybackSource] = useState({ context: 'reader', playlistId: null });
    const viewModeRef = useRef(viewMode);
    viewModeRef.current = viewMode;
    const playlistsRef = useRef(playlists);
    playlistsRef.current = playlists;
    const activeSurahRef = useRef(activeSurah);
    activeSurahRef.current = activeSurah;

    const isPlayingRef = useRef(false);
    const userIntendedPlayingRef = useRef(false);
    const isTransitioningRef = useRef(false);
    const lastClickTimeRef = useRef(0);
    const retryCountRef = useRef(0);
    const playTokenRef = useRef(0);
    const lastHifzLoopTimeRef = useRef(0);
    const handleTrackEndedRef = useRef(null);

    // Persistent DOM <audio> mounted directly on document.body (outside display:none #quran-root)
    const audioRef = useRef(null);
    if (!audioRef.current) {
        const el = document.createElement('audio');
        el.preload = 'auto';
        el.setAttribute('playsinline', 'true');
        el.setAttribute('webkit-playsinline', 'true');
        el.setAttribute('aria-hidden', 'true');
        el.style.cssText = 'position:fixed;width:0;height:0;opacity:0;pointer-events:none;';
        audioRef.current = el;
    }

    const keepAliveRef = useRef({ ctx: null, src: null, active: false });
    const blobCacheRef = useRef(new Map());
    const offlineSurahBlobRef = useRef({ url: null, blobUrl: null });
    const prefetchInFlightRef = useRef(new Set());
    const prefetchAudioRef = useRef(null);
    const closePlayerRef = useRef(null);
    const surahAudioMetaMapRef = useRef(new Map());
    const surahAudioMetaInFlightRef = useRef({});
    const surahPlaybackRef = useRef(null);
    const muteSafetyTimerRef = useRef(null);
    const errorRetryTimerRef = useRef(null);
    const surahRecoveryTimerRef = useRef(null);
    const recoverSurahStreamRef = useRef(null);
    const navTimerRef = useRef(null);
    const lastMediaSessionKeyRef = useRef(null);
    const lastMediaMetaUpdateTimeRef = useRef(0);
    const syncSurahAyahRef = useRef(null);
    const playbackContextRef = useRef('reader'); // 'reader' | 'playlist' | 'search' | 'my_notes'
    const playlistPlaybackRef = useRef(false);
    const playbackPlaylistRef = useRef(null);
    const playbackQueueRef = useRef([]);         // Isolated queue snapshot for my_notes playback order
    // The search that playback was started from: { term, matches, loaded: Map }. Survives leaving the search.
    const searchSessionRef = useRef(null);
    const fetchAndPlaySingleAyahRef = useRef(null);
    // Surahs whose timestamps could not be loaded: `${reciter}_${surah}` -> when to try again (epoch ms)
    const timestampsDownUntilRef = useRef(new Map());
    const playNextRef = useRef(null);
    const playPrevRef = useRef(null);
    const lastTransitionTimeRef = useRef(0);
    const playAyahRef = useRef(null);
    const fetchSingleAyahAbortRef = useRef(null);

    // Reciter Selection
    const [reciterId, setReciterIdState] = useState(() => {
        const saved = parseInt(safeStorage.getItem('quran_reciterId'), 10);
        return RECITERS.some(r => r.id === saved) ? saved : RECITERS[0].id;
    });
    const reciterIdRef = useRef(reciterId);
    reciterIdRef.current = reciterId;
    const activeReciter = useMemo(() => getReciterById(reciterId), [reciterId]);

    // Playback Speed, Auto-scroll, Repeat Mode
    const [playbackRate, setPlaybackRate] = useState(() => {
        const s = parseFloat(safeStorage.getItem('quran_playbackRate'));
        return (s >= 0.5 && s <= 2) ? s : 1;
    });
    const [autoScrollEnabled, setAutoScrollEnabled] = useState(() => {
        const saved = safeStorage.getItem('quran_autoscroll');
        return saved !== null ? saved === 'true' : true;
    });
    const [repeatMode, setRepeatMode] = useState(() => {
        const s = safeStorage.getItem('quran_repeatMode');
        return ['none', 'one', 'all'].includes(s) ? s : 'none';
    });
    const repeatModeRef = useRef(repeatMode);
    repeatModeRef.current = repeatMode;
    const playbackRateRef = useRef(playbackRate);
    playbackRateRef.current = playbackRate;

    // Drift-Free Wall-Clock Sleep Timer (NO 1-second state updates in Context!)
    const [sleepTimerMode, setSleepTimerMode] = useState(null); // null | 15 | 30 | 45 | 60 | 'end_of_surah'
    const [sleepEndsAt, setSleepEndsAt] = useState(null);       // epoch ms or null
    const sleepTimerModeRef = useRef(null);
    sleepTimerModeRef.current = sleepTimerMode;
    const sleepEndsAtRef = useRef(null);
    sleepEndsAtRef.current = sleepEndsAt;

    // Hıfz A-B Range Repeat
    const [hifzRange, setHifzRangeState] = useState(null);
    const hifzRangeRef = useRef(null);
    hifzRangeRef.current = hifzRange;

    const didMountAudioPrefsRef = useRef(false);
    useEffect(() => { if (didMountAudioPrefsRef.current) safeStorage.setItem('quran_reciterId', String(reciterId)); }, [reciterId]);
    useEffect(() => { if (didMountAudioPrefsRef.current) safeStorage.setItem('quran_playbackRate', String(playbackRate)); }, [playbackRate]);
    useEffect(() => { if (didMountAudioPrefsRef.current) safeStorage.setItem('quran_autoscroll', String(autoScrollEnabled)); }, [autoScrollEnabled]);
    useEffect(() => { if (didMountAudioPrefsRef.current) safeStorage.setItem('quran_repeatMode', repeatMode); }, [repeatMode]);
    useEffect(() => { didMountAudioPrefsRef.current = true; }, []);

    // Save "Son Okunan" bookmark ONLY during Reader playback (never overwrite when merely browsing another surah!)
    useEffect(() => {
        // Jumping to a verse (search, Juz, shared link, ribbon) also sets activeAyah, but is not "reading on":
        // only real playback may move the bookmark. Reading without audio is saved with the bookmark button.
        const isListening = isPlaying || userIntendedPlayingRef.current;
        if (activeAyah && isListening && playbackContextRef.current === 'reader') {
            const newBookmark = {
                surah: activeAyah.surahName,
                number: activeAyah.number,
                numberInSurah: activeAyah.numberInSurah,
                surahNumber: activeAyah.surahNumber || activeSurahRef.current?.number
            };
            setBookmark(newBookmark);
            safeStorage.setItem('quran_bookmark', JSON.stringify(newBookmark));
        }
    }, [activeAyah, isPlaying, setBookmark]);

    // Remember the results of the search that is being played, as long as that search is open
    useEffect(() => {
        const session = searchSessionRef.current;
        if (!session || session.term !== currentSearchTerm || !rawMatches?.length) return;
        session.matches = rawMatches;
        detailedResults.forEach(d => session.loaded.set(Number(d.number), d));
    }, [rawMatches, detailedResults, currentSearchTerm]);

    const isSearchSessionOpen = useCallback(
        () => !!searchSessionRef.current && searchSessionRef.current.term === currentSearchTerm && (rawMatches?.length || 0) > 0,
        [currentSearchTerm, rawMatches]
    );

    /** Verses for the player's queue: the open search, or the remembered one after leaving it. */
    const getSearchQueue = useCallback(() => {
        if (isSearchSessionOpen()) return { items: detailedResults, total: rawMatches.length };
        const session = searchSessionRef.current;
        if (!session) return { items: [], total: 0 };
        return {
            items: session.matches.map(m => session.loaded.get(Number(m.number))).filter(Boolean),
            total: session.matches.length
        };
    }, [isSearchSessionOpen, detailedResults, rawMatches]);

    // Mount DOM <audio> directly on document.body
    useEffect(() => {
        const audio = audioRef.current;
        if (audio && !audio.isConnected) document.body.appendChild(audio);
        return () => {
            clearTimeout(muteSafetyTimerRef.current);
            clearTimeout(errorRetryTimerRef.current);
            clearTimeout(surahRecoveryTimerRef.current);
            clearTimeout(navTimerRef.current);
            fetchSingleAyahAbortRef.current?.abort();
            fetchSingleAyahAbortRef.current = null;
            try {
                audio?.pause();
                audio?.removeAttribute('src');
                audio?.load();
            } catch (_) {}
            if (audio && audio.parentNode) audio.parentNode.removeChild(audio);
            const ka = keepAliveRef.current;
            if (ka.src) { try { ka.src.stop(); ka.src.disconnect(); } catch (_) {} }
            if (ka.ctx) { try { ka.ctx.close(); } catch (_) {} }
            ka.src = null; ka.ctx = null; ka.active = false;
            blobCacheRef.current.forEach((blobUrl) => { try { URL.revokeObjectURL(blobUrl); } catch (_) {} });
            blobCacheRef.current.clear();
            if (offlineSurahBlobRef.current.blobUrl) {
                try { URL.revokeObjectURL(offlineSurahBlobRef.current.blobUrl); } catch (_) {}
                offlineSurahBlobRef.current = { url: null, blobUrl: null };
            }
        };
    }, []);

    // Silent Web Audio keep-alive — ONLY used in multi-file Per-Ayah mode (never in continuous surah mode)
    const startKeepAlive = useCallback(() => {
        if (surahPlaybackRef.current) return;
        try {
            const AudioCtx = window.AudioContext || window.webkitAudioContext;
            if (!AudioCtx) return;
            const state = keepAliveRef.current;
            if (!state.ctx) state.ctx = new AudioCtx();
            if (state.ctx.state === 'suspended') state.ctx.resume().catch(() => {});
            if (!state.active) {
                const buffer = state.ctx.createBuffer(1, state.ctx.sampleRate, state.ctx.sampleRate);
                const src = state.ctx.createBufferSource();
                src.buffer = buffer;
                src.loop = true;
                const gain = state.ctx.createGain();
                gain.gain.value = 0.0001;
                src.connect(gain);
                gain.connect(state.ctx.destination);
                src.start(0);
                state.src = src;
                state.active = true;
            }
        } catch {}
    }, []);

    const stopKeepAlive = useCallback(() => {
        try {
            const state = keepAliveRef.current;
            if (state.src) {
                try { state.src.stop(); } catch (_) {}
                try { state.src.disconnect(); } catch (_) {}
                state.src = null;
            }
            state.active = false;
            if (state.ctx && state.ctx.state === 'running') {
                state.ctx.suspend().catch(() => {});
            }
        } catch {}
    }, []);

    const pauseForTimerOrHifz = useCallback((toastMsg, toastOptions = null) => {
        const audio = audioRef.current;
        userIntendedPlayingRef.current = false;
        isTransitioningRef.current = false;
        isPlayingRef.current = false;
        if (audio) {
            audio.loop = false;
            audio.pause();
        }
        setIsPlaying(false);
        stopKeepAlive();
        requestMobileHeaderHidden(false, { graceMs: 0 });
        if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
        if (toastMsg) showToast(toastMsg, toastOptions);
    }, [stopKeepAlive, showToast]);

    const cancelSleepTimer = useCallback(() => {
        sleepTimerModeRef.current = null;
        sleepEndsAtRef.current = null;
        setSleepTimerMode(null);
        setSleepEndsAt(null);
    }, []);

    const triggerSleepExpiry = useCallback((msg = 'Uyku zamanlayıcısı bitti, oynatma durduruldu.') => {
        if (!sleepTimerModeRef.current && !sleepEndsAtRef.current) return;
        cancelSleepTimer();
        pauseForTimerOrHifz(msg);
        suspendWakeLockForSleep();
    }, [cancelSleepTimer, pauseForTimerOrHifz]);

    const setSleepTimer = useCallback((mode) => {
        if (!mode) {
            cancelSleepTimer();
            showToast('Uyku zamanlayıcısı kapatıldı.');
            return;
        }
        if (mode === 'end_of_surah') {
            sleepTimerModeRef.current = 'end_of_surah';
            sleepEndsAtRef.current = null;
            setSleepTimerMode('end_of_surah');
            setSleepEndsAt(null);
            showToast('Sure bitince oynatma duracak.');
            return;
        }
        const endsAt = computeSleepEndsAt(mode);
        if (endsAt) {
            const mins = parseInt(mode, 10);
            sleepTimerModeRef.current = mins;
            sleepEndsAtRef.current = endsAt;
            setSleepTimerMode(mins);
            setSleepEndsAt(endsAt);
            showToast(`Uyku zamanlayıcısı: ${mins} dakika ayarlandı.`);
        }
    }, [cancelSleepTimer, showToast]);

    // Single wall-clock timeout for foreground precision (zero 1-second context re-renders!)
    // Backup wall-clock check ALSO runs inside audio.timeupdate & visibilitychange for locked mobile screens.
    useEffect(() => {
        if (!sleepEndsAt) return;
        const remainingMs = sleepEndsAt - Date.now();
        if (remainingMs <= 0) {
            triggerSleepExpiry();
            return;
        }
        const timerId = setTimeout(() => {
            if (isSleepTimerExpired(sleepEndsAtRef.current)) {
                triggerSleepExpiry();
            }
        }, Math.min(remainingMs + 50, 2147483647));
        return () => clearTimeout(timerId);
    }, [sleepEndsAt, triggerSleepExpiry]);

    // Hıfz A-B Range controls
    const setHifzRange = useCallback((cfg) => {
        if (!cfg) {
            setHifzRangeState(null);
            hifzRangeRef.current = null;
            return;
        }
        const sNum = parseInt(cfg.surahNumber, 10);
        const maxA = AYAH_COUNTS[sNum - 1] || 1;
        const startAyah = Math.max(1, Math.min(maxA, parseInt(cfg.startAyah, 10) || 1));
        const endAyah = Math.max(startAyah, Math.min(maxA, parseInt(cfg.endAyah, 10) || startAyah));
        const maxRepeats = Math.max(0, parseInt(cfg.maxRepeats, 10) || 0);
        const nextRange = { surahNumber: sNum, startAyah, endAyah, maxRepeats, currentPass: 1 };
        setHifzRangeState(nextRange);
        hifzRangeRef.current = nextRange;
    }, []);

    const clearHifzRange = useCallback(() => {
        setHifzRangeState(null);
        hifzRangeRef.current = null;
    }, []);

    const getSurahAudioUrl = useCallback((surahNumber, targetReciterId = reciterIdRef.current) => {
        const sNum = parseInt(surahNumber, 10);
        return (sNum >= 1 && sNum <= 114) ? getReciterById(targetReciterId).getSurahUrl(sNum) : '';
    }, []);

    const getPrimaryAudioUrl = useCallback((ayah, targetReciterId = reciterIdRef.current) => {
        if (!ayah) return '';
        const sNum = parseInt(ayah.surahNumber, 10);
        const aNum = parseInt(ayah.numberInSurah, 10);
        if (sNum >= 1 && sNum <= 114 && aNum >= 1) {
            return getReciterById(targetReciterId).getAyahUrl(sNum, aNum);
        }
        return ayah.audio || '';
    }, []);

    const fetchSurahAudioMeta = useCallback(async (surahNumber, targetReciterId = reciterIdRef.current) => {
        const sNum = parseInt(surahNumber, 10);
        const rId = Number(targetReciterId) || RECITERS[0].id;
        if (!(sNum >= 1 && sNum <= 114)) return null;

        const mapKey = `${rId}_${sNum}`;
        const memHit = getBoundedMapEntry(surahAudioMetaMapRef.current, mapKey);
        if (memHit) return memHit;
        if (surahAudioMetaInFlightRef.current[mapKey]) return surahAudioMetaInFlightRef.current[mapKey];

        const task = (async () => {
            const cacheKey = surahAudioMetaKey(rId, sNum);
            try {
                const cached = await bigCache.get(cacheKey);
                if (cached && cached.audioUrl && Array.isArray(cached.segments) && cached.segments.length > 0) {
                    const sanitizedMeta = { ...cached, segments: sanitizeSurahSegments(cached.segments) };
                    setBoundedMapEntry(surahAudioMetaMapRef.current, mapKey, sanitizedMeta, 15);
                    // Used as it is; a fresh copy for next time is fetched quietly once a week (Quran.com's terms)
                    if (navigator.onLine && Date.now() - (Number(cached.fetchedAt) || 0) > QURAN_COM_REFRESH_MS) {
                        downloadSurahAudioMeta(rId, sNum).catch(() => {});
                    }
                    return sanitizedMeta;
                }
            } catch {}

            if (!navigator.onLine) {
                try {
                    const legacyV4Key = `surah_audio_meta_v4_${rId}_${sNum}`;
                    const legacyCached = await bigCache.get(legacyV4Key);
                    if (legacyCached && legacyCached.audioUrl && Array.isArray(legacyCached.segments) && legacyCached.segments.length > 0) {
                        const migratedMeta = { ...legacyCached, segments: sanitizeSurahSegments(legacyCached.segments) };
                        setBoundedMapEntry(surahAudioMetaMapRef.current, mapKey, migratedMeta, 15);
                        bigCache.set(cacheKey, migratedMeta).catch(() => {});
                        bigCache.remove(legacyV4Key).catch(() => {});
                        return migratedMeta;
                    }
                } catch {}
                return null;
            }

            try {
                const meta = await downloadSurahAudioMeta(rId, sNum);
                if (meta) {
                    setBoundedMapEntry(surahAudioMetaMapRef.current, mapKey, meta, 15);
                    timestampsDownUntilRef.current.delete(mapKey);
                    return meta;
                }
            } catch (e) {
                console.warn(`[SurahAudio] Failed to load timestamps for reciter ${rId} surah ${sNum}:`, e);
            }
            timestampsDownUntilRef.current.set(mapKey, Date.now() + 60000);
            return null;
        })();

        surahAudioMetaInFlightRef.current[mapKey] = task;
        try { return await task; }
        finally { delete surahAudioMetaInFlightRef.current[mapKey]; }
    }, []);

    useEffect(() => {
        if (activeSurah?.number) fetchSurahAudioMeta(activeSurah.number, reciterId);
    }, [activeSurah, reciterId, fetchSurahAudioMeta]);

    // Pre-warm a disk-backed Blob URL from CacheStorage for downloaded offline surahs so
    // playback starts synchronously from local disk with zero network data & zero SW proxying!
    useEffect(() => {
        const sNum = activeSurah?.number;
        const entry = sNum ? offlineManifest?.[sNum] : null;
        const targetUrl = entry?.audioUrl || null;
        if (!targetUrl || !('caches' in window)) {
            const prev = offlineSurahBlobRef.current;
            if (prev.blobUrl && prev.blobUrl !== audioRef.current?.src) {
                try { URL.revokeObjectURL(prev.blobUrl); } catch (_) {}
                offlineSurahBlobRef.current = { url: null, blobUrl: null };
            }
            return;
        }
        if (offlineSurahBlobRef.current.url === targetUrl && offlineSurahBlobRef.current.blobUrl) return;

        let cancelled = false;
        (async () => {
            try {
                const cache = await caches.open(AUDIO_CACHE_NAME);
                const res = await cache.match(targetUrl);
                if (cancelled || !res || !res.ok || res.type === 'opaque') return;
                const blob = await res.blob();
                if (cancelled || !blob || blob.size === 0) return;
                const prev = offlineSurahBlobRef.current;
                if (prev.blobUrl && prev.blobUrl !== audioRef.current?.src) {
                    try { URL.revokeObjectURL(prev.blobUrl); } catch (_) {}
                }
                offlineSurahBlobRef.current = { url: targetUrl, blobUrl: URL.createObjectURL(blob) };
            } catch {}
        })();
        return () => { cancelled = true; };
    }, [activeSurah?.number, offlineManifest]);

    const changeReciter = useCallback((newId) => {
        const rec = getReciterById(newId);
        if (rec.id === reciterIdRef.current) return;
        reciterIdRef.current = rec.id;
        setReciterIdState(rec.id);
        lastMediaSessionKeyRef.current = null;
        showToast(`Kâri: ${rec.name}`);

        const activeSrc = audioRef.current?.src;
        for (const [k, url] of blobCacheRef.current.entries()) {
            if (url !== activeSrc) {
                blobCacheRef.current.delete(k);
                try { URL.revokeObjectURL(url); } catch (_) {}
            }
        }
        if (activeSurah?.number) fetchSurahAudioMeta(activeSurah.number, rec.id);

        const currentAyah = audioRef.current?.__activeAyah;
        if (currentAyah && isPlayerOpen) {
            const wasPlaying = isPlayingRef.current || userIntendedPlayingRef.current;
            clearTimeout(surahRecoveryTimerRef.current);
            surahRecoveryTimerRef.current = null;
            if (audioRef.current) {
                isTransitioningRef.current = true;
                audioRef.current.pause();
            }
            surahPlaybackRef.current = null;
            if (wasPlaying) {
                playAyahRef.current?.(currentAyah, { forcePlay: true, automatic: true, isAdvance: true });
            } else if (audioRef.current) {
                audioRef.current.pause();
                audioRef.current.removeAttribute('src');
                audioRef.current.load();
            }
        }
    }, [activeSurah, fetchSurahAudioMeta, isPlayerOpen, showToast]);

    useEffect(() => {
        const sp = surahPlaybackRef.current;
        if (sp && ayahs && ayahs.length > 0 && Number(ayahs[0]?.surahNumber) === sp.surahNumber && sp.ayahs.length < ayahs.length) {
            sp.ayahs = ayahs;
        }
    }, [ayahs]);

    const updateMediaMetadata = useCallback((ayah, { throttled = false } = {}) => {
        if (!ayah || !('mediaSession' in navigator)) return;
        try {
            const now = Date.now();
            if (throttled && now - lastMediaMetaUpdateTimeRef.current < 12000) return;

            const sp = surahPlaybackRef.current;
            const sNum = parseInt(ayah.surahNumber || sp?.surahNumber || activeSurahRef.current?.number, 10);
            const surahName = ayah.surahName || getSurahNameTR(sNum);
            const totalAyahs = (sp && sp.surahNumber === sNum && sp.segments?.length)
                ? sp.segments.length
                : (surahs.find(s => s.number === sNum)?.numberOfAyahs || (activeSurahRef.current?.number === sNum ? activeSurahRef.current?.numberOfAyahs : AYAH_COUNTS[sNum - 1]));

            const reciter = getReciterById(sp?.reciterId ?? reciterIdRef.current);
            const ayahLabel = totalAyahs ? `${ayah.numberInSurah}/${totalAyahs}` : `${ayah.numberInSurah}.`;
            const title = `${surahName} · ${ayahLabel} Ayet`;
            const artist = `Kur'an-ı Kerim · ${reciter.shortName}`;
            const album = `${surahName} Suresi`;

            const key = `${title}|${artist}|${album}`;
            if (lastMediaSessionKeyRef.current === key) return;
            lastMediaSessionKeyRef.current = key;
            lastMediaMetaUpdateTimeRef.current = now;

            const icon192 = new URL('./icon-192.png', window.location.href).href;
            const icon512 = new URL('./icon-512.png', window.location.href).href;
            navigator.mediaSession.metadata = new MediaMetadata({
                title,
                artist,
                album,
                artwork: [
                    { src: icon192, sizes: '192x192', type: 'image/png' },
                    { src: icon512, sizes: '512x512', type: 'image/png' }
                ]
            });
        } catch (e) {
            console.warn('Failed to set MediaSession metadata:', e);
        }
    }, [surahs]);

    const updateMediaPositionState = useCallback((audio) => {
        if (!audio || !('mediaSession' in navigator) || typeof navigator.mediaSession.setPositionState !== 'function') return;
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
            try {
                navigator.mediaSession.setPositionState({
                    duration: audio.duration,
                    playbackRate: audio.playbackRate || 1,
                    position: Math.min(Math.max(audio.currentTime || 0, 0), audio.duration)
                });
            } catch (_) {}
        }
    }, []);

    const findSegmentByAyahNum = (segs, ayahNum) => {
        if (!Array.isArray(segs) || !ayahNum) return null;
        const direct = segs[ayahNum - 1];
        if (direct && direct.ayahNum === ayahNum) return direct;
        return segs.find(s => s.ayahNum === ayahNum) || null;
    };

    const resolveLivePlaylist = (rawPlaylist) => {
        if (!rawPlaylist) return null;
        if (rawPlaylist.isCurated) {
            const cur = curatedCollectionRef?.current;
            return (cur && String(cur.id) === String(rawPlaylist.id)) ? cur : rawPlaylist;
        }
        return playlistsRef.current?.find(p => String(p.id) === String(rawPlaylist.id)) || rawPlaylist;
    };

    const hifzKeySurah = hifzRange?.surahNumber ?? null;
    const hifzKeyStart = hifzRange?.startAyah ?? null;
    const hifzKeyEnd = hifzRange?.endAyah ?? null;

    // Native audio.loop + frame-accurate Repeat One handoff + Hıfz A–B boundary loop
    useEffect(() => {
        const audio = audioRef.current;
        if (!audio) return;
        const sp = surahPlaybackRef.current;
        const hrNow = hifzRangeRef.current;
        const activeHifz = hrNow && sp && sp.surahNumber === hrNow.surahNumber ? hrNow : null;

        if (sp) {
            // Only use native audio.loop when THIS exact reciter's surah is cached offline;
            // online streaming surahs loop via handleTrackEnded so a dropped/truncated HTTP Range
            // stream can NEVER silently wrap back to 0:00 (Ayah 1)!
            const offEntry = offlineManifestRef.current?.[sp.surahNumber];
            const isOfflineComplete = !!(offEntry && Number(offEntry.reciterId) === Number(sp.reciterId));
            audio.loop = (isOfflineComplete && !activeHifz && repeatMode === 'all' && sleepTimerMode !== 'end_of_surah');
        } else {
            audio.loop = (!hrNow && repeatMode === 'one');
        }

        if (activeHifz && isPlaying) {
            let rafId = null;
            let timerId = null;
            let disposed = false;

            const handleRangeBoundary = () => {
                if (disposed || audio.seeking) return;
                const now = Date.now();
                if (now - lastHifzLoopTimeRef.current < 400) return;
                lastHifzLoopTimeRef.current = now;

                const curSp = surahPlaybackRef.current;
                const hr = hifzRangeRef.current;
                if (!curSp || !hr || curSp.surahNumber !== hr.surahNumber) return;

                if (hr.maxRepeats > 0 && hr.currentPass >= hr.maxRepeats) {
                    clearHifzRange();
                    pauseForTimerOrHifz(`Hıfz tekrarı tamamlandı (${hr.maxRepeats} tur) ✓`);
                    return;
                }

                const updated = { ...hr, currentPass: hr.currentPass + 1 };
                hifzRangeRef.current = updated;
                setHifzRangeState(updated);

                const startSeg = findSegmentByAyahNum(curSp.segments, hr.startAyah);
                if (startSeg) {
                    curSp.currentAyahNum = hr.startAyah;
                    curSp.intentionalSeekUntil = Date.now() + 2000;
                    curSp.lastKnownTime = startSeg.from;
                    audio.currentTime = startSeg.from;
                    const startAyahObj = curSp.ayahs?.find(a => Number(a.numberInSurah) === hr.startAyah);
                    if (startAyahObj) {
                        audio.__activeAyah = startAyahObj;
                        setActiveAyah(startAyahObj);
                        updateMediaMetadata(startAyahObj, { throttled: true });
                    }
                    updateMediaPositionState(audio);
                    scheduleCheck();
                }
            };

            const scheduleCheck = () => {
                if (disposed) return;
                const curSp = surahPlaybackRef.current;
                const hr = hifzRangeRef.current;
                if (!curSp || !hr || !curSp.segments || curSp.segments.length === 0 || audio.paused || audio.seeking) return;

                const endSeg = findSegmentByAyahNum(curSp.segments, hr.endAyah);
                if (!endSeg || !(endSeg.to > endSeg.from)) return;

                const endTarget = Math.max(endSeg.from + 0.15, endSeg.to - 0.06);
                const remainingSec = endTarget - audio.currentTime;
                if (remainingSec <= 0) { handleRangeBoundary(); return; }

                const rate = audio.playbackRate || 1;
                const remainingMs = (remainingSec / rate) * 1000;
                if (remainingMs <= 350) rafId = requestAnimationFrame(scheduleCheck);
                else timerId = setTimeout(scheduleCheck, Math.min(remainingMs - 200, 1000));
            };

            scheduleCheck();
            const onEvent = () => { cancelAnimationFrame(rafId); clearTimeout(timerId); scheduleCheck(); };
            audio.addEventListener('play', onEvent);
            audio.addEventListener('seeked', onEvent);
            audio.addEventListener('ratechange', onEvent);
            return () => {
                disposed = true;
                cancelAnimationFrame(rafId);
                clearTimeout(timerId);
                audio.removeEventListener('play', onEvent);
                audio.removeEventListener('seeked', onEvent);
                audio.removeEventListener('ratechange', onEvent);
            };
        }

        if (repeatMode !== 'one' || !sp || !activeAyah || activeHifz) return;

        prefetchAudioRef.current?.(activeAyah);
        let rafId = null;
        let timerId = null;
        let handedOff = false;

        const handoffToStandaloneLoop = () => {
            if (handedOff || audio.seeking) return;
            const curSp = surahPlaybackRef.current;
            if (!curSp) return;
            // Offline with downloaded continuous surah MP3: loop in-place seamlessly without hitting network!
            if (!navigator.onLine) {
                const curSeg = findSegmentByAyahNum(curSp.segments, curSp.currentAyahNum);
                if (curSeg) {
                    audio.currentTime = curSeg.from;
                    updateMediaPositionState(audio);
                    clearTimeout(timerId);
                    timerId = setTimeout(schedulePrecisionCheck, 200);
                }
                return;
            }
            handedOff = true;
            const curAyah = curSp.ayahs?.find(a => Number(a.numberInSurah) === curSp.currentAyahNum) || activeAyah;
            if (curAyah) playAyahRef.current?.(curAyah, { forcePlay: true, automatic: true, forcePerAyah: true });
        };

        const schedulePrecisionCheck = () => {
            if (handedOff) return;
            const curSp = surahPlaybackRef.current;
            if (!curSp || !curSp.segments || curSp.segments.length === 0 || audio.paused || audio.seeking) return;
            const curSeg = findSegmentByAyahNum(curSp.segments, curSp.currentAyahNum);
            if (!curSeg || !(curSeg.to > curSeg.from)) return;

            const endTarget = Math.max(curSeg.from + 0.15, curSeg.to - 0.06);
            const remainingSec = endTarget - audio.currentTime;
            if (remainingSec <= 0) { handoffToStandaloneLoop(); return; }
            const rate = audio.playbackRate || 1;
            const remainingMs = (remainingSec / rate) * 1000;
            if (remainingMs <= 350) rafId = requestAnimationFrame(schedulePrecisionCheck);
            else timerId = setTimeout(schedulePrecisionCheck, Math.min(remainingMs - 200, 1000));
        };

        schedulePrecisionCheck();
        const onPlayOrSeek = () => { cancelAnimationFrame(rafId); clearTimeout(timerId); schedulePrecisionCheck(); };
        audio.addEventListener('play', onPlayOrSeek);
        audio.addEventListener('seeked', onPlayOrSeek);
        audio.addEventListener('ratechange', onPlayOrSeek);
        return () => {
            handedOff = true;
            cancelAnimationFrame(rafId);
            clearTimeout(timerId);
            audio.removeEventListener('play', onPlayOrSeek);
            audio.removeEventListener('seeked', onPlayOrSeek);
            audio.removeEventListener('ratechange', onPlayOrSeek);
        };
    }, [repeatMode, isPlaying, activeAyah, playbackRate, hifzKeySurah, hifzKeyStart, hifzKeyEnd, segmentsReadyVersion, sleepTimerMode, clearHifzRange, pauseForTimerOrHifz, updateMediaMetadata, updateMediaPositionState]);

    // Core Audio Event Wiring + MediaSession Handlers (stabilized via refs — zero listener churn on repeatMode change!)
    useEffect(() => {
        const audio = audioRef.current;
        if (!audio) return;
        audio.preload = 'auto';
        audio.setAttribute('playsinline', 'true');
        audio.playbackRate = playbackRateRef.current;

        const restoreIfResetToStart = (targetAudio) => {
            const sp = surahPlaybackRef.current;
            if (!targetAudio || !sp || sp.pendingSeek != null || sp.waitingForMeta) return false;
            if (!isUnexpectedResetToStart({
                currentTime: targetAudio.currentTime,
                lastKnownTime: sp.lastKnownTime,
                currentAyahNum: sp.currentAyahNum,
                segments: sp.segments,
                audioDuration: targetAudio.duration,
                intentionalSeekUntil: sp.intentionalSeekUntil
            })) return false;

            const resumeSec = computeSurahResumeSec(sp);
            if (!(resumeSec > 2)) return false;
            if (targetAudio.readyState >= 1) {
                try { targetAudio.currentTime = resumeSec; } catch (_) {}
                updateMediaPositionState(targetAudio);
            } else if (userIntendedPlayingRef.current && (sp.recoveryAttempts || 0) < 4) {
                recoverSurahStreamRef.current?.(sp, resumeSec);
            }
            return true;
        };

        const onPlay = () => {
            restoreIfResetToStart(audio);
            isTransitioningRef.current = false;
            setIsPlaying(true);
            isPlayingRef.current = true;
            if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
            updateMediaPositionState(audio);
        };

        const onPlaying = () => {
            // Reset retry counter ONLY once real audio playback has begun!
            retryCountRef.current = 0;
        };

        const onPause = () => {
            if (audio.ended || isTransitioningRef.current) return;
            setIsPlaying(false);
            isPlayingRef.current = false;
            if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
            stopKeepAlive();
        };

        const SURAH_RECOVERY_BACKOFF_MS = [700, 1400, 2200, 3200];
        const recoverSurahStream = (sp, resumeSec) => {
            if (!sp || !userIntendedPlayingRef.current) return false;
            const attempt = sp.recoveryAttempts || 0;
            sp.recoveryAttempts = attempt + 1;
            const safeSec = Math.max(0, Number(resumeSec) || 0);
            sp.pendingSeek = safeSec > 0 ? safeSec : null;
            sp.pendingSeekRetries = 0;
            sp.mediaLoaded = false;
            sp.lastKnownTime = safeSec;
            sp.recoveryTargetTime = safeSec;
            // Only suppress reset-to-start guard if intentionally seeking near 0;
            // keep it armed for mid-surah recovery so a clamped 0:00 stream can NEVER slip through!
            if (safeSec <= 2) {
                sp.intentionalSeekUntil = Date.now() + 2500;
            } else {
                sp.intentionalSeekUntil = 0;
            }

            clearTimeout(surahRecoveryTimerRef.current);
            clearTimeout(muteSafetyTimerRef.current);
            if (safeSec > 0) {
                audio.muted = true;
                muteSafetyTimerRef.current = setTimeout(() => { audio.muted = false; }, 3000);
            }
            const delay = SURAH_RECOVERY_BACKOFF_MS[attempt] || 3000;
            isTransitioningRef.current = true;
            surahRecoveryTimerRef.current = setTimeout(() => {
                surahRecoveryTimerRef.current = null;
                if (surahPlaybackRef.current !== sp || !userIntendedPlayingRef.current) {
                    audio.muted = false;
                    isTransitioningRef.current = false;
                    return;
                }
                try {
                    const rate = playbackRateRef.current || 1;
                    audio.src = sp.audioUrl;
                    audio.load();
                    audio.playbackRate = rate;
                    const token = ++playTokenRef.current;
                    audio.play().then(() => {
                        if (token !== playTokenRef.current) return;
                        isTransitioningRef.current = false;
                    }).catch((err) => {
                        if (token !== playTokenRef.current) return;
                        isTransitioningRef.current = false;
                        audio.muted = false;
                        if (err?.name !== 'AbortError') {
                            console.warn('[SurahAudio] Stream recovery play failed:', err);
                        }
                    });
                } catch (_) {
                    isTransitioningRef.current = false;
                    audio.muted = false;
                }
            }, delay);
            return true;
        };
        recoverSurahStreamRef.current = recoverSurahStream;

        const handleTrackEnded = () => {
            const now = Date.now();
            if (now - lastTransitionTimeRef.current < 500) return;
            lastTransitionTimeRef.current = now;
            isTransitioningRef.current = true;

            try {
                if (isSleepTimerExpired(sleepEndsAtRef.current)) {
                    triggerSleepExpiry();
                    return;
                }

                const sp = surahPlaybackRef.current;
                const hr = hifzRangeRef.current;
                const repMode = repeatModeRef.current;

                if (sp) {
                    // Ignore stray `ended` fired while metadata/media is still loading or mid-seek
                    // (e.g. reciter switch on WebKit/iOS — must NEVER skip to the next surah!).
                    if (sp.waitingForMeta || !sp.mediaLoaded || sp.pendingSeek != null) {
                        isTransitioningRef.current = false;
                        return;
                    }
                    // Guard against premature `ended` caused by dropped/truncated HTTP Range streams
                    // on mobile background / lockscreen (e.g. Kehf stopping at Ayah 35 and jumping to Ayah 1!)
                    if (isPrematureSurahEnded({
                        currentTime: audio.currentTime,
                        lastKnownTime: sp.lastKnownTime,
                        currentAyahNum: sp.currentAyahNum,
                        segments: sp.segments,
                        audioDuration: audio.duration
                    })) {
                        const resumeSec = computeSurahResumeSec(sp);
                        const curAyahObj = sp.ayahs?.find(a => Number(a.numberInSurah) === sp.currentAyahNum) || audio.__activeAyah;
                        if (userIntendedPlayingRef.current && (sp.recoveryAttempts || 0) < 4 && (navigator.onLine || offlineManifestRef.current?.[sp.surahNumber])) {
                            recoverSurahStream(sp, resumeSec);
                            return;
                        }
                        if (userIntendedPlayingRef.current && curAyahObj && navigator.onLine) {
                            surahPlaybackRef.current = null;
                            playAyahRef.current?.(curAyahObj, {
                                forcePlay: true,
                                automatic: true,
                                isAdvance: true,
                                forcePerAyah: true,
                                isRetry: true
                            });
                            return;
                        }
                    }

                    if (sleepTimerModeRef.current === 'end_of_surah') {
                        triggerSleepExpiry('Sure tamamlandı, uyku zamanlayıcısı oynatmayı durdurdu.');
                        return;
                    }
                    if (hr && hr.surahNumber === sp.surahNumber) {
                        if (hr.maxRepeats > 0 && hr.currentPass >= hr.maxRepeats) {
                            clearHifzRange();
                            pauseForTimerOrHifz(`Hıfz tekrarı tamamlandı (${hr.maxRepeats} tur) ✓`);
                            return;
                        }
                        const updated = { ...hr, currentPass: hr.currentPass + 1 };
                        hifzRangeRef.current = updated;
                        setHifzRangeState(updated);
                        const startSeg = findSegmentByAyahNum(sp.segments, hr.startAyah);
                        sp.currentAyahNum = hr.startAyah;
                        sp.intentionalSeekUntil = Date.now() + 2000;
                        sp.lastKnownTime = startSeg ? startSeg.from : 0;
                        audio.currentTime = startSeg ? startSeg.from : 0;
                        const startObj = sp.ayahs?.find(a => Number(a.numberInSurah) === hr.startAyah);
                        if (startObj) {
                            audio.__activeAyah = startObj;
                            audio.__fallbackUrl = getPrimaryAudioUrl(startObj, sp.reciterId) || (sp.reciterId === 7 ? (startObj.audio || '') : '');
                            audio.__usedFallback = false;
                            setActiveAyah(startObj);
                            updateMediaMetadata(startObj, { throttled: true });
                        }
                        audio.play().catch(() => { isTransitioningRef.current = false; });
                        return;
                    }
                    if (repMode === 'one') {
                        const seg = findSegmentByAyahNum(sp.segments, sp.currentAyahNum);
                        sp.intentionalSeekUntil = Date.now() + 2000;
                        sp.lastKnownTime = seg ? seg.from : 0;
                        audio.currentTime = seg ? seg.from : 0;
                        audio.play().catch(() => { isTransitioningRef.current = false; });
                        return;
                    }
                    if (repMode === 'all') {
                        sp.intentionalSeekUntil = Date.now() + 2000;
                        sp.lastKnownTime = 0;
                        audio.currentTime = 0;
                        sp.currentAyahNum = 1;
                        const firstAyah = sp.ayahs?.[0];
                        if (firstAyah) {
                            audio.__activeAyah = firstAyah;
                            audio.__fallbackUrl = getPrimaryAudioUrl(firstAyah, sp.reciterId) || (sp.reciterId === 7 ? (firstAyah.audio || '') : '');
                            audio.__usedFallback = false;
                            setActiveAyah(firstAyah);
                            updateMediaMetadata(firstAyah);
                        }
                        audio.play().catch(() => { isTransitioningRef.current = false; });
                        return;
                    }
                    playNextRef.current?.({ automatic: true, surahEnded: true });
                    return;
                }

                if (repMode === 'one' && !hr) {
                    playAyahRef.current?.(audioRef.current.__activeAyah, { forcePlay: true, automatic: true });
                } else {
                    playNextRef.current?.({ automatic: true });
                }
            } catch (e) {
                isTransitioningRef.current = false;
                console.error('onEnded error:', e);
            }
        };
        handleTrackEndedRef.current = handleTrackEnded;

        const onTimeUpdate = () => {
            // Wall-clock sleep timer expiry check — fires smoothly even on locked mobile screens!
            if (isSleepTimerExpired(sleepEndsAtRef.current)) {
                triggerSleepExpiry();
                return;
            }

            const sp = surahPlaybackRef.current;
            if (!sp || !sp.segments || sp.segments.length === 0) return;
            if (!sp.mediaLoaded || sp.pendingSeek != null || sp.waitingForMeta || audio.seeking) return;

            const t = audio.currentTime;
            const segs = sp.segments;

            // Guard against silent OS / buffer reset back to ~0s (Ayah 1) mid-surah!
            if (isUnexpectedResetToStart({
                currentTime: t,
                lastKnownTime: sp.lastKnownTime,
                currentAyahNum: sp.currentAyahNum,
                segments: segs,
                audioDuration: audio.duration,
                intentionalSeekUntil: sp.intentionalSeekUntil
            })) {
                const resumeSec = computeSurahResumeSec(sp);
                if (resumeSec > 2) {
                    sp.intentionalSeekUntil = Date.now() + 2000;
                    try {
                        audio.currentTime = resumeSec;
                    } catch (_) {
                        if (userIntendedPlayingRef.current && (sp.recoveryAttempts || 0) < 4) {
                            recoverSurahStream(sp, resumeSec);
                        }
                    }
                    updateMediaPositionState(audio);
                    return;
                }
            }

            if (Number.isFinite(t) && t > 0) {
                // Once playback is past 5s, disarm any prior start-of-surah intentionalSeekUntil
                // so a sudden OS reset back to 0s is ALWAYS caught immediately!
                if (t > 5 && sp.intentionalSeekUntil) {
                    sp.intentionalSeekUntil = 0;
                }
                if (sp.recoveryTargetTime != null && t >= sp.recoveryTargetTime + 1.5) {
                    sp.recoveryAttempts = 0;
                    sp.recoveryTargetTime = null;
                }
                sp.lastKnownTime = t;
            }

            const hr = hifzRangeRef.current;
            if (hr && hr.surahNumber === sp.surahNumber) {
                const endSeg = findSegmentByAyahNum(segs, hr.endAyah);
                if (endSeg && endSeg.to > endSeg.from && t >= Math.max(endSeg.from + 0.15, endSeg.to - 0.06)) {
                    const now = Date.now();
                    if (now - lastHifzLoopTimeRef.current < 400) return;
                    lastHifzLoopTimeRef.current = now;
                    if (hr.maxRepeats > 0 && hr.currentPass >= hr.maxRepeats) {
                        clearHifzRange();
                        pauseForTimerOrHifz(`Hıfz tekrarı tamamlandı (${hr.maxRepeats} tur) ✓`);
                        return;
                    }
                    const updated = { ...hr, currentPass: hr.currentPass + 1 };
                    hifzRangeRef.current = updated;
                    setHifzRangeState(updated);
                    const startSeg = findSegmentByAyahNum(segs, hr.startAyah);
                    sp.currentAyahNum = hr.startAyah;
                    sp.intentionalSeekUntil = Date.now() + 2000;
                    sp.lastKnownTime = startSeg ? startSeg.from : 0;
                    audio.currentTime = startSeg ? startSeg.from : 0;
                    const startObj = sp.ayahs?.find(a => Number(a.numberInSurah) === hr.startAyah);
                    if (startObj) {
                        audio.__activeAyah = startObj;
                        audio.__fallbackUrl = getPrimaryAudioUrl(startObj, sp.reciterId) || (sp.reciterId === 7 ? (startObj.audio || '') : '');
                        audio.__usedFallback = false;
                        setActiveAyah(startObj);
                        updateMediaMetadata(startObj, { throttled: true });
                    }
                    updateMediaPositionState(audio);
                    return;
                }
            }

            if (repeatModeRef.current === 'one' && !hr) {
                const curSeg = findSegmentByAyahNum(segs, sp.currentAyahNum);
                if (curSeg && curSeg.to > curSeg.from && t >= Math.max(curSeg.from + 0.15, curSeg.to - 0.06)) {
                    const curAyah = sp.ayahs?.find(a => Number(a.numberInSurah) === sp.currentAyahNum) || audio.__activeAyah;
                    if (navigator.onLine && curAyah) {
                        playAyahRef.current?.(curAyah, { forcePlay: true, automatic: true, forcePerAyah: true });
                    } else {
                        audio.currentTime = curSeg.from;
                    }
                    updateMediaPositionState(audio);
                }
                return;
            }

            let matched = null;
            const curIdx = sp.currentAyahNum - 1;
            if (curIdx >= 0 && curIdx < segs.length && segs[curIdx].ayahNum === sp.currentAyahNum) {
                const cur = segs[curIdx];
                if (t >= cur.from && t < cur.to) matched = cur;
                else if (curIdx + 1 < segs.length) {
                    const next = segs[curIdx + 1];
                    if (t >= next.from && t < next.to) matched = next;
                }
            }
            if (!matched) {
                let lo = 0, hi = segs.length - 1;
                while (lo <= hi) {
                    const mid = (lo + hi) >> 1;
                    if (t < segs[mid].from) hi = mid - 1;
                    else if (t >= segs[mid].to) lo = mid + 1;
                    else { matched = segs[mid]; break; }
                }
                if (!matched) matched = hi >= 0 ? segs[hi] : segs[0];
            }

            if (matched && matched.ayahNum !== sp.currentAyahNum) {
                sp.currentAyahNum = matched.ayahNum;
                recordActivityRef.current?.({ ayahsDelta: 1 });
                const nextAyahObj = sp.ayahs?.find(a => Number(a.numberInSurah) === matched.ayahNum);
                if (nextAyahObj) {
                    audio.__activeAyah = nextAyahObj;
                    // Keep fallback URL synchronized to the CURRENT ayah so mid-surah errors NEVER revert to Ayah 1!
                    audio.__fallbackUrl = getPrimaryAudioUrl(nextAyahObj, sp.reciterId) || (sp.reciterId === 7 ? (nextAyahObj.audio || '') : '');
                    audio.__usedFallback = false;
                    setActiveAyah(nextAyahObj);
                    updateMediaMetadata(nextAyahObj, { throttled: true });
                } else {
                    const synthAyah = {
                        surahNumber: sp.surahNumber,
                        surahName: getSurahNameTR(sp.surahNumber),
                        numberInSurah: matched.ayahNum
                    };
                    audio.__fallbackUrl = getPrimaryAudioUrl(synthAyah, sp.reciterId);
                    audio.__usedFallback = false;
                    updateMediaMetadata(synthAyah, { throttled: true });
                }
            }
        };
        syncSurahAyahRef.current = onTimeUpdate;

        const MAX_AUDIO_RETRIES = 5;
        const RETRY_BACKOFF_MS = [1000, 1500, 2000, 2500, 3000];

        const onError = (e) => {
            const error = e.target.error;
            if (!error || error.code === 1) return;

            if (surahPlaybackRef.current) {
                const sp = surahPlaybackRef.current;
                const curAyahObj = sp.ayahs?.find(a => Number(a.numberInSurah) === sp.currentAyahNum) || audio.__activeAyah;
                const resumeSec = computeSurahResumeSec(sp);

                // First try recovering the continuous surah stream right at the exact current position
                // (e.g. Kehf Ayah 35 after a 3-5 min mobile lockscreen HTTP Range drop!)
                if (
                    userIntendedPlayingRef.current
                    && (sp.mediaLoaded || sp.recoveryTargetTime > 0)
                    && resumeSec > 1
                    && (sp.recoveryAttempts || 0) < 3
                    && (navigator.onLine || offlineManifestRef.current?.[sp.surahNumber])
                ) {
                    recoverSurahStream(sp, resumeSec);
                    return;
                }

                // Exhausted continuous retries or stream failed before load -> fall back to CURRENT ayah (NEVER stale Ayah 1!)
                clearTimeout(surahRecoveryTimerRef.current);
                surahRecoveryTimerRef.current = null;
                surahPlaybackRef.current = null;
                audio.loop = (!hifzRangeRef.current && repeatModeRef.current === 'one');
                audio.muted = false;
                clearTimeout(muteSafetyTimerRef.current);
                if (curAyahObj) {
                    audio.__activeAyah = curAyahObj;
                    audio.__fallbackUrl = getPrimaryAudioUrl(curAyahObj, sp.reciterId) || (sp.reciterId === 7 ? (curAyahObj.audio || '') : '');
                    audio.__usedFallback = false;
                }
                if (userIntendedPlayingRef.current) startKeepAlive();
            }

            if (audio.__fallbackUrl && !audio.__usedFallback && audio.src !== audio.__fallbackUrl) {
                const currentRate = audio.playbackRate || 1;
                audio.__usedFallback = true;
                isTransitioningRef.current = true;
                audio.src = audio.__fallbackUrl;
                audio.playbackRate = currentRate;
                if (userIntendedPlayingRef.current) {
                    audio.play().catch(() => { isTransitioningRef.current = false; });
                }
                return;
            }

            if (error.code === error.MEDIA_ERR_NETWORK || error.code === error.MEDIA_ERR_SRC_NOT_SUPPORTED) {
                if (!userIntendedPlayingRef.current) return;
                // Offline & uncached: stop cleanly with 0 network retries!
                if (!navigator.onLine) {
                    retryCountRef.current = 0;
                    pauseForTimerOrHifz('Bu ses çevrimdışı için indirilmemiş. İnternet bağlantınızı kontrol edin.', { tone: 'warn', duration: 6000 });
                    return;
                }
                if (retryCountRef.current < MAX_AUDIO_RETRIES && audio.__activeAyah) {
                    const attemptIdx = retryCountRef.current;
                    retryCountRef.current++;
                    const delay = RETRY_BACKOFF_MS[attemptIdx] || 3000;
                    clearTimeout(errorRetryTimerRef.current);
                    errorRetryTimerRef.current = setTimeout(() => {
                        errorRetryTimerRef.current = null;
                        if (audio.__activeAyah && userIntendedPlayingRef.current) {
                            playAyahRef.current?.(audio.__activeAyah, {
                                forcePlay: true,
                                automatic: true,
                                isAdvance: true,
                                forcePerAyah: true,
                                isRetry: true
                            });
                        }
                    }, delay);
                } else {
                    retryCountRef.current = 0;
                    pauseForTimerOrHifz('Ses dosyası yüklenemedi. İnternet bağlantınızı kontrol edin.', { tone: 'warn', duration: 6000 });
                }
            }
        };

        const onLoadStart = () => {
            clearTimeout(errorRetryTimerRef.current);
            errorRetryTimerRef.current = null;
        };
        const applyPendingSeekIfReady = () => {
            const sp = surahPlaybackRef.current;
            if (sp && audio.readyState >= 1) {
                const srcMatches = !audio.currentSrc || audio.currentSrc === sp.audioUrl || audio.src === sp.audioUrl;
                if (srcMatches) sp.mediaLoaded = true;
            }
            if (sp && sp.mediaLoaded && sp.pendingSeek != null && audio.readyState >= 1) {
                const target = sp.pendingSeek;
                try { audio.currentTime = target; } catch (_) {}
                // Only clear pendingSeek once the media pipeline actually accepted the seek
                // (or is actively seeking toward it); if the browser clamped it back to ~0 before
                // byte-ranges arrived, keep it armed for `canplay`!
                if (audio.seeking || Math.abs((audio.currentTime || 0) - target) <= 2) {
                    sp.pendingSeek = null;
                    sp.pendingSeekRetries = 0;
                } else if (audio.readyState >= 3) {
                    sp.pendingSeekRetries = (sp.pendingSeekRetries || 0) + 1;
                    if (sp.pendingSeekRetries >= 3 && target > 2) {
                        // Stream is genuinely non-seekable -> fall back to per-ayah CURRENT ayah (NEVER Ayah 1!)
                        const curAyahObj = sp.ayahs?.find(a => Number(a.numberInSurah) === sp.currentAyahNum) || audio.__activeAyah;
                        sp.pendingSeek = null;
                        if (curAyahObj && userIntendedPlayingRef.current) {
                            surahPlaybackRef.current = null;
                            audio.muted = false;
                            clearTimeout(muteSafetyTimerRef.current);
                            playAyahRef.current?.(curAyahObj, {
                                forcePlay: true,
                                automatic: true,
                                isAdvance: true,
                                forcePerAyah: true,
                                isRetry: true
                            });
                            return;
                        }
                    }
                }
            } else if (audio.muted && !(sp && (sp.waitingForMeta || sp.pendingSeek != null))) {
                audio.muted = false;
                clearTimeout(muteSafetyTimerRef.current);
            }
            updateMediaPositionState(audio);
        };
        const onSeeked = () => {
            if (audio.muted && !(surahPlaybackRef.current?.waitingForMeta)) {
                audio.muted = false;
                clearTimeout(muteSafetyTimerRef.current);
            }
            updateMediaPositionState(audio);
        };
        const onRateChange = () => { updateMediaPositionState(audio); };

        audio.addEventListener('play', onPlay);
        audio.addEventListener('playing', onPlaying);
        audio.addEventListener('pause', onPause);
        audio.addEventListener('ended', handleTrackEnded);
        audio.addEventListener('timeupdate', onTimeUpdate);
        audio.addEventListener('error', onError);
        audio.addEventListener('loadstart', onLoadStart);
        audio.addEventListener('loadedmetadata', applyPendingSeekIfReady);
        audio.addEventListener('canplay', applyPendingSeekIfReady);
        audio.addEventListener('ratechange', onRateChange);
        audio.addEventListener('seeked', onSeeked);

        if ('mediaSession' in navigator) {
            const safeSetHandler = (action, handler) => {
                try { navigator.mediaSession.setActionHandler(action, handler); } catch (_) {}
            };
            safeSetHandler('play', () => {
                if (!audio.__activeAyah || !audio.getAttribute('src')) return;
                userIntendedPlayingRef.current = true;
                restoreIfResetToStart(audio);
                startKeepAlive();
                audio.play().catch(() => {});
            });
            safeSetHandler('pause', () => {
                userIntendedPlayingRef.current = false;
                isTransitioningRef.current = false;
                stopKeepAlive();
                audio.pause();
            });
            safeSetHandler('stop', () => closePlayerRef.current?.());
            safeSetHandler('previoustrack', () => playPrevRef.current?.());
            safeSetHandler('nexttrack', () => playNextRef.current?.());
            safeSetHandler('seekbackward', null);
            safeSetHandler('seekforward', null);
            safeSetHandler('seekto', (details) => {
                if (details.seekTime != null && Number.isFinite(audio.duration)) {
                    const target = Math.min(Math.max(details.seekTime, 0), audio.duration);
                    const sp = surahPlaybackRef.current;
                    if (sp) {
                        sp.intentionalSeekUntil = target <= 5 ? Date.now() + 2000 : 0;
                        sp.lastKnownTime = target;
                    }
                    audio.currentTime = target;
                    updateMediaPositionState(audio);
                }
            });
        }

        return () => {
            clearTimeout(errorRetryTimerRef.current);
            errorRetryTimerRef.current = null;
            clearTimeout(surahRecoveryTimerRef.current);
            surahRecoveryTimerRef.current = null;
            audio.removeEventListener('play', onPlay);
            audio.removeEventListener('playing', onPlaying);
            audio.removeEventListener('pause', onPause);
            audio.removeEventListener('ended', handleTrackEnded);
            audio.removeEventListener('timeupdate', onTimeUpdate);
            audio.removeEventListener('error', onError);
            audio.removeEventListener('loadstart', onLoadStart);
            audio.removeEventListener('loadedmetadata', applyPendingSeekIfReady);
            audio.removeEventListener('canplay', applyPendingSeekIfReady);
            audio.removeEventListener('ratechange', onRateChange);
            audio.removeEventListener('seeked', onSeeked);
        };
    }, [startKeepAlive, stopKeepAlive, getPrimaryAudioUrl, updateMediaPositionState, updateMediaMetadata, clearHifzRange, pauseForTimerOrHifz, triggerSleepExpiry]);

    // Visibility resume guard + Sleep Timer expiry catch-up
    // (Screen Wake Lock is managed globally across Schedule & Quran by src/lib/wakeLock.js)
    useEffect(() => {
        const onVisible = () => {
            if (document.visibilityState !== 'visible') return;
            if (isSleepTimerExpired(sleepEndsAtRef.current)) {
                triggerSleepExpiry();
                return;
            }
            const audio = audioRef.current;
            if (!audio || !userIntendedPlayingRef.current || !audio.getAttribute('src')) return;
            const sp = surahPlaybackRef.current;
            // If mobile OS reclaimed/reset the <audio> pipeline to ~0s while backgrounded,
            // restore our authoritative timestamp BEFORE resuming so playback never snaps back to Ayah 1!
            if (sp && isUnexpectedResetToStart({
                currentTime: audio.currentTime,
                lastKnownTime: sp.lastKnownTime,
                currentAyahNum: sp.currentAyahNum,
                segments: sp.segments,
                audioDuration: audio.duration,
                intentionalSeekUntil: sp.intentionalSeekUntil
            })) {
                const resumeSec = computeSurahResumeSec(sp);
                if (resumeSec > 2) {
                    sp.intentionalSeekUntil = Date.now() + 2500;
                    if (audio.readyState >= 1) {
                        try { audio.currentTime = resumeSec; } catch (_) {}
                        if (audio.paused) audio.play().catch(() => {});
                    } else {
                        recoverSurahStreamRef.current?.(sp, resumeSec);
                    }
                    updateMediaPositionState(audio);
                    return;
                }
            }
            if (sp && audio.error) {
                const resumeSec = computeSurahResumeSec(sp);
                if (resumeSec > 1 && (sp.recoveryAttempts || 0) < 4) {
                    recoverSurahStreamRef.current?.(sp, resumeSec);
                    return;
                }
            }
            if (audio.ended) {
                startKeepAlive();
                handleTrackEndedRef.current?.();
            } else if (audio.paused) {
                startKeepAlive();
                audio.play().catch(() => {});
            } else {
                syncSurahAyahRef.current?.();
                if (audio.__activeAyah) updateMediaMetadata(audio.__activeAyah);
            }
        };
        document.addEventListener('visibilitychange', onVisible);
        return () => document.removeEventListener('visibilitychange', onVisible);
    }, [startKeepAlive, updateMediaMetadata, triggerSleepExpiry]);

    // Gentle 12.5s background metadata sync + foreground <16ms ayah-boundary precision handoff
    useEffect(() => {
        if (!isPlaying || (repeatMode === 'one' && !hifzRange)) return;
        const audio = audioRef.current;
        if (!audio) return;

        // Frame-accurate ayah transition timer in foreground so switching Ayah N -> Ayah N+1
        // happens within <16ms instead of waiting up to ~250ms for HTML5 audio.timeupdate!
        let boundaryTimer = null;
        let boundaryRaf = null;
        let disposed = false;

        const scheduleAyahBoundary = () => {
            if (disposed || document.visibilityState !== 'visible') return;
            const sp = surahPlaybackRef.current;
            if (!sp || !sp.mediaLoaded || sp.pendingSeek != null || sp.waitingForMeta || !sp.segments?.length || audio.paused || audio.seeking) return;
            const curIdx = sp.segments.findIndex(s => s.ayahNum === sp.currentAyahNum);
            const curSeg = curIdx >= 0 ? sp.segments[curIdx] : null;
            const nextSeg = (curIdx >= 0 && curIdx + 1 < sp.segments.length) ? sp.segments[curIdx + 1] : null;
            if (!curSeg || !nextSeg) return;
            const boundarySec = nextSeg.from;
            const remainingSec = boundarySec - audio.currentTime;
            if (remainingSec <= 0) {
                syncSurahAyahRef.current?.();
                boundaryTimer = setTimeout(scheduleAyahBoundary, 50);
                return;
            }
            const rate = audio.playbackRate || 1;
            const remainingMs = (remainingSec / rate) * 1000;
            if (remainingMs <= 220) {
                boundaryRaf = requestAnimationFrame(scheduleAyahBoundary);
            } else {
                boundaryTimer = setTimeout(scheduleAyahBoundary, Math.min(remainingMs - 140, 1500));
            }
        };

        const resetBoundary = () => {
            clearTimeout(boundaryTimer);
            cancelAnimationFrame(boundaryRaf);
            scheduleAyahBoundary();
        };

        scheduleAyahBoundary();
        audio.addEventListener('seeked', resetBoundary);
        audio.addEventListener('ratechange', resetBoundary);
        document.addEventListener('visibilitychange', resetBoundary);

        const id = setInterval(() => {
            const sp = surahPlaybackRef.current;
            if (!sp || audio.paused) return;
            syncSurahAyahRef.current?.();
            if (audio.__activeAyah) updateMediaMetadata(audio.__activeAyah, { throttled: true });
        }, 12500);

        return () => {
            disposed = true;
            clearInterval(id);
            clearTimeout(boundaryTimer);
            cancelAnimationFrame(boundaryRaf);
            audio.removeEventListener('seeked', resetBoundary);
            audio.removeEventListener('ratechange', resetBoundary);
            document.removeEventListener('visibilitychange', resetBoundary);
        };
    }, [isPlaying, repeatMode, hifzRange, activeAyah, segmentsReadyVersion, updateMediaMetadata]);

    // PlaybackRate persistence across src changes
    useEffect(() => {
        const audio = audioRef.current;
        if (!audio) return;
        audio.playbackRate = playbackRate;
        const onLoaded = () => { audio.playbackRate = playbackRate; };
        audio.addEventListener('loadedmetadata', onLoaded);
        return () => audio.removeEventListener('loadedmetadata', onLoaded);
    }, [playbackRate]);

    // Background Per-Ayah Blob Prefetcher (memory-only Blob cache; never pollutes persistent offline CacheStorage)
    const prefetchAudio = useCallback(async (ayah) => {
        const audioUrl = getPrimaryAudioUrl(ayah);
        if (!audioUrl) return;
        if (blobCacheRef.current.has(audioUrl) || prefetchInFlightRef.current.has(audioUrl)) return;
        prefetchInFlightRef.current.add(audioUrl);
        try {
            let blob = null;
            if ('caches' in window) {
                try {
                    const cache = await caches.open(AUDIO_CACHE_NAME);
                    const cachedRes = await cache.match(audioUrl);
                    if (cachedRes && cachedRes.ok && cachedRes.type !== 'opaque') blob = await cachedRes.blob();
                } catch {}
            }
            if (!blob && navigator.onLine) {
                const res = await fetch(audioUrl, { mode: 'cors' });
                if (res.ok) blob = await res.blob();
            }
            if (blob && blob.size > 0 && !blobCacheRef.current.has(audioUrl)) {
                const blobUrl = URL.createObjectURL(blob);
                blobCacheRef.current.set(audioUrl, blobUrl);
                if (blobCacheRef.current.size > 15) {
                    const activeSrc = audioRef.current?.src;
                    for (const [oldKey, oldBlobUrl] of blobCacheRef.current.entries()) {
                        if (oldBlobUrl !== activeSrc) {
                            blobCacheRef.current.delete(oldKey);
                            try { URL.revokeObjectURL(oldBlobUrl); } catch (_) {}
                            break;
                        }
                    }
                }
            }
        } catch {}
        finally { prefetchInFlightRef.current.delete(audioUrl); }
    }, [getPrimaryAudioUrl]);
    prefetchAudioRef.current = prefetchAudio;

    useEffect(() => {
        if (!activeAyah) return;
        const ctx = playbackContextRef.current;
        // Continuous Surah MP3 mode plays a single file — skip wasteful per-ayah MP3 downloads & Blob churn!
        if (ctx === 'reader' && surahPlaybackRef.current && repeatMode !== 'one') return;

        prefetchAudio(activeAyah);
        // Repeat-One only loops the active ayah — skip prefetching nextTracks!
        if (repeatMode === 'one') return;

        const nextTracks = [];
        if (ctx === 'playlist' && playbackPlaylistRef.current) {
            const freshPl = resolveLivePlaylist(playbackPlaylistRef.current);
            const items = playbackQueueRef.current?.length > 0 ? playbackQueueRef.current : (freshPl?.items || []);
            const idx = items.findIndex(item => Number(item.number) === Number(activeAyah.number));
            if (idx !== -1) {
                for (let offset = 1; offset <= 3; offset++) if (idx + offset < items.length) nextTracks.push(items[idx + offset]);
                if (repeatMode === 'all' && idx >= items.length - 2 && items[0]) nextTracks.push(items[0]);
            }
        } else if (ctx === 'my_notes' && playbackQueueRef.current.length > 0) {
            const items = playbackQueueRef.current;
            const idx = items.findIndex(item => Number(item.number) === Number(activeAyah.number));
            if (idx !== -1) {
                for (let offset = 1; offset <= 3; offset++) if (idx + offset < items.length) nextTracks.push(items[idx + offset]);
                if (repeatMode === 'all' && idx >= items.length - 2 && items[0]) nextTracks.push(items[0]);
            }
        } else if (ctx === 'search' && detailedResults.length > 0) {
            const idx = detailedResults.findIndex(item => Number(item.number) === Number(activeAyah.number));
            if (idx !== -1) {
                for (let offset = 1; offset <= 3; offset++) if (idx + offset < detailedResults.length) nextTracks.push(detailedResults[idx + offset]);
            }
        } else if (ctx === 'reader' && ayahs && ayahs.length > 0) {
            const idx = ayahs.findIndex(item => Number(item.number) === Number(activeAyah.number));
            if (idx !== -1) {
                for (let offset = 1; offset <= 3; offset++) if (idx + offset < ayahs.length) nextTracks.push(ayahs[idx + offset]);
                if (idx >= ayahs.length - 3 && repeatMode === 'none' && nextSurahCacheRef.current?.ayahs?.length) {
                    nextTracks.push(nextSurahCacheRef.current.ayahs[0]);
                    if (nextSurahCacheRef.current.ayahs[1]) nextTracks.push(nextSurahCacheRef.current.ayahs[1]);
                } else if (repeatMode === 'all' && idx >= ayahs.length - 2 && ayahs[0]) {
                    nextTracks.push(ayahs[0]);
                }
            }
        }
        nextTracks.forEach(track => { if (track) prefetchAudio(track); });
    }, [activeAyah, ayahs, detailedResults, repeatMode, prefetchAudio, nextSurahCacheRef]);

    const playAyah = useCallback((ayah, options = {}) => {
        if (!ayah) return;
        const now = Date.now();
        if (!options.automatic && !options.isAdvance && now - lastClickTimeRef.current < 200) return;
        if (!options.automatic && !options.isAdvance) lastClickTimeRef.current = now;
        if (!options.isRetry) retryCountRef.current = 0;
        clearTimeout(errorRetryTimerRef.current);
        errorRetryTimerRef.current = null;
        clearTimeout(surahRecoveryTimerRef.current);
        surahRecoveryTimerRef.current = null;

        const audio = audioRef.current;
        const currentAyahId = audio.__activeAyah?.number;
        const isSameAyah = currentAyahId && Number(currentAyahId) === Number(ayah.number);
        const hasLoadedSrc = Boolean(audio.getAttribute('src'));

        // Determine if user clicked Play/Pause on the SAME context or switched to a DIFFERENT context
        let isSameContext = true;
        const isManualCardTrigger = !options.automatic && !options.isAdvance && !options.fromPlayer;
        const requestedCtx = isManualCardTrigger ? viewToPlaybackContext(options.context || viewMode) : playbackContextRef.current;
        const requestedPlaylistId = requestedCtx === 'playlist' ? (activePlaylist?.id ?? null) : null;
        if (isManualCardTrigger) {
            clearJumpScrollTimers?.();
            isSameContext = (playbackContextRef.current === requestedCtx)
                && (requestedCtx !== 'playlist' || String(playbackPlaylistRef.current?.id) === String(requestedPlaylistId));
        }

        if (isSameAyah && isSameContext && !options.forcePlay && hasLoadedSrc) {
            if (audio.paused) {
                const sp = surahPlaybackRef.current;
                if (sp && isUnexpectedResetToStart({
                    currentTime: audio.currentTime,
                    lastKnownTime: sp.lastKnownTime,
                    currentAyahNum: sp.currentAyahNum,
                    segments: sp.segments,
                    audioDuration: audio.duration,
                    intentionalSeekUntil: sp.intentionalSeekUntil
                })) {
                    const resumeSec = computeSurahResumeSec(sp);
                    if (resumeSec > 2 && audio.readyState >= 1) {
                        try { audio.currentTime = resumeSec; } catch (_) {}
                    }
                }
                const token = ++playTokenRef.current;
                userIntendedPlayingRef.current = true;
                isPlayingRef.current = true;
                setIsPlayerOpen(true);
                startKeepAlive();
                audio.play().catch(e => {
                    if (token !== playTokenRef.current) return;
                    if (e?.name !== 'AbortError') {
                        console.error('Play error:', e);
                        userIntendedPlayingRef.current = false;
                        isPlayingRef.current = false;
                        setIsPlaying(false);
                        stopKeepAlive();
                    }
                });
                if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
            } else {
                playTokenRef.current++;
                userIntendedPlayingRef.current = false;
                isTransitioningRef.current = false;
                isPlayingRef.current = false;
                stopKeepAlive();
                audio.pause();
                requestMobileHeaderHidden(false, { graceMs: 0 });
                if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
            }
            return;
        }

        if (isManualCardTrigger) {
            playbackContextRef.current = requestedCtx;
            playlistPlaybackRef.current = (requestedCtx === 'playlist');
            playbackPlaylistRef.current = (requestedCtx === 'playlist') ? activePlaylist : null;
            playbackQueueRef.current = Array.isArray(options.queue) ? options.queue : [];
            searchSessionRef.current = requestedCtx === 'search'
                ? {
                    term: currentSearchTerm,
                    matches: rawMatches || [],
                    loaded: new Map([...detailedResults, ayah].map(d => [Number(d.number), d]))
                }
                : null;
            setPlaybackSource({ context: requestedCtx, playlistId: requestedPlaylistId });
            // Clear Hıfz A-B range if starting playback outside Reader
            if (requestedCtx !== 'reader' && hifzRangeRef.current) clearHifzRange();
        } else if (options.context) {
            const explicitCtx = viewToPlaybackContext(options.context);
            playbackContextRef.current = explicitCtx;
            playlistPlaybackRef.current = (explicitCtx === 'playlist');
            if (explicitCtx !== 'playlist') playbackPlaylistRef.current = null;
            setPlaybackSource({
                context: explicitCtx,
                playlistId: explicitCtx === 'playlist' ? (playbackPlaylistRef.current?.id ?? null) : null
            });
        }

        const activeCtx = playbackContextRef.current;
        const isPlaylist = activeCtx === 'playlist' && !!playbackPlaylistRef.current;
        const isStandaloneCardMode = activeCtx === 'search' || activeCtx === 'my_notes';
        const surahNum = parseInt(ayah?.surahNumber || activeSurah?.number, 10);
        const ayahNum = parseInt(ayah?.numberInSurah, 10);

        if (hifzRangeRef.current) {
            const hr = hifzRangeRef.current;
            const outOfHifzBounds = hr.surahNumber !== surahNum
                || (isManualCardTrigger && (ayahNum < hr.startAyah || ayahNum > hr.endAyah));
            if (outOfHifzBounds) clearHifzRange();
        }

        const hasActiveHifz = !!(hifzRangeRef.current && hifzRangeRef.current.surahNumber === surahNum);
        const offlineEntry = offlineManifestRef.current?.[surahNum] || null;
        const isSurahDownloadedOffline = !!offlineEntry;
        const useOfflineContinuous = !navigator.onLine && isSurahDownloadedOffline;
        // Without timestamps the one long recording cannot be opened at a verse, so play verse by verse
        const timestampKey = `${reciterIdRef.current}_${surahNum}`;
        const timestampsDown = navigator.onLine
            && (timestampsDownUntilRef.current.get(timestampKey) || 0) > Date.now()
            && !surahAudioMetaMapRef.current.has(timestampKey);
        const canUseSurahMode = !options.forcePerAyah
            && (repeatMode !== 'one' || hasActiveHifz || useOfflineContinuous)
            && !isPlaylist
            && !isStandaloneCardMode
            && (navigator.onLine || isSurahDownloadedOffline)
            && !timestampsDown
            && surahNum >= 1 && surahNum <= 114
            && ayahNum >= 1;

        if (canUseSurahMode) {
            stopKeepAlive();
            // If offline and the surah was downloaded under another reciter, play the actually cached reciter seamlessly!
            const useCachedOfflineReciter = !navigator.onLine && offlineEntry && offlineEntry.reciterId !== reciterIdRef.current;
            const rId = useCachedOfflineReciter ? offlineEntry.reciterId : reciterIdRef.current;
            const meta = getBoundedMapEntry(surahAudioMetaMapRef.current, `${rId}_${surahNum}`) || null;
            const remoteSurahUrl = (useCachedOfflineReciter && offlineEntry.audioUrl)
                || meta?.audioUrl
                || (offlineEntry && offlineEntry.reciterId === rId && offlineEntry.audioUrl)
                || getSurahAudioUrl(surahNum, rId);
            const isReciterOfflineComplete = !!(offlineEntry && Number(offlineEntry.reciterId) === Number(rId));
            const prewarmedOfflineBlob = (isReciterOfflineComplete && offlineSurahBlobRef.current.url === remoteSurahUrl)
                ? offlineSurahBlobRef.current.blobUrl
                : null;
            const surahUrl = prewarmedOfflineBlob || remoteSurahUrl;
            const existingSp = surahPlaybackRef.current;
            const isSameSurahLoaded = existingSp && existingSp.surahNumber === surahNum && existingSp.reciterId === rId && audio.src === surahUrl;

            let surahAyahsSnapshot = existingSp?.surahNumber === surahNum ? existingSp.ayahs : null;
            if (!surahAyahsSnapshot || surahAyahsSnapshot.length <= 1) {
                if (ayahs && ayahs.length > 0 && Number(ayahs[0]?.surahNumber) === surahNum) surahAyahsSnapshot = ayahs;
                else if (nextSurahCacheRef.current?.surah?.number === surahNum) surahAyahsSnapshot = nextSurahCacheRef.current.ayahs;
                else surahAyahsSnapshot = [ayah];
            }

            const targetSeg = findSegmentByAyahNum(meta?.segments, ayahNum);
            const startSec = ayahNum === 1 ? 0 : (targetSeg ? targetSeg.from : null);

            audio.__activeAyah = ayah;
            audio.__fallbackUrl = getPrimaryAudioUrl(ayah, rId) || (rId === 7 ? (ayah.audio || '') : '');
            audio.__usedFallback = false;
            audio.loop = (isReciterOfflineComplete && !hasActiveHifz && repeatMode === 'all' && sleepTimerModeRef.current !== 'end_of_surah');

            if (isSameSurahLoaded && startSec !== null) {
                existingSp.currentAyahNum = ayahNum;
                existingSp.ayahs = surahAyahsSnapshot;
                existingSp.segments = meta?.segments || existingSp.segments;
                existingSp.pendingSeek = null;
                existingSp.waitingForMeta = false;
                existingSp.lastKnownTime = startSec;
                existingSp.recoveryAttempts = 0;
                existingSp.recoveryTargetTime = null;
                existingSp.intentionalSeekUntil = startSec <= 5 ? Date.now() + 2000 : 0;
                audio.muted = false;
                clearTimeout(muteSafetyTimerRef.current);
                audio.currentTime = startSec;
                audio.playbackRate = playbackRate;
                userIntendedPlayingRef.current = true;
                isPlayingRef.current = true;
                setIsPlayerOpen(true);
                if (audio.paused) {
                    const token = ++playTokenRef.current;
                    audio.play().catch(e => {
                        if (token !== playTokenRef.current) return;
                        if (e?.name !== 'AbortError') {
                            console.error('Play error:', e);
                            userIntendedPlayingRef.current = false;
                            isPlayingRef.current = false;
                            setIsPlaying(false);
                        }
                    });
                }
                if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
                updateMediaMetadata(ayah);
                updateMediaPositionState(audio);
                if (!options.onlyAudio) setActiveAyah(ayah);
                return;
            }

            const sameUrlAlreadyReady = audio.src === surahUrl && audio.readyState >= 1;
            const needsDeferredSeek = ((startSec !== null && startSec > 0) && !sameUrlAlreadyReady)
                || (ayahNum > 1 && startSec === null);
            const spState = {
                reciterId: rId,
                surahNumber: surahNum,
                audioUrl: surahUrl,
                segments: meta?.segments || null,
                ayahs: surahAyahsSnapshot,
                currentAyahNum: ayahNum,
                mediaLoaded: sameUrlAlreadyReady,
                pendingSeek: (startSec !== null && startSec > 0 && !sameUrlAlreadyReady) ? startSec : null,
                waitingForMeta: (ayahNum > 1 && startSec === null),
                lastKnownTime: startSec || 0,
                recoveryAttempts: 0,
                recoveryTargetTime: null,
                intentionalSeekUntil: (startSec || 0) <= 5 ? Date.now() + 2500 : 0
            };
            surahPlaybackRef.current = spState;

            isTransitioningRef.current = true;
            clearTimeout(muteSafetyTimerRef.current);
            if (needsDeferredSeek) {
                // Stay silent until the right verse is reached: the start of the surah must never be heard instead.
                // If its place is still unknown after 2.5 s, that single verse's own recording is played.
                audio.muted = true;
                muteSafetyTimerRef.current = setTimeout(() => {
                    if (surahPlaybackRef.current !== spState) return;
                    if (spState.waitingForMeta && navigator.onLine) {
                        spState.waitingForMeta = false;
                        timestampsDownUntilRef.current.set(`${rId}_${surahNum}`, Date.now() + 15000);
                        if (userIntendedPlayingRef.current) {
                            playAyahRef.current?.(ayah, { ...options, forcePlay: true, forcePerAyah: true, automatic: true, isAdvance: true });
                        } else {
                            audio.muted = false;
                        }
                        return;
                    }
                    muteSafetyTimerRef.current = setTimeout(() => { audio.muted = false; }, 6000);
                }, 2500);
            } else {
                audio.muted = false;
            }

            if (audio.src !== surahUrl) {
                audio.src = surahUrl;
            } else if (startSec !== null && sameUrlAlreadyReady) {
                // Seek immediately on already-loaded <audio> so audio is NEVER stuck muted waiting for loadedmetadata!
                try { audio.currentTime = startSec; } catch (_) {}
            } else if (startSec === 0) {
                try { audio.currentTime = 0; } catch (_) {}
            }
            audio.playbackRate = playbackRate;

            const token = ++playTokenRef.current;
            userIntendedPlayingRef.current = true;
            isPlayingRef.current = true;
            setIsPlayerOpen(true);
            audio.play().then(() => {
                if (token !== playTokenRef.current) return;
                isTransitioningRef.current = false;
            }).catch(e => {
                if (token !== playTokenRef.current) return;
                isTransitioningRef.current = false;
                audio.muted = false;
                clearTimeout(muteSafetyTimerRef.current);
                if (e?.name !== 'AbortError') {
                    console.error('Surah play error:', e);
                    userIntendedPlayingRef.current = false;
                    isPlayingRef.current = false;
                    setIsPlaying(false);
                }
            });
            if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
            updateMediaMetadata(ayah);
            if (!options.onlyAudio) setActiveAyah(ayah);

            if (!meta?.segments) {
                fetchSurahAudioMeta(surahNum, rId).then((loadedMeta) => {
                    if (surahPlaybackRef.current !== spState) return;
                    if (loadedMeta && loadedMeta.segments) {
                        spState.segments = loadedMeta.segments;
                        const authoritativeUrl = loadedMeta.audioUrl;
                        const isBlobLocal = typeof spState.audioUrl === 'string' && spState.audioUrl.startsWith('blob:');
                        if (authoritativeUrl && authoritativeUrl !== spState.audioUrl && !isBlobLocal) {
                            const seg = findSegmentByAyahNum(loadedMeta.segments, spState.currentAyahNum || ayahNum);
                            spState.audioUrl = authoritativeUrl;
                            spState.mediaLoaded = false;
                            spState.waitingForMeta = false;
                            spState.pendingSeek = (seg && seg.from > 0) ? seg.from : null;
                            spState.lastKnownTime = seg ? seg.from : 0;
                            isTransitioningRef.current = true;
                            audio.src = authoritativeUrl;
                            audio.playbackRate = playbackRateRef.current || 1;
                            if (userIntendedPlayingRef.current) {
                                const handoffToken = ++playTokenRef.current;
                                audio.play().then(() => {
                                    if (handoffToken === playTokenRef.current) isTransitioningRef.current = false;
                                }).catch(() => {
                                    if (handoffToken === playTokenRef.current) isTransitioningRef.current = false;
                                });
                            } else {
                                isTransitioningRef.current = false;
                            }
                            setSegmentsReadyVersion(v => v + 1);
                            return;
                        }
                        setSegmentsReadyVersion(v => v + 1);
                        if (spState.waitingForMeta) {
                            spState.waitingForMeta = false;
                            const seg = findSegmentByAyahNum(loadedMeta.segments, ayahNum);
                            if (seg) {
                                if (spState.mediaLoaded && audio.readyState >= 1) {
                                    try { audio.currentTime = seg.from; } catch (_) {}
                                    audio.muted = false;
                                    clearTimeout(muteSafetyTimerRef.current);
                                } else {
                                    spState.pendingSeek = seg.from;
                                }
                            } else {
                                audio.muted = false;
                                clearTimeout(muteSafetyTimerRef.current);
                            }
                        }
                    } else if (spState.waitingForMeta) {
                        spState.waitingForMeta = false;
                        audio.muted = false;
                        clearTimeout(muteSafetyTimerRef.current);
                        if (userIntendedPlayingRef.current) {
                            playAyahRef.current?.(ayah, { ...options, forcePlay: true, forcePerAyah: true, automatic: true, isAdvance: true });
                        }
                    } else if (navigator.onLine && userIntendedPlayingRef.current && (audio.currentTime || 0) < 4) {
                        // No timestamps at all: verse-by-verse keeps the shown verse and the heard verse the same
                        playAyahRef.current?.(ayah, { ...options, forcePlay: true, forcePerAyah: true, automatic: true, isAdvance: true });
                    }
                });
            }
            return;
        }

        // Per-Ayah Mode
        surahPlaybackRef.current = null;
        audio.loop = (!hasActiveHifz && repeatMode === 'one');
        audio.muted = false;
        clearTimeout(muteSafetyTimerRef.current);

        const activeReciterId = reciterIdRef.current;
        const primaryUrl = getPrimaryAudioUrl(ayah, activeReciterId);
        const cachedBlobUrl = primaryUrl ? blobCacheRef.current.get(primaryUrl) : null;
        const reciterSafeFallback = activeReciterId === 7 ? (ayah.audio || '') : '';
        const targetSrc = cachedBlobUrl || primaryUrl || reciterSafeFallback || '';

        isTransitioningRef.current = true;
        audio.__activeAyah = ayah;
        audio.__primaryUrl = primaryUrl;
        audio.__fallbackUrl = reciterSafeFallback;
        audio.__usedFallback = false;

        if (audio.src !== targetSrc) audio.src = targetSrc;
        else if (options.forcePlay) audio.currentTime = 0;
        audio.playbackRate = playbackRate;

        if (targetSrc) {
            const token = ++playTokenRef.current;
            userIntendedPlayingRef.current = true;
            isPlayingRef.current = true;
            setIsPlayerOpen(true);
            startKeepAlive();
            audio.play().then(() => {
                if (token !== playTokenRef.current) return;
                isTransitioningRef.current = false;
            }).catch(e => {
                if (token !== playTokenRef.current) return;
                isTransitioningRef.current = false;
                if (e?.name !== 'AbortError') {
                    console.error('Play error:', e);
                    userIntendedPlayingRef.current = false;
                    isPlayingRef.current = false;
                    setIsPlaying(false);
                    stopKeepAlive();
                }
            });
            if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'playing';
        } else {
            isTransitioningRef.current = false;
            userIntendedPlayingRef.current = false;
            setIsPlaying(false);
            isPlayingRef.current = false;
            stopKeepAlive();
            if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'none';
        }

        updateMediaMetadata(ayah);
        if (!options.onlyAudio) setActiveAyah(ayah);
    }, [viewMode, activePlaylist, activeSurah, ayahs, rawMatches, detailedResults, currentSearchTerm, repeatMode, playbackRate, startKeepAlive, stopKeepAlive, clearHifzRange, clearJumpScrollTimers, getSurahAudioUrl, getPrimaryAudioUrl, fetchSurahAudioMeta, updateMediaMetadata, updateMediaPositionState, nextSurahCacheRef]);
    playAyahRef.current = playAyah;

    const startHifzRange = useCallback((startAyah, endAyah, maxRepeats = 0, explicitSurahNum = null) => {
        const targetSurahNum = Number(explicitSurahNum)
            || ((isPlayerOpen && activeAyah?.surahNumber) ? activeAyah.surahNumber : (activeSurah?.number || activeAyah?.surahNumber));
        if (!targetSurahNum) return;
        const maxA = AYAH_COUNTS[targetSurahNum - 1] || 1;
        const s = Math.max(1, Math.min(maxA, parseInt(startAyah, 10) || 1));
        const e = Math.max(s, Math.min(maxA, parseInt(endAyah, 10) || s));
        setHifzRange({ surahNumber: targetSurahNum, startAyah: s, endAyah: e, maxRepeats });
        const surahTitle = getSurahNameTR(targetSurahNum);
        const rangeText = (s === 1 && e === maxA)
            ? `${surahTitle} Suresi`
            : (s === e ? `${surahTitle} ${s}. Ayet` : `${surahTitle} ${s}–${e}. Ayet`);
        showToast(`Hıfz modu: ${rangeText}${maxRepeats > 0 ? ` (${maxRepeats} tur)` : ' (∞)'}`);
        const targetAyah = ayahs.find(a => Number(a.surahNumber) === Number(targetSurahNum) && Number(a.numberInSurah) === s)
            || surahPlaybackRef.current?.ayahs?.find(a => Number(a.surahNumber) === Number(targetSurahNum) && Number(a.numberInSurah) === s);
        const playOptions = { forcePlay: true, automatic: true, isAdvance: true, context: 'reader' };
        if (targetAyah) {
            playAyahRef.current?.(targetAyah, playOptions);
        } else {
            // The reader shows another surah by now: load just the first verse of the range
            fetchAndPlaySingleAyahRef.current?.(toGlobalAyahNumber(targetSurahNum, s), playOptions);
        }
    }, [isPlayerOpen, activeAyah, activeSurah, ayahs, setHifzRange, showToast]);

    const fetchAndPlaySingleAyah = useCallback(async (ayahNumber, options = {}) => {
        if (fetchSingleAyahAbortRef.current) fetchSingleAyahAbortRef.current.abort();
        fetchSingleAyahAbortRef.current = new AbortController();
        const abortSignal = fetchSingleAyahAbortRef.current;

        try {
            const coords = globalAyahToCoords(ayahNumber);
            if (!coords) return;
            const { surahNumber, numberInSurah } = coords;
            // The device first, so it also works without internet
            const cached = await bigCache.get(`quran_surah_v1_${surahNumber}`);
            if (abortSignal.signal.aborted) return;
            const hit = cached?.ayahs?.find(a => Number(a.numberInSurah) === numberInSurah);
            if (hit) {
                playAyahRef.current?.(hit, options);
                return;
            }

            if (!navigator.onLine) {
                pauseForTimerOrHifz('Sıradaki ayet çevrimdışı için indirilmemiş.', { tone: 'warn', duration: 6000 });
                return;
            }
            const ayah = await fetchVerseText(surahNumber, numberInSurah, { signal: abortSignal.signal });
            if (abortSignal.signal.aborted) return;
            if (!ayah) throw new Error('Ayet bulunamadı');
            playAyahRef.current?.(ayah, options);
        } catch (e) {
            if (e?.name === 'AbortError' || abortSignal.signal.aborted) return;
            console.error('Failed to fetch ayah:', e);
            pauseForTimerOrHifz('Sıradaki ayet yüklenemedi. İnternet bağlantınızı kontrol edin.', { tone: 'warn', duration: 6000 });
        } finally {
            if (fetchSingleAyahAbortRef.current === abortSignal) fetchSingleAyahAbortRef.current = null;
        }
    }, [pauseForTimerOrHifz]);

    fetchAndPlaySingleAyahRef.current = fetchAndPlaySingleAyah;

    /** Goes on with the remembered search results after the user has left (or replaced) that search. */
    const playFromSearchSession = useCallback(async (direction, options = {}) => {
        const session = searchSessionRef.current;
        const currentNum = Number(audioRef.current?.__activeAyah?.number);
        const idx = session ? session.matches.findIndex(m => Number(m.number) === currentNum) : -1;
        let nextIdx = idx + direction;
        if (idx !== -1 && nextIdx >= session.matches.length && repeatModeRef.current === 'all') nextIdx = 0;
        if (idx === -1 || nextIdx < 0 || nextIdx >= session.matches.length) {
            if (direction > 0) pauseForTimerOrHifz('Arama sonuçları bitti.');
            return;
        }
        const match = session.matches[nextIdx];
        let next = session.loaded.get(Number(match.number));
        if (!next) {
            const token = playTokenRef.current;
            [next] = await fetchDetailsForMatches([match]);
            // Closed, or something else was started while we were waiting
            if (searchSessionRef.current !== session || token !== playTokenRef.current) return;
            if (!next) {
                pauseForTimerOrHifz('Sıradaki sonuç yüklenemedi. İnternet bağlantınızı kontrol edin.', { tone: 'warn', duration: 6000 });
                return;
            }
            session.loaded.set(Number(next.number), next);
        }
        playAyahRef.current?.(next, { forcePlay: true, automatic: !!options.automatic, isAdvance: true });
    }, [fetchDetailsForMatches, pauseForTimerOrHifz]);

    const playNext = useCallback((options = {}) => {
        const actualOptions = (options && typeof options.preventDefault === 'function') ? {} : options;
        const isAutomatic = actualOptions.automatic || false;
        const surahEnded = actualOptions.surahEnded || false;
        const activeCtx = playbackContextRef.current;
        const playingPlaylist = resolveLivePlaylist(playbackPlaylistRef.current);
        const isPlaylistMode = activeCtx === 'playlist' && !!playingPlaylist;
        const hr = hifzRangeRef.current;

        const sp = surahPlaybackRef.current;
        if (sp && activeCtx === 'reader' && !surahEnded && !sp.segments?.length) {
            // Timestamps not here (yet): go to the next VERSE, never to the next surah
            const nextNum = sp.currentAyahNum + 1;
            const hasHifz = hr && hr.surahNumber === sp.surahNumber;
            const targetNum = hasHifz && nextNum > hr.endAyah ? hr.startAyah : nextNum;
            const list = sp.ayahs?.length > 1 ? sp.ayahs : ayahs;
            const target = list.find(a => Number(a.surahNumber) === sp.surahNumber && Number(a.numberInSurah) === targetNum);
            if (target) {
                playAyahRef.current?.(target, { forcePlay: true, automatic: isAutomatic, isAdvance: true });
                return;
            }
            if (targetNum <= (AYAH_COUNTS[sp.surahNumber - 1] || 0) && audioRef.current?.__activeAyah?.number) {
                fetchAndPlaySingleAyah(Number(audioRef.current.__activeAyah.number) + 1, { forcePlay: true, automatic: isAutomatic, isAdvance: true });
                return;
            }
        }
        if (sp && activeCtx === 'reader') {
            if (!surahEnded && sp.segments && sp.segments.length > 0) {
                let nextNum = sp.currentAyahNum + 1;
                if (hr && hr.surahNumber === sp.surahNumber && nextNum > hr.endAyah) nextNum = hr.startAyah;
                const nextSeg = findSegmentByAyahNum(sp.segments, nextNum);
                if (nextSeg) {
                    const audio = audioRef.current;
                    sp.currentAyahNum = nextSeg.ayahNum;
                    sp.intentionalSeekUntil = nextSeg.from <= 5 ? Date.now() + 2000 : 0;
                    sp.lastKnownTime = nextSeg.from;
                    audio.currentTime = nextSeg.from;
                    const nextAyahObj = sp.ayahs?.find(a => Number(a.numberInSurah) === nextSeg.ayahNum);
                    if (nextAyahObj) {
                        audio.__activeAyah = nextAyahObj;
                        audio.__fallbackUrl = getPrimaryAudioUrl(nextAyahObj, sp.reciterId) || (sp.reciterId === 7 ? (nextAyahObj.audio || '') : '');
                        audio.__usedFallback = false;
                        setActiveAyah(nextAyahObj);
                        updateMediaMetadata(nextAyahObj);
                    }
                    if (audio.paused && userIntendedPlayingRef.current) audio.play().catch(() => {});
                    updateMediaPositionState(audio);
                    return;
                }
            }
            if (repeatMode === 'all') {
                const audio = audioRef.current;
                sp.currentAyahNum = 1;
                sp.intentionalSeekUntil = Date.now() + 2000;
                sp.lastKnownTime = 0;
                audio.currentTime = 0;
                const firstAyahObj = sp.ayahs?.[0];
                if (firstAyahObj) {
                    audio.__activeAyah = firstAyahObj;
                    audio.__fallbackUrl = getPrimaryAudioUrl(firstAyahObj, sp.reciterId) || (sp.reciterId === 7 ? (firstAyahObj.audio || '') : '');
                    audio.__usedFallback = false;
                    setActiveAyah(firstAyahObj);
                    updateMediaMetadata(firstAyahObj);
                }
                if (audio.paused) audio.play().catch(() => {});
                updateMediaPositionState(audio);
                return;
            }
            const currentIdx = sortedSurahs.findIndex(s => s.number === sp.surahNumber);
            const nextSurah = (currentIdx !== -1 && currentIdx < sortedSurahs.length - 1) ? sortedSurahs[currentIdx + 1] : null;
            const userWatchingReader = viewModeRef.current === 'reader';
            if (nextSurah) {
                if (nextSurahCacheRef.current && nextSurahCacheRef.current.surah.number === nextSurah.number) {
                    const cached = nextSurahCacheRef.current;
                    nextSurahCacheRef.current = null;
                    setAyahs(cached.ayahs);
                    setActiveSurah(cached.surah);
                    playAyahRef.current?.(cached.ayahs[0], { automatic: isAutomatic, isAdvance: true });
                    if (userWatchingReader) {
                        clearTimeout(navTimerRef.current);
                        navTimerRef.current = setTimeout(() => navigate('reader', { surahNumber: nextSurah.number }), 50);
                    }
                } else {
                    autoPlayAfterLoadRef.current = { mode: 'fromStart', targetSurahNumber: nextSurah.number, automatic: isAutomatic };
                    fetchSurah(nextSurah, { background: !userWatchingReader });
                }
            } else {
                surahPlaybackRef.current = null;
                pauseForTimerOrHifz('Son sureye ulaşıldı.');
            }
            return;
        }

        if (activeCtx === 'reader' && hr && activeAyah && Number(activeAyah.surahNumber) === hr.surahNumber) {
            if (Number(activeAyah.numberInSurah) >= hr.endAyah) {
                if (hr.maxRepeats > 0 && hr.currentPass >= hr.maxRepeats) {
                    clearHifzRange();
                    pauseForTimerOrHifz(`Hıfz tekrarı tamamlandı (${hr.maxRepeats} tur) ✓`);
                    return;
                }
                const updated = { ...hr, currentPass: hr.currentPass + 1 };
                hifzRangeRef.current = updated;
                setHifzRangeState(updated);
                const startObj = ayahs.find(a => Number(a.surahNumber) === hr.surahNumber && Number(a.numberInSurah) === hr.startAyah);
                if (startObj) {
                    playAyahRef.current?.(startObj, { forcePlay: true, automatic: isAutomatic, isAdvance: true });
                } else {
                    // The reader shows another surah: the range still has to start over, not run on past its end
                    fetchAndPlaySingleAyah(toGlobalAyahNumber(hr.surahNumber, hr.startAyah), { forcePlay: true, automatic: isAutomatic, isAdvance: true });
                }
                return;
            }
        }

        // The search was closed or replaced by another one: continue with the results that were being played
        if (activeCtx === 'search' && !isSearchSessionOpen()) {
            if (isAutomatic && sleepTimerModeRef.current === 'end_of_surah' && !searchSessionRef.current) {
                triggerSleepExpiry('Liste tamamlandı, uyku zamanlayıcısı oynatmayı durdurdu.');
                return;
            }
            playFromSearchSession(1, { automatic: isAutomatic });
            return;
        }

        const list = isPlaylistMode
            ? (playbackQueueRef.current?.length > 0 ? playbackQueueRef.current : (playingPlaylist.items || []))
            : activeCtx === 'my_notes'
                ? playbackQueueRef.current
                : activeCtx === 'search'
                    ? detailedResults
                    : ayahs;
        const idx = list.findIndex(a => Number(a.number) === Number(activeAyah?.number));
        if (idx === -1 && activeAyah) {
            if (activeCtx === 'reader' && activeAyah.number + 1 <= 6236) {
                fetchAndPlaySingleAyah(activeAyah.number + 1, { automatic: isAutomatic, isAdvance: true });
            } else if (activeCtx !== 'reader' && list.length > 0) {
                // Active track was filtered out or removed mid-playback -> resume cleanly from start of updated list
                playAyahRef.current?.(list[0], { forcePlay: true, automatic: isAutomatic, isAdvance: true });
            } else {
                pauseForTimerOrHifz('Çalınacak başka ayet kalmadı.');
            }
            return;
        }

        if (idx !== -1 && idx < list.length - 1) {
            playAyahRef.current?.(list[idx + 1], { automatic: isAutomatic, isAdvance: true });
        } else if (activeCtx === 'search' && idx === list.length - 1 && detailedResults.length < (rawMatches?.length || 0) && loadMoreSearchResults) {
            // Seamlessly hydrate next batch of search matches so playback continues past result #5 -> #6 -> ... -> last!
            loadMoreSearchResults().then((added) => {
                if (!userIntendedPlayingRef.current || playbackContextRef.current !== 'search') return;
                if (added && added.length > 0) {
                    playAyahRef.current?.(added[0], { forcePlay: true, automatic: isAutomatic, isAdvance: true, context: 'search' });
                } else {
                    // Search left meanwhile, or the batch could not be loaded
                    playFromSearchSession(1, { automatic: isAutomatic });
                }
            });
        } else if (idx === list.length - 1 && sleepTimerModeRef.current === 'end_of_surah') {
            triggerSleepExpiry(activeCtx === 'reader'
                ? 'Sure tamamlandı, uyku zamanlayıcısı oynatmayı durdurdu.'
                : 'Liste tamamlandı, uyku zamanlayıcısı oynatmayı durdurdu.');
        } else if (idx === list.length - 1 && repeatMode === 'all') {
            playAyahRef.current?.(list[0], { forcePlay: true, automatic: isAutomatic, isAdvance: true });
        } else if (idx === list.length - 1 && repeatMode === 'none') {
            if (isPlaylistMode) {
                pauseForTimerOrHifz(`Liste bitti: ${playingPlaylist?.name}`);
            } else if (activeCtx === 'my_notes') {
                pauseForTimerOrHifz('Notlar listesi bitti.');
            } else if (activeCtx === 'search') {
                pauseForTimerOrHifz('Arama sonuçları bitti.');
            } else if (activeCtx === 'reader' && activeSurah) {
                const currentIdx = sortedSurahs.findIndex(s => s.number === activeSurah.number);
                const nextSurah = (currentIdx !== -1 && currentIdx < sortedSurahs.length - 1) ? sortedSurahs[currentIdx + 1] : null;
                const userWatchingReader = viewModeRef.current === 'reader';
                if (nextSurah) {
                    if (nextSurahCacheRef.current && nextSurahCacheRef.current.surah.number === nextSurah.number) {
                        const cached = nextSurahCacheRef.current;
                        nextSurahCacheRef.current = null;
                        setAyahs(cached.ayahs);
                        setActiveSurah(cached.surah);
                        playAyahRef.current?.(cached.ayahs[0], { automatic: isAutomatic, isAdvance: true });
                        if (userWatchingReader) {
                            clearTimeout(navTimerRef.current);
                            navTimerRef.current = setTimeout(() => navigate('reader', { surahNumber: nextSurah.number }), 50);
                        }
                    } else {
                        autoPlayAfterLoadRef.current = { mode: 'fromStart', targetSurahNumber: nextSurah.number, automatic: isAutomatic };
                        fetchSurah(nextSurah, { background: !userWatchingReader });
                    }
                } else {
                    pauseForTimerOrHifz('Son sureye ulaşıldı.');
                }
            }
        }
    }, [rawMatches, detailedResults, isSearchSessionOpen, playFromSearchSession, loadMoreSearchResults, ayahs, activeAyah, repeatMode, activeSurah, sortedSurahs, fetchAndPlaySingleAyah, pauseForTimerOrHifz, triggerSleepExpiry, clearHifzRange, updateMediaMetadata, updateMediaPositionState, setAyahs, setActiveSurah, fetchSurah, navigate, nextSurahCacheRef, autoPlayAfterLoadRef]);

    const playPrev = useCallback((options = {}) => {
        const actualOptions = (options && typeof options.preventDefault === 'function') ? {} : options;
        const activeCtx = playbackContextRef.current;
        const playingPlaylist = resolveLivePlaylist(playbackPlaylistRef.current);
        const isPlaylistMode = activeCtx === 'playlist' && !!playingPlaylist;
        const hr = hifzRangeRef.current;

        const sp = surahPlaybackRef.current;
        if (sp && activeCtx === 'reader' && sp.segments && sp.segments.length > 0) {
            const minNum = (hr && hr.surahNumber === sp.surahNumber) ? hr.startAyah : 1;
            const targetNum = Math.max(minNum, sp.currentAyahNum - 1);
            const prevSeg = findSegmentByAyahNum(sp.segments, targetNum);
            if (prevSeg) {
                const audio = audioRef.current;
                sp.currentAyahNum = prevSeg.ayahNum;
                sp.intentionalSeekUntil = prevSeg.from <= 5 ? Date.now() + 2000 : 0;
                sp.lastKnownTime = prevSeg.from;
                audio.currentTime = prevSeg.from;
                const prevAyahObj = sp.ayahs?.find(a => Number(a.numberInSurah) === prevSeg.ayahNum);
                if (prevAyahObj) {
                    audio.__activeAyah = prevAyahObj;
                    audio.__fallbackUrl = getPrimaryAudioUrl(prevAyahObj, sp.reciterId) || (sp.reciterId === 7 ? (prevAyahObj.audio || '') : '');
                    audio.__usedFallback = false;
                    setActiveAyah(prevAyahObj);
                    updateMediaMetadata(prevAyahObj);
                }
                if (audio.paused && userIntendedPlayingRef.current) audio.play().catch(() => {});
                updateMediaPositionState(audio);
            }
            return;
        }

        if (activeCtx === 'reader' && hr && activeAyah && Number(activeAyah.surahNumber) === hr.surahNumber && Number(activeAyah.numberInSurah) <= hr.startAyah) {
            return;
        }

        if (activeCtx === 'search' && !isSearchSessionOpen()) {
            playFromSearchSession(-1, { automatic: actualOptions.automatic || false });
            return;
        }

        const list = isPlaylistMode
            ? (playbackQueueRef.current?.length > 0 ? playbackQueueRef.current : (playingPlaylist.items || []))
            : activeCtx === 'my_notes'
                ? playbackQueueRef.current
                : activeCtx === 'search'
                    ? detailedResults
                    : ayahs;
        const idx = list.findIndex(a => Number(a.number) === Number(activeAyah?.number));
        if (idx === -1 && activeAyah) {
            if (activeCtx === 'reader' && activeAyah.number - 1 >= 1) {
                fetchAndPlaySingleAyah(activeAyah.number - 1, { onlyAudio: false, isAdvance: true });
            } else if (activeCtx !== 'reader' && list.length > 0) {
                playAyahRef.current?.(list[list.length - 1], { forcePlay: true, automatic: actualOptions.automatic || false, isAdvance: true });
            }
            return;
        }
        if (idx > 0) {
            playAyahRef.current?.(list[idx - 1], { automatic: actualOptions.automatic || false, isAdvance: true });
        }
    }, [detailedResults, ayahs, activeAyah, isSearchSessionOpen, playFromSearchSession, fetchAndPlaySingleAyah, updateMediaMetadata, updateMediaPositionState]);

    playNextRef.current = playNext;
    playPrevRef.current = playPrev;

    const resetAudioEngine = useCallback(() => {
        playTokenRef.current++;
        retryCountRef.current = 0;
        surahPlaybackRef.current = null;
        lastMediaSessionKeyRef.current = null;
        userIntendedPlayingRef.current = false;
        isTransitioningRef.current = false;
        autoPlayAfterLoadRef.current = false;
        clearTimeout(muteSafetyTimerRef.current);
        clearTimeout(errorRetryTimerRef.current);
        clearTimeout(surahRecoveryTimerRef.current);
        clearTimeout(navTimerRef.current);
        errorRetryTimerRef.current = null;
        surahRecoveryTimerRef.current = null;
        navTimerRef.current = null;
        fetchSingleAyahAbortRef.current?.abort();
        fetchSingleAyahAbortRef.current = null;
        clearHifzRange();
        cancelSleepTimer();
        stopKeepAlive();
        if (audioRef.current) {
            audioRef.current.loop = false;
            audioRef.current.muted = false;
            audioRef.current.pause();
            audioRef.current.removeAttribute('src');
            audioRef.current.load();
            audioRef.current.__activeAyah = null;
        }
        setIsPlaying(false);
        isPlayingRef.current = false;
        setActiveAyah(null);
        setIsPlayerOpen(false);
        playbackContextRef.current = 'reader';
        playlistPlaybackRef.current = false;
        playbackPlaylistRef.current = null;
        playbackQueueRef.current = [];
        searchSessionRef.current = null;
        setPlaybackSource({ context: 'reader', playlistId: null });
        if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'none';
        requestMobileHeaderHidden(false, { graceMs: 360 });
    }, [autoPlayAfterLoadRef, stopKeepAlive, clearHifzRange, cancelSleepTimer]);

    const closePlayer = resetAudioEngine;
    closePlayerRef.current = closePlayer;

    // Wire audio hooks into QuranDataContext without circular imports
    useEffect(() => {
        audioHooksRef.current = {
            stopForNavigation: resetAudioEngine,
            setActiveAyah,
            playAyah: (ayah, opts) => playAyahRef.current?.(ayah, opts),
            prefetchSurahAudioMeta: (sNum) => fetchSurahAudioMeta(sNum, reciterIdRef.current),
            prefetchAudio: (ayah) => prefetchAudioRef.current?.(ayah),
            // The surah that should have played next could not be opened: show "stopped", not a silent "playing"
            autoPlayFailed: () => {
                const audio = audioRef.current;
                if (userIntendedPlayingRef.current && (!audio || audio.paused || audio.ended)) pauseForTimerOrHifz();
            },
            isUserPlaying: () => userIntendedPlayingRef.current
        };
    }, [audioHooksRef, resetAudioEngine, fetchSurahAudioMeta, pauseForTimerOrHifz]);

    // Safety net: if the sound has stopped for good but the button still says "playing", correct the button.
    // Loading, recovery and "next surah is being fetched" are normal pauses and get time to finish.
    useEffect(() => {
        if (!isPlaying) return;
        let silentSince = 0;
        const id = setInterval(() => {
            const audio = audioRef.current;
            const busy = surahRecoveryTimerRef.current || errorRetryTimerRef.current
                || fetchSingleAyahAbortRef.current || autoPlayAfterLoadRef.current;
            if (!audio || busy || (!audio.paused && !audio.ended)) { silentSince = 0; return; }
            if (!silentSince) { silentSince = Date.now(); return; }
            if (Date.now() - silentSince >= 8000) pauseForTimerOrHifz('Ses durdu. Devam etmek için oynat düğmesine basın.', { tone: 'warn', duration: 6000 });
        }, 2000);
        return () => clearInterval(id);
    }, [isPlaying, pauseForTimerOrHifz, autoPlayAfterLoadRef]);

    // Look up word-by-word segments for the active verse (compatible with ALL 6 reciters!)
    const getVerseWordSegments = useCallback((surahNumber, numberInSurah) => {
        const sp = surahPlaybackRef.current;
        if (sp && sp.surahNumber === Number(surahNumber) && Array.isArray(sp.segments)) {
            const seg = findSegmentByAyahNum(sp.segments, Number(numberInSurah));
            if (seg && Array.isArray(seg.words) && seg.words.length > 0) return seg.words;
        }
        return null;
    }, []);

    // Seek directly to a tapped Arabic word when playing in continuous surah mode
    const seekToWord = useCallback((surahNumber, numberInSurah, wordIndex) => {
        const sp = surahPlaybackRef.current;
        const audio = audioRef.current;
        if (!audio || !sp || sp.surahNumber !== Number(surahNumber)) return;
        const words = getVerseWordSegments(surahNumber, numberInSurah);
        const target = words?.find(w => w[0] === Number(wordIndex));
        if (target && Number.isFinite(target[1])) {
            sp.intentionalSeekUntil = target[1] <= 5 ? Date.now() + 2000 : 0;
            sp.lastKnownTime = target[1];
            audio.currentTime = target[1];
            if (audio.paused && userIntendedPlayingRef.current) audio.play().catch(() => {});
        }
    }, [getVerseWordSegments]);

    const reloadReciterFromStorage = useCallback(() => {
        const saved = parseInt(safeStorage.getItem('quran_reciterId'), 10);
        if (RECITERS.some(r => r.id === saved) && saved !== reciterIdRef.current) {
            reciterIdRef.current = saved;
            setReciterIdState(saved);
            const activeSrc = audioRef.current?.src;
            for (const [k, url] of blobCacheRef.current.entries()) {
                if (url !== activeSrc) {
                    blobCacheRef.current.delete(k);
                    try { URL.revokeObjectURL(url); } catch (_) {}
                }
            }
        }
        const savedRate = parseFloat(safeStorage.getItem('quran_playbackRate'));
        if (savedRate >= 0.5 && savedRate <= 2) {
            setPlaybackRate(savedRate);
        }
        const savedAutoScroll = safeStorage.getItem('quran_autoscroll');
        if (savedAutoScroll !== null) {
            setAutoScrollEnabled(savedAutoScroll === 'true');
        }
        const savedRepeat = safeStorage.getItem('quran_repeatMode');
        if (['none', 'one', 'all'].includes(savedRepeat)) {
            setRepeatMode(savedRepeat);
        }
    }, []);

    return useMemo(() => ({
        activeAyah, setActiveAyah, isPlaying, setIsPlaying, isPlayerOpen, setIsPlayerOpen,
        audioRef, surahPlaybackRef, playAyah, playNext, playPrev, closePlayer,
        reciterId, activeReciter, changeReciter, reloadReciterFromStorage,
        sleepTimerMode, sleepEndsAt, setSleepTimer, cancelSleepTimer,
        hifzRange, setHifzRange, clearHifzRange, startHifzRange,
        playbackRate, setPlaybackRate, repeatMode, setRepeatMode,
        autoScrollEnabled, setAutoScrollEnabled,
        playbackSource, playbackContextRef, playlistPlaybackRef, playbackPlaylistRef, playbackQueueRef,
        getSearchQueue, isSearchSessionOpen,
        getVerseWordSegments, seekToWord, segmentsReadyVersion
    }), [
        activeAyah, isPlaying, isPlayerOpen, playAyah, playNext, playPrev, closePlayer,
        reciterId, activeReciter, changeReciter, reloadReciterFromStorage,
        sleepTimerMode, sleepEndsAt, setSleepTimer, cancelSleepTimer,
        hifzRange, setHifzRange, clearHifzRange, startHifzRange,
        playbackRate, repeatMode, autoScrollEnabled, playbackSource,
        getSearchQueue, isSearchSessionOpen,
        getVerseWordSegments, seekToWord, segmentsReadyVersion
    ]);
}
