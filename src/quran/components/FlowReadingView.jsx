import React, { useState, useEffect, useMemo } from 'react';
import { useQuranPrefs, useQuranData, useQuranAudio } from '../QuranContext.jsx';
import { ARABIC_SCRIPTS, BISMILLAH_PREFIX, TRANSLATIONS_META, getArabicFontMeta } from '../constants.js';
import { getSajdahLabel } from '../sajdahAndCollections.js';
import { TAJWEED_LEGEND, stripBismillahPrefix, toArabicDigits } from '../tajweedParser.js';
import ArabicVerseText from './ArabicVerseText.jsx';

const INITIAL_FLOW_LIMIT = 40;

const FlowReadingView = ({ ayahs }) => {
    const { fontSize, viewPrefs, setViewPrefs, openShareCard } = useQuranPrefs();
    const { activeSurah, scriptTexts, loadingScript, displayLimit } = useQuranData();
    const { activeAyah, isPlaying, playAyah, hifzRange, playbackSource } = useQuranAudio();

    const [flowLimit, setFlowLimit] = useState(INITIAL_FLOW_LIMIT);

    useEffect(() => {
        setFlowLimit(INITIAL_FLOW_LIMIT);
    }, [activeSurah?.number]);

    // Sync flowLimit upward when direct jumps (search, Mushaf page, lesson bridge) expand displayLimit
    useEffect(() => {
        if (displayLimit > flowLimit) {
            setFlowLimit(Math.min(ayahs.length || displayLimit, displayLimit + 10));
        }
    }, [displayLimit, ayahs.length, flowLimit]);

    // Auto-expand flowLimit ONLY when playback originates from Reader (zero cross-view leak from playlists/notes/search)
    useEffect(() => {
        if (playbackSource?.context !== 'reader' || !activeAyah || !ayahs.length) return;
        const idx = ayahs.findIndex(a => a.number === activeAyah.number);
        if (idx !== -1 && idx >= flowLimit) {
            setFlowLimit(Math.min(ayahs.length, idx + 20));
        }
    }, [playbackSource?.context, activeAyah, ayahs, flowLimit]);

    const visibleAyahs = useMemo(() => ayahs.slice(0, flowLimit), [ayahs, flowLimit]);

    const scriptId = viewPrefs?.arabicScript || 'simple';
    const isTajweed = scriptId === 'tajweed' && !!scriptTexts;
    const scriptMeta = ARABIC_SCRIPTS.find(s => s.id === scriptId) || ARABIC_SCRIPTS[0];
    const arabicFontFamily = getArabicFontMeta(viewPrefs?.arabicFont).fontFamily;

    const primaryMealMeta = useMemo(() => {
        const enabled = TRANSLATIONS_META.find(t => viewPrefs?.translations?.[t.key]);
        return enabled || TRANSLATIONS_META[0];
    }, [viewPrefs?.translations]);

    const showBismillahBanner = activeSurah && activeSurah.number !== 1 && activeSurah.number !== 9;
    const flowShowMeal = viewPrefs?.flowShowMeal !== false;

    const cleanMealText = (txt) => String(txt || '').replace(/\[\d+\]|\(\d+\)/g, '').replace(/\s+/g, ' ').trim();

    if (!ayahs || ayahs.length === 0) return null;

    return (
        <div data-testid="flow-reading-view" className="space-y-5 fade-in">
            {/* Compact Mushaf Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-neutral-950 border border-slate-200 dark:border-neutral-800 rounded-xl px-3.5 py-2 shadow-sm">
                <div className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
                    <span className="inline-flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
                        <i className="fa-solid fa-book-open-reader"></i>
                        Mushaf Akış Modu
                    </span>
                    <span className="text-slate-300 dark:text-neutral-700">•</span>
                    <span className="text-xs bg-slate-100 dark:bg-neutral-900 px-2 py-0.5 rounded-full border border-slate-200 dark:border-neutral-800">
                        {scriptMeta.label}
                    </span>
                    {loadingScript && (
                        <i className="fa-solid fa-circle-notch fa-spin text-emerald-500 text-xs" aria-label="Hat yükleniyor"></i>
                    )}
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                    <button
                        type="button"
                        aria-pressed={!!viewPrefs?.hifzBlurMode}
                        onClick={() => setViewPrefs(prev => ({ ...prev, hifzBlurMode: !prev.hifzBlurMode }))}
                        className={`text-xs font-semibold px-2.5 py-1 rounded-full border transition-colors ${
                            viewPrefs?.hifzBlurMode
                                ? 'bg-amber-600 text-white border-amber-600'
                                : 'bg-slate-50 dark:bg-neutral-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-neutral-800'
                        }`}
                    >
                        <i className={`fa-solid ${viewPrefs?.hifzBlurMode ? 'fa-eye-slash' : 'fa-eye'} mr-1`}></i>
                        Ezber Testi
                    </button>
                    <button
                        type="button"
                        aria-pressed={flowShowMeal}
                        onClick={() => setViewPrefs(prev => ({ ...prev, flowShowMeal: !flowShowMeal }))}
                        className={`text-xs font-semibold px-2.5 py-1 rounded-full border transition-colors ${
                            flowShowMeal
                                ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                                : 'bg-slate-50 dark:bg-neutral-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-neutral-800'
                        }`}
                    >
                        {flowShowMeal ? 'Arapça + Meal' : 'Sadece Arapça'}
                    </button>
                    <button
                        type="button"
                        onClick={() => setViewPrefs(prev => ({ ...prev, readingMode: 'card' }))}
                        className="text-xs font-semibold px-2.5 py-1 rounded-full border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-900 text-slate-600 dark:text-slate-300 hover:border-emerald-400 hover:text-emerald-600 transition-colors"
                    >
                        Kart Modu
                    </button>
                </div>
            </div>

            {/* Tajweed Color Legend */}
            {scriptId === 'tajweed' && (
                <div data-testid="tajweed-legend" className="flex flex-wrap items-center justify-center gap-x-3 gap-y-1 px-3 py-2 rounded-xl bg-white dark:bg-neutral-950 border border-slate-200 dark:border-neutral-800 text-xs text-slate-600 dark:text-slate-300">
                    {TAJWEED_LEGEND.map(item => (
                        <span key={item.label} className="inline-flex items-center gap-1.5">
                            <span className={`w-2.5 h-2.5 rounded-full ${item.dotClass}`}></span>
                            <span>{item.label}</span>
                        </span>
                    ))}
                </div>
            )}

            {/* Continuous Arabic Mushaf Page */}
            <section
                aria-label="Mushaf Arapça Akışı"
                className="bg-[#fffdf8] dark:bg-neutral-950 border border-amber-200/70 dark:border-neutral-800 rounded-2xl shadow-sm px-5 py-6 sm:px-9 sm:py-8"
            >
                {showBismillahBanner && (
                    <div
                        className="text-center mb-6 pb-4 border-b border-amber-200/50 dark:border-neutral-800 font-arabic text-emerald-700 dark:text-emerald-400"
                        dir="rtl"
                        style={{ fontFamily: arabicFontFamily, fontSize: `${Math.round(fontSize * 1.65)}px` }}
                    >
                        {BISMILLAH_PREFIX}
                    </div>
                )}

                <div
                    dir="rtl"
                    className="text-right sm:text-justify text-slate-900 dark:text-slate-100 leading-[2.45]"
                    style={{ fontFamily: arabicFontFamily, fontSize: `${fontSize + 11}px` }}
                >
                    {visibleAyahs.map((ayah) => {
                        const rawArabic = (scriptId !== 'simple' && scriptTexts?.[ayah.numberInSurah])
                            ? scriptTexts[ayah.numberInSurah]
                            : ayah.text;
                        const { text: displayArabic } = stripBismillahPrefix(rawArabic, ayah.surahNumber, ayah.numberInSurah);
                        const sajdahLabel = getSajdahLabel(ayah.surahNumber, ayah.numberInSurah);

                        const isActive = playbackSource?.context === 'reader' && activeAyah?.number === ayah.number;
                        const isInHifzRange = !!(
                            hifzRange
                            && Number(hifzRange.surahNumber) === Number(ayah.surahNumber)
                            && Number(ayah.numberInSurah) >= hifzRange.startAyah
                            && Number(ayah.numberInSurah) <= hifzRange.endAyah
                        );

                        return (
                            <span
                                key={ayah.number}
                                id={`ayah-${ayah.number}`}
                                onClick={() => playAyah(ayah, { context: 'reader' })}
                                title={`${ayah.surahName} ${ayah.numberInSurah}. Ayet — Dinlemek için dokun`}
                                className={`inline cursor-pointer rounded-lg transition-colors duration-200 ${
                                    isActive
                                        ? 'bg-emerald-100/80 dark:bg-emerald-900/40 px-1 py-0.5'
                                        : isInHifzRange
                                            ? 'bg-amber-100/50 dark:bg-amber-900/20 px-0.5'
                                            : 'hover:bg-amber-100/40 dark:hover:bg-neutral-900'
                                }`}
                            >
                                <ArabicVerseText
                                    inline
                                    rawText={displayArabic}
                                    surahNumber={ayah.surahNumber}
                                    numberInSurah={ayah.numberInSurah}
                                    isTajweed={isTajweed}
                                    isActive={isActive}
                                    isPlaying={isPlaying}
                                    fontSize={fontSize}
                                />
                                <span
                                    data-ayah-rosette={ayah.numberInSurah}
                                    className="inline-block mx-1.5 text-emerald-700 dark:text-emerald-400 select-none"
                                    style={{ fontSize: `${Math.max(16, Math.round((fontSize + 8) * 0.82))}px` }}
                                >
                                    {sajdahLabel ? '۩ ' : ''}﴿{toArabicDigits(ayah.numberInSurah)}﴾
                                </span>{' '}
                            </span>
                        );
                    })}
                </div>

                <p className="mt-5 pt-3 border-t border-amber-200/50 dark:border-neutral-800 text-xs text-center text-slate-400 dark:text-slate-500">
                    Herhangi bir ayete dokunarak tilaveti başlatabilir, çalan ayette kelimeye dokunarak o kelimeye atlayabilirsiniz.
                </p>
            </section>

            {/* Continuous Flowing Turkish Meal (Optional) */}
            {flowShowMeal && (
                <section
                    aria-label="Kesintisiz Meal Akışı"
                    className="bg-white dark:bg-neutral-950 border border-slate-200 dark:border-neutral-800 rounded-2xl shadow-sm px-5 py-6 sm:px-8 sm:py-7"
                >
                    <div className="flex items-center justify-between mb-4 pb-2.5 border-b border-slate-100 dark:border-neutral-800">
                        <h3 className="text-xs font-bold uppercase tracking-wider text-emerald-700 dark:text-emerald-400">
                            {primaryMealMeta.label} Meali
                        </h3>
                        <span className="text-xs text-slate-400 dark:text-slate-500">
                            {visibleAyahs.length} / {ayahs.length} Ayet
                        </span>
                    </div>

                    <div className="space-y-3 leading-relaxed text-slate-700 dark:text-slate-200" style={{ fontSize: `${fontSize}px` }}>
                        {visibleAyahs.map((ayah) => {
                            const isActive = playbackSource?.context === 'reader' && activeAyah?.number === ayah.number;
                            return (
                                <div
                                    key={`meal-${ayah.number}`}
                                    onClick={() => playAyah(ayah, { context: 'reader' })}
                                    className={`group flex items-start gap-2.5 px-2.5 py-1.5 -mx-2.5 rounded-xl cursor-pointer transition-colors ${
                                        isActive
                                            ? 'bg-emerald-50 dark:bg-emerald-950/40 text-slate-900 dark:text-white'
                                            : 'hover:bg-slate-50 dark:hover:bg-neutral-900/70'
                                    }`}
                                >
                                    <span className={`mt-1 shrink-0 min-w-[1.5rem] h-6 px-1.5 rounded-full text-xs font-bold flex items-center justify-center ${
                                        isActive
                                            ? 'bg-emerald-600 text-white'
                                            : 'bg-emerald-100/80 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300'
                                    }`}>
                                        {ayah.numberInSurah}
                                    </span>
                                    <p className="flex-1 min-w-0">
                                        {cleanMealText(ayah[primaryMealMeta.key] || ayah.diyanet)}
                                    </p>
                                    <button
                                        type="button"
                                        onClick={(e) => { e.stopPropagation(); openShareCard(ayah); }}
                                        aria-label={`${ayah.numberInSurah}. ayeti görsel kart olarak paylaş`}
                                        title="Görsel Kart Paylaş"
                                        className="shrink-0 w-7 h-7 rounded-full flex items-center justify-center text-slate-400 hover:text-emerald-600 hover:bg-emerald-100/70 dark:hover:bg-emerald-900/40 opacity-70 sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 transition-opacity"
                                    >
                                        <i className="fa-solid fa-share-nodes text-xs"></i>
                                    </button>
                                </div>
                            );
                        })}
                    </div>
                </section>
            )}

            {/* Progressive Load More for long Surahs (e.g., Baqarah) */}
            {flowLimit < ayahs.length && (
                <div className="flex flex-wrap justify-center gap-2 pt-1">
                    <button
                        type="button"
                        onClick={() => setFlowLimit(prev => Math.min(ayahs.length, prev + 40))}
                        className="px-4 py-2 rounded-full bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-sm transition-colors"
                    >
                        Sonraki 40 Ayeti Göster ({flowLimit}/{ayahs.length})
                    </button>
                    <button
                        type="button"
                        onClick={() => setFlowLimit(ayahs.length)}
                        className="px-4 py-2 rounded-full bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-700 text-slate-700 dark:text-slate-200 hover:border-emerald-400 text-xs font-semibold transition-colors"
                    >
                        Tüm Sureyi Göster
                    </button>
                </div>
            )}
        </div>
    );
};

export default FlowReadingView;
