import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuranPrefs, useQuranData, useQuranAudio } from '../QuranContext.jsx';
import { getArabicFontMeta } from '../constants.js';
import { isAnomalousWordJump, markProgrammaticScroll, scrollActiveWordIntoView } from '../scrollUtils.js';
import { findActiveWordIndex, splitVerseIntoWords } from '../tajweedParser.js';

/**
 * Renders an Arabic Quran verse with:
 *  - Optional color-coded Tajweed markup (quran-tajweed)
 *  - Selectable Arabic font (Amiri / Scheherazade New / Noto Naskh Arabic)
 *  - Zero-rerender local requestAnimationFrame Word-by-Word audio highlight (all 6 reciters)
 *  - Ezber Testi (Hıfz Maskeleme): blur words until individually tapped
 *  - Tap-a-word Turkish meaning tooltip (when not actively playing) OR tap-a-word seek (when playing)
 */
const ArabicVerseText = React.memo(({
    rawText,
    surahNumber,
    numberInSurah,
    isTajweed = false,
    isActive = false,
    isPlaying = false,
    fontSize = 18,
    inline = false,
    forceRevealAll = false
}) => {
    const { viewPrefs } = useQuranPrefs();
    const { wbwBySurah, loadWbwForSurah } = useQuranData();
    const { audioRef, getVerseWordSegments, seekToWord, segmentsReadyVersion, autoScrollEnabled } = useQuranAudio();

    const wordHighlightEnabled = viewPrefs?.wordHighlight !== false;
    const hifzBlurMode = !!viewPrefs?.hifzBlurMode;
    const wbwTooltipEnabled = viewPrefs?.wbwTooltip !== false;
    const fontFamily = getArabicFontMeta(viewPrefs?.arabicFont).fontFamily;

    const words = useMemo(
        () => splitVerseIntoWords(rawText, { isTajweed, verseKey: `${Number(surahNumber)}:${Number(numberInSurah)}` }),
        [rawText, isTajweed, surahNumber, numberInSurah]
    );

    const [activeWordIdx, setActiveWordIdx] = useState(null);
    const activeWordRef = useRef(null);
    const [revealedWords, setRevealedWords] = useState(() => new Set());
    const [selectedWordIdx, setSelectedWordIdx] = useState(null);
    const [loadingWbw, setLoadingWbw] = useState(false);
    const mountedRef = useRef(true);
    const wbwReqIdRef = useRef(0);
    const verseRootRef = useRef(null);
    const lastCoherentWordRef = useRef(null);
    const lastScrollAudioTimeRef = useRef(null);
    const anomalyClusterRef = useRef({ lastIdx: null, streak: 0 });
    const explicitSeekUntilRef = useRef(0);

    useEffect(() => {
        lastCoherentWordRef.current = null;
        lastScrollAudioTimeRef.current = null;
        anomalyClusterRef.current = { lastIdx: null, streak: 0 };
        explicitSeekUntilRef.current = 0;
    }, [isActive, surahNumber, numberInSurah]);

    useEffect(() => () => { mountedRef.current = false; }, []);

    // Reset per-word reveal when blur mode toggles or ayah changes
    useEffect(() => {
        if (!hifzBlurMode) setRevealedWords(new Set());
    }, [hifzBlurMode, surahNumber, numberInSurah]);

    // Close WBW tooltip when playback starts or ayah changes
    useEffect(() => {
        setSelectedWordIdx(null);
    }, [surahNumber, numberInSurah, isPlaying]);

    // Close WBW tooltip on Escape when open
    useEffect(() => {
        if (!selectedWordIdx) return;
        const onKeyDown = (e) => { if (e.key === 'Escape') setSelectedWordIdx(null); };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [selectedWordIdx]);

    useEffect(() => {
        if (!isActive || !isPlaying || !wordHighlightEnabled) {
            if (activeWordRef.current !== null) {
                activeWordRef.current = null;
                setActiveWordIdx(null);
            }
            return;
        }

        let rafId = null;
        let retryTimer = null;
        let stopped = false;

        const tick = () => {
            if (stopped) return;
            const audio = audioRef?.current;
            const segments = getVerseWordSegments?.(surahNumber, numberInSurah);
            if (audio && segments && segments.length > 0) {
                const idx = findActiveWordIndex(segments, audio.currentTime);
                if (idx !== activeWordRef.current) {
                    activeWordRef.current = idx;
                    setActiveWordIdx(idx);
                }
                rafId = requestAnimationFrame(tick);
            } else {
                if (activeWordRef.current !== null) {
                    activeWordRef.current = null;
                    setActiveWordIdx(null);
                }
                // Back off to 400ms polling when word segments are absent (e.g. Per-Ayah / Playlist / Notes / Search)
                // instead of spinning a 60fps RAF loop needlessly!
                retryTimer = setTimeout(() => {
                    retryTimer = null;
                    if (!stopped) rafId = requestAnimationFrame(tick);
                }, 400);
            }
        };

        rafId = requestAnimationFrame(tick);
        return () => {
            stopped = true;
            if (rafId != null) cancelAnimationFrame(rafId);
            if (retryTimer != null) clearTimeout(retryTimer);
        };
    }, [isActive, isPlaying, wordHighlightEnabled, audioRef, getVerseWordSegments, surahNumber, numberInSurah, segmentsReadyVersion]);

    // In long ayahs, smoothly scroll `#main-scroll` when active highlighted word exits the unobstructed viewport band
    useEffect(() => {
        if (!isActive || !isPlaying || !autoScrollEnabled || activeWordIdx == null) return;
        const wordEl = verseRootRef.current?.querySelector(`[data-word-index="${activeWordIdx}"]`);
        if (!wordEl) return;

        const rawTime = audioRef?.current?.currentTime;
        const curTime = Number.isFinite(rawTime) ? rawTime : null;
        const deltaTimeSec = (curTime !== null && Number.isFinite(lastScrollAudioTimeRef.current))
            ? Math.abs(curTime - lastScrollAudioTimeRef.current)
            : 0;
        const isExplicitSeek = Date.now() <= explicitSeekUntilRef.current;

        if (isAnomalousWordJump({
            prevWordIdx: lastCoherentWordRef.current,
            nextWordIdx: activeWordIdx,
            deltaTimeSec,
            isExplicitSeek
        })) {
            const cluster = anomalyClusterRef.current;
            const nextStreak = (cluster.lastIdx != null && Math.abs(activeWordIdx - cluster.lastIdx) <= 4)
                ? cluster.streak + 1
                : 1;
            anomalyClusterRef.current = { lastIdx: activeWordIdx, streak: nextStreak };
            if (nextStreak < 4) return;
        }

        anomalyClusterRef.current = { lastIdx: null, streak: 0 };
        lastCoherentWordRef.current = activeWordIdx;
        if (curTime !== null) lastScrollAudioTimeRef.current = curTime;
        scrollActiveWordIntoView(wordEl, { behavior: 'smooth' });
    }, [activeWordIdx, isActive, isPlaying, autoScrollEnabled, audioRef]);

    const handleWordClick = async (e, wordIndex, isBlurred) => {
        // 1. In Ezber Testi blur mode, first tap reveals the hidden word
        if (isBlurred) {
            e.stopPropagation();
            setRevealedWords(prev => {
                const next = new Set(prev);
                next.add(wordIndex);
                return next;
            });
            return;
        }

        // 2. While active audio is playing, tap seeks directly to that word
        if (isActive && isPlaying && wordHighlightEnabled) {
            e.stopPropagation();
            explicitSeekUntilRef.current = Date.now() + 1500;
            seekToWord?.(surahNumber, numberInSurah, wordIndex);
            return;
        }

        // 3. In Card Mode (non-inline), tap shows Turkish Word-by-Word meaning tooltip!
        if (!inline && wbwTooltipEnabled) {
            e.stopPropagation();
            markProgrammaticScroll(250);
            if (selectedWordIdx === wordIndex) {
                setSelectedWordIdx(null);
                return;
            }
            setSelectedWordIdx(wordIndex);
            if (!wbwBySurah?.[surahNumber]?.[numberInSurah]) {
                const reqId = ++wbwReqIdRef.current;
                setLoadingWbw(true);
                try {
                    await loadWbwForSurah?.(surahNumber);
                } finally {
                    if (mountedRef.current && reqId === wbwReqIdRef.current) {
                        setLoadingWbw(false);
                    }
                }
            }
        }
    };

    const content = words.map((word, idx) => {
        const isHighlighted = isActive && wordHighlightEnabled && activeWordIdx === word.wordIndex;
        const isBlurred = hifzBlurMode && !forceRevealAll && !revealedWords.has(word.wordIndex);
        const isWbwSelected = !inline && selectedWordIdx === word.wordIndex;
        const isInteractive = isBlurred || (isActive && isPlaying && wordHighlightEnabled) || (!inline && wbwTooltipEnabled);

        return (
            <React.Fragment key={word.wordIndex}>
                <span
                    data-word-index={word.wordIndex}
                    data-word-active={isHighlighted ? 'true' : undefined}
                    data-hifz-blurred={isBlurred ? 'true' : undefined}
                    onClick={isInteractive ? (e) => handleWordClick(e, word.wordIndex, isBlurred) : undefined}
                    title={isBlurred ? 'Kelimeyi açmak için dokun' : (!inline && wbwTooltipEnabled && !isPlaying ? 'Kelime manasını gör' : undefined)}
                    className={`${
                        isBlurred
                            ? 'blur-[6px] opacity-60 hover:blur-[3px] select-none cursor-pointer rounded px-0.5 -mx-0.5 transition-all duration-150'
                            : isHighlighted
                                ? 'bg-emerald-200/90 dark:bg-emerald-700/65 text-emerald-950 dark:text-white rounded px-1 -mx-1 transition-colors duration-100'
                                : isWbwSelected
                                    ? 'bg-amber-200/80 dark:bg-amber-800/60 text-amber-950 dark:text-amber-100 rounded px-1 -mx-1 cursor-pointer transition-colors duration-100'
                                    : isInteractive
                                        ? 'hover:bg-emerald-100/70 dark:hover:bg-emerald-900/40 rounded cursor-pointer transition-colors duration-100'
                                        : ''
                    }`}
                >
                    {isTajweed
                        ? word.tokens.map((tok, ti) => (
                            tok.code ? (
                                <span
                                    key={ti}
                                    data-tajweed={tok.code}
                                    title={tok.label}
                                    className={tok.className}
                                >
                                    {tok.text}
                                </span>
                            ) : (
                                <React.Fragment key={ti}>{tok.text}</React.Fragment>
                            )
                        ))
                        : word.tokens.map(t => t.text).join('')
                    }
                </span>
                {idx < words.length - 1 ? ' ' : ''}
            </React.Fragment>
        );
    });

    if (inline) {
        return <span ref={verseRootRef} className="font-arabic" style={{ fontFamily }}>{content}</span>;
    }

    const activeWbwEntry = selectedWordIdx ? wbwBySurah?.[surahNumber]?.[numberInSurah]?.[selectedWordIdx] : null;
    const selectedWordObj = selectedWordIdx ? words.find(w => w.wordIndex === selectedWordIdx) : null;
    const fallbackWordAr = selectedWordObj ? selectedWordObj.tokens.map(t => t.text).join('') : '';

    return (
        <div ref={verseRootRef}>
            <p
                className="font-arabic text-slate-800 dark:text-slate-100"
                style={{ fontFamily, fontSize: `${fontSize + 12}px` }}
            >
                {content}
            </p>

            {/* Word-by-Word Turkish Meaning Popover Strip */}
            {selectedWordIdx && (
                <div
                    dir="ltr"
                    data-testid="wbw-tooltip"
                    onClick={(e) => e.stopPropagation()}
                    className="mt-2.5 p-2.5 rounded-xl bg-amber-50/90 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 flex items-center justify-between gap-3 text-left fade-in"
                >
                    <div className="flex items-center gap-3 min-w-0">
                        <span
                            className="text-xl text-slate-900 dark:text-slate-100 bg-white dark:bg-black px-2.5 py-1 rounded-lg border border-amber-200/70 dark:border-amber-900/50 shrink-0"
                            style={{ fontFamily }}
                            dir="rtl"
                        >
                            {activeWbwEntry?.ar || fallbackWordAr}
                        </span>
                        <div className="min-w-0">
                            {loadingWbw ? (
                                <span className="text-xs text-amber-700 dark:text-amber-300 flex items-center gap-1.5">
                                    <i className="fa-solid fa-circle-notch fa-spin"></i> Kelime manası yükleniyor...
                                </span>
                            ) : activeWbwEntry ? (
                                <>
                                    <div className="text-sm sm:text-base font-bold text-emerald-800 dark:text-emerald-300 leading-snug">
                                        {activeWbwEntry.tr || 'Anlam bulunamadı'}
                                    </div>
                                    {activeWbwEntry.translit && (
                                        <div className="text-sm sm:text-[0.9375rem] italic text-slate-600 dark:text-slate-300 mt-0.5 leading-snug">
                                            {activeWbwEntry.translit}
                                        </div>
                                    )}
                                </>
                            ) : (
                                <div className="text-xs text-slate-500 dark:text-slate-400">
                                    Kelime manası şu an alınamadı (çevrimdışı olabilirsiniz).
                                </div>
                            )}
                        </div>
                    </div>
                    <button
                        type="button"
                        onClick={() => {
                            markProgrammaticScroll(250);
                            setSelectedWordIdx(null);
                        }}
                        aria-label="Kelime manasını kapat"
                        className="w-7 h-7 rounded-full bg-white/80 dark:bg-black/40 text-slate-500 hover:text-red-500 flex items-center justify-center shrink-0"
                    >
                        <i className="fa-solid fa-xmark text-xs"></i>
                    </button>
                </div>
            )}
        </div>
    );
});

export default ArabicVerseText;
