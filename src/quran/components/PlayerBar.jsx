import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useQuranData, useQuranAudio } from '../QuranContext.jsx';
import { AYAH_COUNTS, RECITERS, findVisibleAyahElement, formatTime, safeStorage } from '../constants.js';
import { getRemainingSleepSeconds } from '../sleepTimerUtils.js';
import { scrollToAyahElement, requestMobileHeaderHidden } from '../scrollUtils.js';
import { useModalBackHandler } from '../useModalBackHandler.js';
import { resolveHifzRange, tidyHifzInput } from '../hifzRange.js';

const PlayerBar = () => {
    const {
        fetchSurah, surahs, activeSurah, jumpTargetRef, setViewMode,
        playlists, activePlaylist, openPlaylist, viewMode, ayahs,
        setDisplayLimit, setPlaylistLimit, skipDisplayResetRef
    } = useQuranData();

    const {
        activeAyah, isPlaying, isPlayerOpen, playAyah, closePlayer, playNext, playPrev,
        audioRef, surahPlaybackRef, playbackRate, setPlaybackRate,
        repeatMode, setRepeatMode, autoScrollEnabled, setAutoScrollEnabled,
        activeReciter, changeReciter,
        sleepTimerMode, sleepEndsAt, setSleepTimer,
        hifzRange, clearHifzRange, startHifzRange,
        playbackSource, playbackContextRef, playbackPlaylistRef, playbackQueueRef,
        getSearchQueue, isSearchSessionOpen
    } = useQuranAudio();

    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [openPanel, setOpenPanel] = useState(null);
    const [isCompact, setIsCompact] = useState(() => safeStorage.getItem('quran_playerCompact') === '1');
    const scrollRetryTimerRef = useRef(null);
    const playerRef = useRef(null);

    const closeOpenPanel = useCallback(() => setOpenPanel(null), []);
    const { closeWithoutHistoryBack: closePanelWithoutBack } = useModalBackHandler(
        Boolean(openPanel && isPlayerOpen && activeAyah),
        'player-popover',
        closeOpenPanel
    );

    // Clear any open popover whenever player closes or activeAyah resets (prevents stale overlayStack entries)
    useEffect(() => {
        if (!isPlayerOpen || !activeAyah) setOpenPanel(null);
    }, [isPlayerOpen, activeAyah]);

    useEffect(() => {
        if (openPanel && isPlayerOpen && activeAyah) {
            requestMobileHeaderHidden(false, { graceMs: 0 });
        }
    }, [openPanel, isPlayerOpen, activeAyah]);

    // Viewport-wide outside-click dismissal (works identically on desktop where md:-translate-x-1/2 transforms the bar!)
    useEffect(() => {
        if (!openPanel || !isPlayerOpen || !activeAyah) return;
        const onPointerDown = (e) => {
            if (playerRef.current && !playerRef.current.contains(e.target)) {
                if (e.target?.closest?.('button, a[href], [role="button"]')) {
                    closePanelWithoutBack();
                } else {
                    setOpenPanel(null);
                }
            }
        };
        document.addEventListener('pointerdown', onPointerDown, true);
        return () => document.removeEventListener('pointerdown', onPointerDown, true);
    }, [openPanel, isPlayerOpen, activeAyah, closePanelWithoutBack]);

    useEffect(() => () => clearTimeout(scrollRetryTimerRef.current), []);

    const toggleCompact = () => {
        setOpenPanel(null);
        setIsCompact(prev => {
            const next = !prev;
            safeStorage.setItem('quran_playerCompact', next ? '1' : '0');
            return next;
        });
    };

    // Local 1-second sleep countdown — ONLY re-renders PlayerBar (zero re-renders on AyahCard/Sidebar!)
    const [sleepDisplaySec, setSleepDisplaySec] = useState(() => getRemainingSleepSeconds(sleepEndsAt));
    useEffect(() => {
        if (!sleepEndsAt) { setSleepDisplaySec(0); return; }
        const sync = () => setSleepDisplaySec(getRemainingSleepSeconds(sleepEndsAt));
        sync();
        const id = setInterval(sync, 1000);
        return () => clearInterval(id);
    }, [sleepEndsAt]);

    const currentSurahNum = Number(activeAyah?.surahNumber || activeSurah?.number || 1);
    const maxAyahsInCurrent = AYAH_COUNTS[currentSurahNum - 1] || 7;
    // Kept as typed text; resolveHifzRange() makes a valid range out of it
    const [hifzStartText, setHifzStartText] = useState('1');
    const [hifzEndText, setHifzEndText] = useState('5');
    const [hifzRepeats, setHifzRepeats] = useState(0);

    useEffect(() => {
        const audio = audioRef.current;
        if (!audio) return;

        const syncTimes = () => {
            const sp = surahPlaybackRef?.current;
            const seg = sp?.segments?.find(s => s.ayahNum === sp.currentAyahNum);
            if (seg && seg.to > seg.from) {
                const segDur = seg.to - seg.from;
                const segPos = Math.min(Math.max(audio.currentTime - seg.from, 0), segDur);
                setCurrentTime(segPos);
                setDuration(segDur);
            } else {
                setCurrentTime(audio.currentTime || 0);
                setDuration(audio.duration || 0);
            }
        };

        syncTimes();
        audio.addEventListener('timeupdate', syncTimes);
        audio.addEventListener('loadedmetadata', syncTimes);
        audio.addEventListener('seeked', syncTimes);
        return () => {
            audio.removeEventListener('timeupdate', syncTimes);
            audio.removeEventListener('loadedmetadata', syncTimes);
            audio.removeEventListener('seeked', syncTimes);
        };
    }, [audioRef, surahPlaybackRef]);

    const seek = (time) => {
        const audio = audioRef.current;
        if (!audio || !Number.isFinite(time)) return;
        const clamped = Math.max(0, Math.min(duration || time, time));
        const sp = surahPlaybackRef?.current;
        const seg = sp?.segments?.find(s => s.ayahNum === sp.currentAyahNum);
        const target = (seg && seg.to > seg.from) ? (seg.from + clamped) : clamped;
        if (sp) {
            sp.intentionalSeekUntil = target <= 5 ? Date.now() + 2000 : 0;
            sp.lastKnownTime = target;
        }
        audio.currentTime = target;
        setCurrentTime(clamped);
    };

    const scrollToActiveAyah = () => {
        if (!activeAyah) return;
        const ctx = playbackContextRef.current;
        const playedPlaylist = ctx === 'playlist' ? playbackPlaylistRef.current : null;
        // A personal list may have been deleted meanwhile
        const isPlaylistPlayback = !!playedPlaylist
            && (playedPlaylist.isCurated || !!playlists?.some(p => String(p.id) === String(playedPlaylist.id)));
        // The search it was started from may be closed or replaced: then the verse is shown in its surah
        const targetViewMode = isPlaylistPlayback
            ? 'playlist_view'
            : (ctx === 'my_notes' || (ctx === 'search' && isSearchSessionOpen()))
                ? ctx
                : 'reader';
        const needsViewChange = viewMode !== targetViewMode
            || (isPlaylistPlayback && String(activePlaylist?.id) !== String(playedPlaylist.id));

        if (isPlaylistPlayback) {
            if (needsViewChange) openPlaylist(playedPlaylist);
            const plIdx = (playedPlaylist.items || []).findIndex(a => Number(a.number) === Number(activeAyah.number));
            if (plIdx !== -1) setPlaylistLimit(prev => Math.max(prev, plIdx + 10));
        } else if (needsViewChange) {
            setViewMode(targetViewMode);
        }

        const targetSurahNum = parseInt(activeAyah.surahNumber, 10);
        const targetAyahNum = parseInt(activeAyah.numberInSurah, 10);
        const isSameSurah = targetViewMode === 'reader'
            && Number(activeSurah?.number) === targetSurahNum
            && Number(ayahs[0]?.surahNumber) === targetSurahNum;

        if (isSameSurah) {
            const target = ayahs.find(a => a.numberInSurah === targetAyahNum);
            if (target) {
                const idx = ayahs.indexOf(target);
                if (needsViewChange) skipDisplayResetRef.current = true;
                setDisplayLimit(prev => Math.max(prev, idx + 10));
            }
        }

        if (targetViewMode !== 'reader' || isSameSurah) {
            clearTimeout(scrollRetryTimerRef.current);
            let attempts = 0;
            const tryScroll = () => {
                scrollRetryTimerRef.current = null;
                const el = findVisibleAyahElement(activeAyah.number);
                if (el) { scrollToAyahElement(el, { behavior: 'smooth', isAutoFollow: false }); return; }
                if (++attempts < 15) scrollRetryTimerRef.current = setTimeout(tryScroll, 100);
            };
            scrollRetryTimerRef.current = setTimeout(tryScroll, needsViewChange ? 150 : 50);
        } else {
            if (!targetSurahNum || !targetAyahNum) return;
            const s = surahs.find(x => x.number === targetSurahNum);
            if (!s) return;
            jumpTargetRef.current = { targetSurahNumber: targetSurahNum, ayahNumber: targetAyahNum, shouldPlay: false };
            fetchSurah(s);
        }
    };

    useEffect(() => {
        const handleKey = (e) => {
            if (!activeAyah || !isPlayerOpen) return;
            if (document.querySelector('[role="dialog"][aria-modal="true"]')) return;
            const tag = e.target?.tagName;
            if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
            if (e.code === 'Space') {
                if (tag === 'BUTTON' || tag === 'A' || tag === 'SUMMARY' || e.target?.closest?.('button, a, summary, [role="button"], [role="menuitem"], [role="menuitemradio"]')) {
                    return;
                }
                e.preventDefault();
                playAyah(activeAyah, { fromPlayer: true });
            }
            else if (e.code === 'ArrowRight') { e.preventDefault(); playNext(); }
            else if (e.code === 'ArrowLeft') { e.preventDefault(); playPrev(); }
        };
        window.addEventListener('keydown', handleKey);
        return () => window.removeEventListener('keydown', handleKey);
    }, [activeAyah, isPlayerOpen, playAyah, playNext, playPrev]);

    if (!activeAyah || !isPlayerOpen) return null;

    const totalAyahsInSurah = surahs.find(s => s.number === Number(activeAyah.surahNumber))?.numberOfAyahs
        || (surahPlaybackRef?.current?.surahNumber === Number(activeAyah.surahNumber) ? surahPlaybackRef.current.segments?.length : AYAH_COUNTS[currentSurahNum - 1]);
    const ayahProgressLabel = totalAyahsInSurah ? `${activeAyah.numberInSurah}/${totalAyahsInSurah}` : `${activeAyah.numberInSurah}.`;

    const isReaderPlayback = playbackSource?.context === 'reader';
    const livePlayingPlaylist = playbackSource?.context === 'playlist' && playbackPlaylistRef.current
        ? ((!playbackPlaylistRef.current.isCurated && playlists?.find(p => String(p.id) === String(playbackPlaylistRef.current.id))) || playbackPlaylistRef.current)
        : null;

    const searchQueue = playbackSource?.context === 'search' ? getSearchQueue() : { items: [], total: 0 };
    const activeQueueList = (() => {
        if (playbackSource?.context === 'playlist') {
            if (playbackQueueRef?.current?.length > 0) return playbackQueueRef.current;
            return livePlayingPlaylist?.items || [];
        }
        if (playbackSource?.context === 'my_notes') return playbackQueueRef?.current || [];
        if (playbackSource?.context === 'search') return searchQueue.items;
        return (surahPlaybackRef?.current?.ayahs?.length > 1 ? surahPlaybackRef.current.ayahs : ayahs) || [];
    })();
    const activeQueueIndex = activeQueueList.findIndex(a => Number(a.number) === Number(activeAyah.number));
    const activeQueueTotal = playbackSource?.context === 'search' ? Math.max(activeQueueList.length, searchQueue.total) : activeQueueList.length;
    const queueCounterLabel = isReaderPlayback
        ? (totalAyahsInSurah ? `${currentSurahNum}:${activeAyah.numberInSurah}/${totalAyahsInSurah}` : `${currentSurahNum}:${activeAyah.numberInSurah}`)
        : (activeQueueIndex !== -1 ? `${activeQueueIndex + 1}/${activeQueueTotal}` : '');

    const sourceBadgeInfo = (() => {
        if (playbackSource?.context === 'playlist') {
            return {
                label: livePlayingPlaylist?.name ? `Listem: ${livePlayingPlaylist.name}` : 'Listem',
                icon: 'fa-layer-group',
                cls: 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/60'
            };
        }
        if (playbackSource?.context === 'my_notes') {
            return {
                label: 'Notlarım',
                icon: 'fa-comment',
                cls: 'bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300 border-sky-200 dark:border-sky-800/60'
            };
        }
        if (playbackSource?.context === 'search') {
            return {
                label: 'Arama',
                icon: 'fa-magnifying-glass',
                cls: 'bg-purple-50 dark:bg-purple-950/40 text-purple-800 dark:text-purple-300 border-purple-200 dark:border-purple-800/60'
            };
        }
        return {
            label: "Kur'an",
            icon: 'fa-book-open',
            cls: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60'
        };
    })();

    const togglePanel = (name) => {
        setOpenPanel(prev => {
            const next = prev === name ? null : name;
            if (next === 'hifz') {
                if (hifzRange && hifzRange.surahNumber === currentSurahNum) {
                    setHifzStartText(String(hifzRange.startAyah));
                    setHifzEndText(String(hifzRange.endAyah));
                    setHifzRepeats(hifzRange.maxRepeats);
                } else {
                    const start = Math.max(1, Number(activeAyah?.numberInSurah) || 1);
                    const end = Math.min(maxAyahsInCurrent, start + 4);
                    setHifzStartText(String(start));
                    setHifzEndText(String(end));
                    setHifzRepeats(0);
                }
            }
            return next;
        });
    };

    const hifzSelection = resolveHifzRange(hifzStartText, hifzEndText, maxAyahsInCurrent);
    const submitHifzRange = () => {
        startHifzRange(hifzSelection.start, hifzSelection.end, hifzRepeats, currentSurahNum);
        setOpenPanel(null);
    };

    const progressPct = duration > 0 ? Math.min(100, Math.max(0, (currentTime / duration) * 100)) : 0;

    if (isCompact) {
        return (
            <div
                role="region"
                aria-label="Ses çalar"
                data-testid="player-compact"
                className="absolute bottom-2 left-2 right-2 md:left-1/2 md:right-auto transform md:-translate-x-1/2 md:w-[min(94vw,36rem)] bg-white/95 dark:bg-black/95 backdrop-blur-md border border-emerald-500/35 shadow-[0_6px_24px_rgb(0,0,0,0.14)] rounded-2xl overflow-hidden z-50 transition-all duration-200 pb-[env(safe-area-inset-bottom)]"
            >
                <div className="w-full h-0.5 bg-gray-200 dark:bg-neutral-800">
                    <div className="h-full bg-emerald-600 transition-[width] duration-150" style={{ width: `${progressPct}%` }} />
                </div>

                <div className="flex items-center justify-between gap-2.5 px-2.5 sm:px-3.5 py-2">
                    <button
                        type="button"
                        onClick={scrollToActiveAyah}
                        className="flex-1 min-w-0 text-left flex items-center gap-1.5 group"
                        title="Ayete git"
                        aria-label={`${activeAyah.surahName} ${ayahProgressLabel} ayete git`}
                    >
                        <span className="text-xs sm:text-sm font-bold text-gray-800 dark:text-gray-100 truncate group-hover:text-emerald-600 transition-colors">
                            {activeAyah.surahName} {ayahProgressLabel}
                        </span>
                        {hifzRange && (
                            <span className="text-[0.6875rem] font-bold px-1.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 shrink-0">
                                A–B
                            </span>
                        )}
                        {sleepTimerMode && (
                            <i className="fa-solid fa-moon text-xs text-indigo-500 shrink-0" title="Uyku zamanlayıcısı aktif"></i>
                        )}
                    </button>

                    <div className="flex items-center shrink-0">
                        <div className="flex items-center gap-2 sm:gap-2.5">
                            <button
                                type="button"
                                onClick={playPrev}
                                aria-label="Önceki ayet"
                                className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-gray-100 dark:bg-neutral-800 text-gray-600 dark:text-slate-200 hover:text-emerald-600 flex items-center justify-center active:scale-95 transition-colors"
                            >
                                <i className="fa-solid fa-backward-step text-xs"></i>
                            </button>
                            <button
                                type="button"
                                onClick={() => playAyah(activeAyah, { fromPlayer: true })}
                                aria-label={isPlaying ? 'Dur' : 'Oynat'}
                                className="w-10 h-10 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center shadow-md active:scale-90 transition-transform"
                            >
                                {isPlaying ? <i className="fa-solid fa-pause text-sm"></i> : <i className="fa-solid fa-play text-sm ml-0.5"></i>}
                            </button>
                            <button
                                type="button"
                                onClick={playNext}
                                aria-label="Sonraki ayet"
                                className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-gray-100 dark:bg-neutral-800 text-gray-600 dark:text-slate-200 hover:text-emerald-600 flex items-center justify-center active:scale-95 transition-colors"
                            >
                                <i className="fa-solid fa-forward-step text-xs"></i>
                            </button>
                        </div>

                        <div className="flex items-center gap-2 sm:gap-2.5 pl-2 sm:pl-2.5 ml-1.5 sm:ml-2 border-l border-gray-200 dark:border-neutral-800">
                            <button
                                type="button"
                                onClick={toggleCompact}
                                aria-label="Oynatıcıyı genişlet"
                                title="Genişlet"
                                className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-100 flex items-center justify-center transition-colors"
                            >
                                <i className="fa-solid fa-chevron-up text-xs"></i>
                            </button>
                            <button
                                type="button"
                                onClick={closePlayer}
                                aria-label="Çaları kapat"
                                className="w-8 h-8 sm:w-9 sm:h-9 rounded-full bg-red-50 dark:bg-red-950/40 text-red-500 hover:bg-red-100 flex items-center justify-center transition-colors"
                            >
                                <i className="fa-solid fa-xmark text-xs"></i>
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        );
    }

    return (
        <div
            ref={playerRef}
            role="region"
            aria-label="Ses çalar"
            className="absolute bottom-2 left-2 right-2 md:left-1/2 md:right-auto transform md:-translate-x-1/2 md:w-[min(94vw,44rem)] bg-white dark:bg-black border border-emerald-500/30 shadow-[0_8px_30px_rgb(0,0,0,0.14)] rounded-2xl p-2.5 md:pt-2 md:pb-2 md:px-3 z-50 flex flex-col gap-1.5 transition-transform duration-300 pb-[calc(env(safe-area-inset-bottom)+8px)] md:pb-[calc(env(safe-area-inset-bottom)+6px)]"
        >

            {/* Queue Drawer Popover (B4) */}
            {openPanel === 'queue' && (
                <div
                    data-testid="player-queue-panel"
                    className="absolute bottom-full left-2 right-2 sm:left-2 sm:right-auto sm:w-80 mb-2 z-50 bg-white dark:bg-neutral-950 rounded-xl shadow-2xl border border-gray-200 dark:border-neutral-800 p-2.5 fade-in"
                >
                    <div className="flex items-center justify-between mb-2 pb-1.5 border-b border-gray-100 dark:border-neutral-800 px-1">
                        <span className="text-xs font-bold text-slate-700 dark:text-slate-200 flex items-center gap-1.5 truncate">
                            <i className={`fa-solid ${sourceBadgeInfo.icon} text-emerald-600 text-xs`}></i>
                            <span className="truncate">{sourceBadgeInfo.label}</span>
                            {queueCounterLabel && (
                                <span className="text-xs font-mono text-slate-400 shrink-0">
                                    ({queueCounterLabel})
                                </span>
                            )}
                        </span>
                        <button type="button" onClick={() => setOpenPanel(null)} aria-label="Kuyruğu kapat" className="text-gray-400 hover:text-gray-600 p-0.5">
                            <i className="fa-solid fa-xmark text-xs"></i>
                        </button>
                    </div>
                    <div className="max-h-56 overflow-y-auto space-y-1 pr-0.5">
                        {activeQueueList.map((item, idx) => {
                            const isCurrent = Number(item.number) === Number(activeAyah.number);
                            return (
                                <button
                                    key={`q_${item.number}_${idx}`}
                                    type="button"
                                    onClick={() => {
                                        playAyah(item, { forcePlay: true, isAdvance: true });
                                        setOpenPanel(null);
                                    }}
                                    className={`w-full text-left px-2.5 py-1.5 rounded-lg flex items-center justify-between gap-2 text-xs transition-colors ${
                                        isCurrent
                                            ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 font-bold border border-emerald-200 dark:border-emerald-800/60'
                                            : 'text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-neutral-900'
                                    }`}
                                >
                                    <span className="flex items-center gap-2 min-w-0">
                                        <span className="text-xs font-mono text-slate-400 w-5 shrink-0">{idx + 1}.</span>
                                        <span className="truncate">
                                            {item.surahName || `Sure ${item.surahNumber}`} · {item.numberInSurah}. Ayet
                                        </span>
                                    </span>
                                    {isCurrent && <i className="fa-solid fa-volume-high text-xs text-emerald-600 shrink-0"></i>}
                                </button>
                            );
                        })}
                        {playbackSource?.context === 'search' && activeQueueTotal > activeQueueList.length && (
                            <p className="text-xs text-center text-slate-400 pt-1">
                                +{activeQueueTotal - activeQueueList.length} arama sonucu sırası geldikçe otomatik yüklenecek
                            </p>
                        )}
                    </div>
                </div>
            )}

            {/* Popover: Reciter Selector */}
            {openPanel === 'reciter' && (
                <div data-testid="popover-reciter" className="absolute bottom-full mb-2 left-2 right-2 sm:left-2 sm:right-auto sm:w-72 z-50 bg-white dark:bg-neutral-950 border border-gray-200 dark:border-neutral-800 rounded-xl shadow-2xl p-2.5 fade-in">
                    <div className="flex items-center justify-between px-1 pb-2 mb-1.5 border-b border-gray-100 dark:border-neutral-800">
                        <span className="text-xs font-bold text-gray-800 dark:text-gray-100 flex items-center gap-1.5">
                            <i className="fa-solid fa-microphone-lines text-emerald-600"></i> Kâri (Okuyucu) Seç
                        </span>
                        <button onClick={() => setOpenPanel(null)} aria-label="Kâri menüsünü kapat" className="text-gray-400 hover:text-gray-600"><i className="fa-solid fa-xmark text-xs"></i></button>
                    </div>
                    <div className="space-y-1 max-h-56 overflow-y-auto">
                        {RECITERS.map(rec => {
                            const selected = rec.id === activeReciter.id;
                            return (
                                <button
                                    key={rec.id}
                                    type="button"
                                    onClick={() => { changeReciter(rec.id); setOpenPanel(null); }}
                                    className={`w-full text-left px-2.5 py-2 rounded-lg flex items-center justify-between transition-colors ${
                                        selected
                                            ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 font-bold border border-emerald-200 dark:border-emerald-800/60'
                                            : 'hover:bg-gray-100 dark:hover:bg-neutral-900 text-gray-700 dark:text-gray-200'
                                    }`}
                                >
                                    <div className="min-w-0">
                                        <div className="text-xs truncate">{rec.name}</div>
                                        <div className="text-xs text-gray-500 dark:text-slate-400">{rec.style}</div>
                                    </div>
                                    {selected && <i className="fa-solid fa-check text-emerald-600 text-xs shrink-0 ml-2"></i>}
                                </button>
                            );
                        })}
                    </div>
                </div>
            )}

            {/* Popover: Sleep Timer */}
            {openPanel === 'sleep' && (
                <div data-testid="popover-sleep" className="absolute bottom-full mb-2 left-2 right-2 sm:left-auto sm:right-2 sm:w-64 z-50 bg-white dark:bg-neutral-950 border border-gray-200 dark:border-neutral-800 rounded-xl shadow-2xl p-3 fade-in">
                    <div className="flex items-center justify-between pb-2 mb-2 border-b border-gray-100 dark:border-neutral-800">
                        <span className="text-xs font-bold text-gray-800 dark:text-gray-100 flex items-center gap-1.5">
                            <i className="fa-solid fa-moon text-indigo-500"></i> Uyku Zamanlayıcısı
                        </span>
                        <button onClick={() => setOpenPanel(null)} aria-label="Uyku menüsünü kapat" className="text-gray-400 hover:text-gray-600"><i className="fa-solid fa-xmark text-xs"></i></button>
                    </div>
                    <div className="grid grid-cols-2 gap-1.5">
                        {[15, 30, 45, 60].map(mins => (
                            <button
                                key={mins}
                                type="button"
                                onClick={() => { setSleepTimer(mins); setOpenPanel(null); }}
                                className={`py-2 px-2 rounded-lg text-xs font-semibold border transition-colors ${
                                    sleepTimerMode === mins
                                        ? 'bg-indigo-600 text-white border-indigo-600'
                                        : 'bg-gray-50 dark:bg-neutral-900 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-neutral-800 hover:border-indigo-400'
                                }`}
                            >
                                {mins} dakika
                            </button>
                        ))}
                        <button
                            type="button"
                            onClick={() => { setSleepTimer('end_of_surah'); setOpenPanel(null); }}
                            className={`col-span-2 py-2 px-2 rounded-lg text-xs font-semibold border transition-colors ${
                                sleepTimerMode === 'end_of_surah'
                                    ? 'bg-indigo-600 text-white border-indigo-600'
                                    : 'bg-gray-50 dark:bg-neutral-900 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-neutral-800 hover:border-indigo-400'
                            }`}
                        >
                            Sure bitince dur
                        </button>
                        {sleepTimerMode && (
                            <button
                                type="button"
                                onClick={() => { setSleepTimer(null); setOpenPanel(null); }}
                                className="col-span-2 py-1.5 px-2 rounded-lg text-xs font-bold text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 hover:bg-red-100 transition-colors"
                            >
                                Zamanlayıcıyı Kapat
                            </button>
                        )}
                    </div>
                </div>
            )}

            {/* Popover: Hıfz A-B Range Repeat */}
            {openPanel === 'hifz' && (
                <div data-testid="popover-hifz" className="absolute bottom-full mb-2 left-2 right-2 sm:left-auto sm:right-2 sm:w-72 z-50 bg-white dark:bg-neutral-950 border border-gray-200 dark:border-neutral-800 rounded-xl shadow-2xl p-3 fade-in">
                    <div className="flex items-center justify-between pb-2 mb-2.5 border-b border-gray-100 dark:border-neutral-800">
                        <span className="text-xs font-bold text-gray-800 dark:text-gray-100 flex items-center gap-1.5">
                            <i className="fa-solid fa-arrows-left-right-to-line text-amber-500"></i> Hıfz Modu (A–B Tekrar)
                        </span>
                        <button onClick={() => setOpenPanel(null)} aria-label="Hıfz menüsünü kapat" className="text-gray-400 hover:text-gray-600"><i className="fa-solid fa-xmark text-xs"></i></button>
                    </div>
                    <div className="grid grid-cols-2 gap-2 mb-2.5">
                        <label className="text-xs text-gray-600 dark:text-slate-300 font-medium">
                            Başlangıç Ayeti
                            <input
                                type="number"
                                min={1}
                                max={maxAyahsInCurrent}
                                value={hifzStartText}
                                inputMode="numeric"
                                onChange={(e) => setHifzStartText(e.target.value)}
                                onBlur={() => setHifzStartText(t => tidyHifzInput(t, maxAyahsInCurrent))}
                                onKeyDown={(e) => { if (e.key === 'Enter') submitHifzRange(); }}
                                className="mt-1 w-full p-1.5 rounded-lg border border-gray-200 dark:border-neutral-700 bg-gray-50 dark:bg-neutral-900 text-sm font-bold text-center text-gray-800 dark:text-white"
                            />
                        </label>
                        <label className="text-xs text-gray-600 dark:text-slate-300 font-medium">
                            Bitiş Ayeti (max {maxAyahsInCurrent})
                            <input
                                type="number"
                                min={1}
                                max={maxAyahsInCurrent}
                                value={hifzEndText}
                                inputMode="numeric"
                                onChange={(e) => setHifzEndText(e.target.value)}
                                onBlur={() => setHifzEndText(t => tidyHifzInput(t, maxAyahsInCurrent))}
                                onKeyDown={(e) => { if (e.key === 'Enter') submitHifzRange(); }}
                                className="mt-1 w-full p-1.5 rounded-lg border border-gray-200 dark:border-neutral-700 bg-gray-50 dark:bg-neutral-900 text-sm font-bold text-center text-gray-800 dark:text-white"
                            />
                        </label>
                    </div>
                    <div className="mb-3">
                        <div className="text-xs text-gray-500 dark:text-slate-400 mb-1 font-medium">Tekrar Sayısı</div>
                        <div className="grid grid-cols-4 gap-1">
                            {[{ val: 0, label: '∞' }, { val: 3, label: '3x' }, { val: 5, label: '5x' }, { val: 10, label: '10x' }].map(opt => (
                                <button
                                    key={opt.val}
                                    type="button"
                                    onClick={() => setHifzRepeats(opt.val)}
                                    className={`py-1 rounded-lg text-xs font-bold border transition-colors ${
                                        hifzRepeats === opt.val
                                            ? 'bg-amber-500 text-white border-amber-500'
                                            : 'bg-gray-50 dark:bg-neutral-900 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-neutral-800'
                                    }`}
                                >
                                    {opt.label}
                                </button>
                            ))}
                        </div>
                    </div>
                    <div className="flex gap-1.5">
                        <button
                            type="button"
                            onClick={submitHifzRange}
                            className="flex-1 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors"
                        >
                            Aralığı Başlat ({hifzSelection.start}–{hifzSelection.end})
                        </button>
                        {hifzRange && (
                            <button
                                type="button"
                                onClick={() => { clearHifzRange(); setOpenPanel(null); }}
                                className="px-3 py-2 rounded-lg bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 text-xs font-bold hover:bg-red-100"
                            >
                                Kapat
                            </button>
                        )}
                    </div>
                </div>
            )}

            {/* Row 1 (Responsive): Mobile splits cleanly into [Title+Git | Collapse+Close] + [Tools row]; Desktop stays compact inline! */}
            <div className="flex flex-wrap items-center justify-between px-1 gap-x-2 gap-y-1.5">
                <button
                    onClick={scrollToActiveAyah}
                    className="order-1 flex-1 min-w-[165px] text-left group flex items-center gap-1.5 min-h-[32px]"
                    title="Ayete git"
                    aria-label={`${activeAyah.surahName} ${ayahProgressLabel} ayete git`}
                >
                    <h3 className="text-xs sm:text-sm font-bold text-gray-800 dark:text-gray-100 truncate group-hover:text-emerald-600 transition-colors">
                        {activeAyah.surahName} {ayahProgressLabel} Ayet
                    </h3>
                    <span className="text-xs font-medium bg-emerald-50 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400 px-2 py-0.5 rounded-full shrink-0 flex items-center gap-1 border border-emerald-100 dark:border-emerald-800/50">
                        Git <i className="fa-solid fa-location-crosshairs text-[0.65rem]"></i>
                    </span>
                </button>

                <div className="order-2 md:order-3 flex items-center gap-2 shrink-0">
                    <button
                        type="button"
                        onClick={toggleCompact}
                        aria-label="Oynatıcıyı küçült"
                        title="Mini oynatıcıya küçült"
                        className="w-8 h-8 rounded-full bg-gray-100 dark:bg-neutral-900 text-gray-500 dark:text-slate-300 hover:bg-emerald-50 hover:text-emerald-600 flex items-center justify-center shrink-0 transition-colors"
                    >
                        <i className="fa-solid fa-chevron-down text-xs"></i>
                    </button>

                    <button
                        onClick={closePlayer}
                        aria-label="Çaları kapat"
                        className="w-8 h-8 rounded-full bg-red-50 dark:bg-red-950/40 text-red-500 hover:bg-red-100 flex items-center justify-center shrink-0 transition-colors"
                    >
                        <i className="fa-solid fa-xmark text-xs"></i>
                    </button>
                </div>

                <div className="order-3 md:order-2 w-full md:w-auto flex items-center gap-1.5 flex-wrap">
                    <button
                        type="button"
                        data-testid="player-source-badge"
                        onClick={() => togglePanel('queue')}
                        title="Oynatma kaynağını ve sırasını gör"
                        aria-label={`Oynatma kuyruğu: ${sourceBadgeInfo.label}`}
                        className={`inline-flex items-center gap-1 min-h-[2rem] py-1 px-2.5 rounded-full text-xs font-bold border shrink-0 max-w-[11.5rem] sm:max-w-[13rem] transition-colors ${sourceBadgeInfo.cls}`}
                    >
                        <i className={`fa-solid ${sourceBadgeInfo.icon} text-[0.68rem] shrink-0`}></i>
                        <span className="truncate">{sourceBadgeInfo.label}</span>
                        {queueCounterLabel && (
                            <span className="font-mono opacity-75 shrink-0">{queueCounterLabel}</span>
                        )}
                    </button>

                    <button
                        type="button"
                        onClick={() => togglePanel('reciter')}
                        title={`Kâri: ${activeReciter.name}`}
                        aria-label={`Kâri seç: ${activeReciter.name}`}
                        className={`min-h-[2rem] py-1 px-2.5 rounded-full text-xs font-bold flex items-center gap-1 border transition-colors ${
                            openPanel === 'reciter'
                                ? 'bg-emerald-600 text-white border-emerald-600'
                                : 'bg-gray-100 dark:bg-neutral-900 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-neutral-800 hover:border-emerald-400'
                        }`}
                    >
                        <i className="fa-solid fa-microphone-lines text-[0.68rem]"></i>
                        <span className="max-w-[5.5rem] sm:max-w-[7rem] truncate">{activeReciter.shortName}</span>
                    </button>

                    {isReaderPlayback && (
                        <button
                            type="button"
                            onClick={() => togglePanel('hifz')}
                            title="Hıfz A–B Ayet Aralığı Tekrarı"
                            aria-label="Hıfz aralığı ayarla"
                            className={`min-h-[2rem] py-1 px-2.5 rounded-full text-xs font-bold flex items-center gap-1 border transition-colors ${
                                hifzRange
                                    ? 'bg-amber-100 dark:bg-amber-900/40 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-700'
                                    : openPanel === 'hifz'
                                        ? 'bg-amber-500 text-white border-amber-500'
                                        : 'bg-gray-100 dark:bg-neutral-900 text-gray-600 dark:text-gray-300 border-gray-200 dark:border-neutral-800 hover:border-amber-400'
                            }`}
                        >
                            <span>
                                {hifzRange
                                    ? `${hifzRange.startAyah}-${hifzRange.endAyah}${hifzRange.maxRepeats ? ` (${hifzRange.currentPass}/${hifzRange.maxRepeats})` : ''}`
                                    : 'A–B'}
                            </span>
                        </button>
                    )}

                    <button
                        type="button"
                        onClick={() => togglePanel('sleep')}
                        title="Uyku Zamanlayıcısı"
                        aria-label="Uyku zamanlayıcısı"
                        className={`min-h-[2rem] py-1 px-2.5 rounded-full text-xs font-bold flex items-center gap-1 border transition-colors ${
                            sleepTimerMode
                                ? 'bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 border-indigo-300 dark:border-indigo-700'
                                : openPanel === 'sleep'
                                    ? 'bg-indigo-600 text-white border-indigo-600'
                                    : 'bg-gray-100 dark:bg-neutral-900 text-gray-600 dark:text-gray-300 border-gray-200 dark:border-neutral-800 hover:border-indigo-400'
                        }`}
                    >
                        <i className="fa-solid fa-moon text-xs"></i>
                        {sleepTimerMode === 'end_of_surah'
                            ? <span>Sure</span>
                            : sleepEndsAt
                                ? <span className="font-mono">{formatTime(sleepDisplaySec)}</span>
                                : null}
                    </button>
                </div>
            </div>

            {/* Row 2: Progress Bar */}
            <div className="w-full flex items-center gap-2 px-1">
                <span className="text-xs text-gray-500 dark:text-slate-400 font-mono min-w-[2.4rem] text-right">{formatTime(currentTime)}</span>
                <div className="flex-1 py-1.5 flex items-center">
                    <input
                        type="range"
                        min="0"
                        max={duration || 100}
                        value={currentTime}
                        onChange={(e) => seek(Number(e.target.value))}
                        aria-label="Ses ilerleme çubuğu"
                        className="w-full h-2 bg-gray-200 rounded-lg appearance-none cursor-pointer dark:bg-gray-700 accent-emerald-600"
                    />
                </div>
                <span className="text-xs text-gray-500 dark:text-slate-400 font-mono min-w-[2.4rem]">{formatTime(duration)}</span>
            </div>

            {/* Row 3: Transport Controls */}
            <div className="px-1 pb-0.5">
                <div className="flex items-center justify-between w-full gap-2">
                    <div className="flex-1 flex justify-start">
                        <div className="flex items-center bg-gray-100 dark:bg-gray-800 rounded-full overflow-hidden shrink-0 h-8 border border-gray-200 dark:border-neutral-800 shadow-inner">
                            <button onClick={() => setPlaybackRate(prev => Math.round(Math.max(0.5, prev - 0.1) * 10) / 10)} className="w-8 h-full flex items-center justify-center text-sm font-bold text-gray-500 dark:text-slate-300 hover:bg-gray-200 dark:hover:bg-gray-700 hover:text-emerald-600 transition-colors" title="Yavaşlat" aria-label="Oynatma hızını azalt">-</button>
                            <span className="min-w-[2.25rem] px-0.5 text-center text-xs font-bold text-emerald-600 select-none" aria-label={`Oynatma hızı: ${playbackRate}x`}>{playbackRate}x</span>
                            <button onClick={() => setPlaybackRate(prev => Math.round(Math.min(2.0, prev + 0.1) * 10) / 10)} className="w-8 h-full flex items-center justify-center text-sm font-bold text-gray-500 dark:text-slate-300 hover:bg-gray-200 dark:hover:bg-gray-700 hover:text-emerald-600 transition-colors" title="Hızlandır" aria-label="Oynatma hızını artır">+</button>
                        </div>
                    </div>

                    <div className="flex items-center justify-center gap-3 shrink-0">
                        <button onClick={playPrev} aria-label="Önceki ayet" className="w-8 h-8 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-slate-300 hover:text-emerald-600 hover:bg-gray-200 dark:hover:bg-gray-700 flex items-center justify-center transition-colors active:scale-95">
                            <i className="fa-solid fa-backward-step text-xs"></i>
                        </button>
                        <button onClick={() => playAyah(activeAyah, { fromPlayer: true })} aria-label={isPlaying ? 'Dur' : 'Oynat'} className="w-10 h-10 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center shadow-lg active:scale-90 transition-transform">
                            {isPlaying ? <i className="fa-solid fa-pause"></i> : <i className="fa-solid fa-play ml-1"></i>}
                        </button>
                        <button onClick={playNext} aria-label="Sonraki ayet" className="w-8 h-8 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-slate-300 hover:text-emerald-600 hover:bg-gray-200 dark:hover:bg-gray-700 flex items-center justify-center transition-colors active:scale-95">
                            <i className="fa-solid fa-forward-step text-xs"></i>
                        </button>
                    </div>

                    <div className="flex-1 flex justify-end items-center gap-2">
                        <button
                            onClick={() => setAutoScrollEnabled(p => !p)}
                            className={`h-8 px-2.5 rounded-full flex items-center justify-center gap-1.5 transition-colors relative ${
                                autoScrollEnabled
                                    ? 'bg-emerald-100 text-emerald-600 dark:bg-emerald-900/50 dark:text-emerald-400'
                                    : 'bg-gray-100 dark:bg-gray-800 text-gray-400 hover:text-emerald-600 hover:bg-gray-200 dark:hover:bg-gray-700'
                            }`}
                            title={autoScrollEnabled ? 'Otomatik Takip Açık' : 'Otomatik Takip Kapalı'}
                            aria-label="Otomatik Takibi Aç/Kapat"
                            aria-pressed={autoScrollEnabled}
                        >
                            <i className="fa-solid fa-location-arrow text-xs"></i>
                            <span className="text-xs font-medium hidden sm:block">Takip</span>
                        </button>
                        <button
                            onClick={() => setRepeatMode(prev => prev === 'none' ? 'one' : prev === 'one' ? 'all' : 'none')}
                            className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors relative ${
                                repeatMode !== 'none'
                                    ? 'bg-emerald-100 text-emerald-600 dark:bg-emerald-900/50 dark:text-emerald-400'
                                    : 'bg-gray-100 dark:bg-gray-800 text-gray-400 hover:text-emerald-600 hover:bg-gray-200 dark:hover:bg-gray-700'
                            }`}
                            title={repeatMode === 'none' ? 'Tekrar Kapalı' : repeatMode === 'one' ? 'Tek Ayeti Tekrarla' : 'Tüm Listeyi Tekrarla'}
                            aria-label="Tekrar modunu değiştir"
                            aria-pressed={repeatMode !== 'none'}
                        >
                            <i className="fa-solid fa-repeat text-xs"></i>
                            {repeatMode === 'one' && (
                                <span className="absolute text-[0.55rem] font-bold bottom-1 right-1.5 bg-white dark:bg-black rounded-full w-3 h-3 flex items-center justify-center leading-none border border-emerald-100 dark:border-neutral-800">1</span>
                            )}
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default PlayerBar;
