import React, { useState, useEffect, useMemo, useRef } from 'react';
import { useQuranPrefs, useQuranDownload, useQuranData, useQuranAudio } from '../QuranContext.jsx';
import { JUZ_DATA, REVELATION_ORDER_MAP, getSurahNameAR, getSurahNameTR } from '../constants.js';
import { describeFullTextPackage, formatBytes, getStorageEstimate, isFullTextPackageComplete, listSurahsOfOtherReciters } from '../offlineManager.js';
import { useModalBackHandler } from '../useModalBackHandler.js';

const SidebarBody = ({ onNavigateDone }) => {
    const {
        sortType, setSortType, hatimSurahs, toggleSurahRead, resetHatim, hatimStats,
        readingStats, todayStats, readingStreak, hatimPlan,
        offlineManifest, offlineSummary, fullTextOffline,
        downloadSurahOffline, downloadFullQuranText, clearFullTextOfflineData, downloadFullQuranAudioPack, cancelBulkDownload,
        deleteOfflineSurah, clearOfflineSurahs
    } = useQuranPrefs();
    const { downloadingSurah, bulkDownload } = useQuranDownload();
    const { sortedSurahs, surahs, activeSurah, fetchSurah, jumpToJuz, jumpToPage } = useQuranData();
    const { activeReciter } = useQuranAudio();

    const [tab, setTab] = useState('surahs'); // 'surahs' | 'juz' | 'offline'
    const [pageInput, setPageInput] = useState('');
    const [storageInfo, setStorageInfo] = useState(null);
    const [showFullAudioConfirm, setShowFullAudioConfirm] = useState(false);
    const [includeExtras, setIncludeExtras] = useState(false);
    const [confirmResetHatim, setConfirmResetHatim] = useState(false);
    const [confirmClearAudio, setConfirmClearAudio] = useState(false);
    const [confirmClearFullText, setConfirmClearFullText] = useState(false);
    const [confirmReplaceAudio, setConfirmReplaceAudio] = useState(false);
    const readSet = useMemo(() => new Set(hatimSurahs), [hatimSurahs]);
    const offlineEntries = useMemo(
        () => Object.values(offlineManifest || {}).sort((a, b) => a.surahNumber - b.surahNumber),
        [offlineManifest]
    );
    // Recordings are kept per surah: downloading a pack in another voice replaces these
    const otherReciterEntries = useMemo(
        () => listSurahsOfOtherReciters(offlineManifest, activeReciter.id),
        [offlineManifest, activeReciter.id]
    );
    const activeReciterCount = offlineEntries.length - otherReciterEntries.length;
    const otherReciterNames = [...new Set(otherReciterEntries.map(e => e.reciterName).filter(Boolean))].join(', ');
    const fullTextComplete = isFullTextPackageComplete(fullTextOffline);
    useEffect(() => { setConfirmReplaceAudio(false); }, [activeReciter.id, tab]);

    useEffect(() => {
        if (tab !== 'offline') return;
        let cancelled = false;
        getStorageEstimate().then((info) => {
            if (!cancelled) setStorageInfo(info);
        }).catch(() => {});
        return () => { cancelled = true; };
    }, [tab, offlineSummary.count, fullTextOffline]);

    const handlePageSubmit = (e) => {
        e.preventDefault();
        const num = parseInt(pageInput, 10);
        if (num >= 1 && num <= 604) {
            jumpToPage(num);
            setPageInput('');
            onNavigateDone?.();
        }
    };

    return (
        <div className="flex flex-col h-full">
            {/* Sticky Top Controls: Tabs + Hatim Progress */}
            <div className="p-3 border-b border-slate-200 dark:border-neutral-800 bg-white dark:bg-black sticky top-0 z-10 space-y-2.5">
                {/* Hatim Progress Bar */}
                <div className="bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-100 dark:border-emerald-900/50 rounded-lg p-2.5">
                    <div className="flex items-center justify-between gap-1 text-xs mb-1">
                        <span className="font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-1 min-w-0 truncate">
                            <i className="fa-solid fa-award text-xs shrink-0"></i> Hatim Takibi
                        </span>
                        <span className="font-mono text-emerald-700 dark:text-emerald-400 font-bold shrink-0">
                            {hatimStats.readCount}/114 ({hatimStats.percent}%)
                        </span>
                    </div>
                    <div className="w-full h-1.5 bg-emerald-200/70 dark:bg-neutral-800 rounded-full overflow-hidden">
                        <div
                            className="h-full bg-emerald-600 dark:bg-emerald-500 transition-all duration-300 rounded-full"
                            style={{ width: `${hatimStats.percent}%` }}
                        />
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-xs text-emerald-800/85 dark:text-emerald-300/85">
                        <span>Bugün: <strong>{todayStats.ayahs}/{readingStats.dailyGoalAyahs}</strong> ayet{readingStreak > 0 ? ` · ${readingStreak}g seri` : ''}</span>
                        <span title="30 günde hatim için günlük önerilen sayfa">30g: ~{hatimPlan.pagesPerDayFor30Days}s</span>
                    </div>
                    {hatimStats.readCount > 0 && (
                        <div className="flex justify-end items-center gap-1.5 mt-1">
                            {confirmResetHatim ? (
                                <>
                                    <span className="text-xs text-red-600 dark:text-red-400 font-semibold">Sıfırlansın mı?</span>
                                    <button
                                        type="button"
                                        onClick={() => { resetHatim(); setConfirmResetHatim(false); }}
                                        className="text-xs px-2 py-0.5 rounded bg-red-600 text-white font-bold hover:bg-red-700"
                                    >
                                        Evet
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setConfirmResetHatim(false)}
                                        className="text-xs px-2 py-0.5 rounded bg-slate-200 dark:bg-neutral-800 text-slate-600 dark:text-slate-300 font-semibold"
                                    >
                                        Vazgeç
                                    </button>
                                </>
                            ) : (
                                <button
                                    type="button"
                                    onClick={() => setConfirmResetHatim(true)}
                                    className="text-xs text-slate-500 hover:text-red-500 transition-colors"
                                >
                                    Sıfırla
                                </button>
                            )}
                        </div>
                    )}
                </div>

                {/* Tabs: Sureler / Cüz & Sayfa / Çevrimdışı */}
                <div className="flex gap-1 bg-slate-100 dark:bg-neutral-900 p-1 rounded-lg">
                    <button
                        type="button"
                        onClick={() => setTab('surahs')}
                        className={`flex-auto min-w-0 py-1.5 px-1.5 text-xs font-bold rounded-md transition-colors truncate ${
                            tab === 'surahs'
                                ? 'bg-white dark:bg-black text-emerald-700 dark:text-emerald-400 shadow-sm'
                                : 'text-slate-500 dark:text-slate-400 hover:text-slate-700'
                        }`}
                    >
                        Sureler
                    </button>
                    <button
                        type="button"
                        onClick={() => setTab('juz')}
                        className={`flex-auto min-w-0 py-1.5 px-1.5 text-xs font-bold rounded-md transition-colors truncate ${
                            tab === 'juz'
                                ? 'bg-white dark:bg-black text-emerald-700 dark:text-emerald-400 shadow-sm'
                                : 'text-slate-500 dark:text-slate-400 hover:text-slate-700'
                        }`}
                    >
                        Cüz & Sayfa
                    </button>
                    <button
                        type="button"
                        onClick={() => setTab('offline')}
                        className={`flex-auto min-w-0 py-1.5 px-1.5 text-xs font-bold rounded-md transition-colors flex items-center justify-center gap-1 ${
                            tab === 'offline'
                                ? 'bg-white dark:bg-black text-teal-700 dark:text-teal-400 shadow-sm'
                                : 'text-slate-500 dark:text-slate-400 hover:text-slate-700'
                        }`}
                    >
                        <span className="truncate">Çevrimdışı</span>
                        {offlineSummary.count > 0 ? (
                            <span className="px-1 rounded-full bg-teal-600 text-white text-[0.65rem] leading-tight shrink-0">{offlineSummary.count}</span>
                        ) : fullTextOffline ? (
                            <i className="fa-solid fa-circle-check text-emerald-600 dark:text-emerald-400 text-[0.65rem] shrink-0" title="114 Sure Metin & Tefsir Hazır"></i>
                        ) : null}
                    </button>
                </div>

                {tab === 'surahs' ? (
                    <div className="flex justify-between items-center">
                        <span className="text-xs font-bold text-slate-600 dark:text-slate-300">
                            <i className="fa-solid fa-book-open text-emerald-600 mr-1.5"></i>114 Sure
                        </span>
                        <button
                            onClick={() => setSortType(prev => prev === 'mushaf' ? 'revelation' : 'mushaf')}
                            aria-label={sortType === 'mushaf' ? 'İniş sırasına göre sırala' : 'Mushaf sırasına göre sırala'}
                            className="text-xs bg-slate-100 dark:bg-gray-800 text-slate-600 dark:text-slate-200 px-2 py-1 rounded hover:text-emerald-600 dark:hover:text-emerald-400 flex items-center gap-1"
                        >
                            <i className={`fa-solid ${sortType === 'mushaf' ? 'fa-arrow-down-1-9' : 'fa-clock-rotate-left'}`}></i>
                            {sortType === 'mushaf' ? 'Mushaf' : 'İniş'}
                        </button>
                    </div>
                ) : tab === 'juz' ? (
                    <form onSubmit={handlePageSubmit} className="flex gap-1.5">
                        <input
                            type="number"
                            min={1}
                            max={604}
                            value={pageInput}
                            onChange={(e) => setPageInput(e.target.value)}
                            placeholder="Mushaf Sayfası (1–604)"
                            aria-label="Mushaf sayfa numarası"
                            className="flex-1 text-xs px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-neutral-900 border border-slate-200 dark:border-neutral-700 text-slate-800 dark:text-white outline-none focus:ring-1 focus:ring-emerald-500"
                        />
                        <button
                            type="submit"
                            className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shrink-0"
                        >
                            Git
                        </button>
                    </form>
                ) : (
                    <div data-testid="offline-summary" className="bg-teal-50/80 dark:bg-teal-950/30 border border-teal-200/70 dark:border-teal-900/50 rounded-lg p-2 space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                            <span className="font-bold text-teal-800 dark:text-teal-300">
                                {offlineSummary.count} sure çevrimdışı hazır · {offlineSummary.formattedSize}
                            </span>
                        </div>
                        {offlineSummary.count > 0 && (
                            confirmClearAudio ? (
                                <div className="flex items-center gap-1.5">
                                    <button
                                        type="button"
                                        disabled={!!bulkDownload || !!downloadingSurah}
                                        onClick={() => { clearOfflineSurahs(); setConfirmClearAudio(false); }}
                                        className="flex-1 py-1 rounded-md bg-red-600 hover:bg-red-700 text-white text-xs font-bold transition-colors disabled:opacity-40"
                                    >
                                        Evet, Tümünü Sil
                                    </button>
                                    <button
                                        type="button"
                                        onClick={() => setConfirmClearAudio(false)}
                                        className="px-2.5 py-1 rounded-md bg-slate-200 dark:bg-neutral-800 text-slate-700 dark:text-slate-300 text-xs font-semibold"
                                    >
                                        Vazgeç
                                    </button>
                                </div>
                            ) : (
                                <button
                                    type="button"
                                    disabled={!!bulkDownload || !!downloadingSurah}
                                    onClick={() => setConfirmClearAudio(true)}
                                    className="w-full py-1 rounded-md bg-red-50 dark:bg-red-950/40 text-red-600 dark:text-red-400 hover:bg-red-100 text-xs font-bold transition-colors disabled:opacity-40"
                                >
                                    Tümünü Temizle
                                </button>
                            )
                        )}
                    </div>
                )}
            </div>

            {/* Scrollable List */}
            <div className="flex-1 overflow-y-auto">
                {tab === 'surahs' ? (
                    <ul>
                        {sortedSurahs.map((surah) => {
                            const isRead = readSet.has(surah.number);
                            const isCurrent = activeSurah?.number === surah.number;
                            return (
                                <li key={surah.number} className="flex items-stretch border-b border-slate-100 dark:border-neutral-800">
                                    <button
                                        onClick={() => { fetchSurah(surah, { resetJump: true }); onNavigateDone?.(); }}
                                        aria-label={`${getSurahNameTR(surah.number)} suresi${isCurrent ? ', aktif sure' : ''}`}
                                        aria-current={isCurrent ? 'true' : undefined}
                                        className={`flex-1 min-w-0 text-left p-2.5 pl-3 hover:bg-emerald-50 dark:hover:bg-neutral-900 flex items-center gap-2.5 ${
                                            isCurrent
                                                ? 'bg-emerald-100 dark:bg-emerald-900/30 text-emerald-800 dark:text-emerald-300 font-semibold'
                                                : 'text-slate-700 dark:text-slate-200'
                                        }`}
                                    >
                                        <span className={`text-xs w-6 h-6 flex items-center justify-center rounded-full shrink-0 ${
                                            isRead
                                                ? 'bg-emerald-600 text-white font-bold'
                                                : 'bg-slate-200 dark:bg-gray-800 dark:text-slate-200'
                                        }`}>
                                            {surah.number}
                                        </span>
                                        <div className="flex flex-col min-w-0">
                                            <span className="truncate text-sm dark:text-slate-100 flex items-center gap-1">
                                                <span className="truncate">
                                                    {getSurahNameTR(surah.number)}{' '}
                                                    <span className="text-xs text-slate-500 dark:text-slate-400" style={{ fontFamily: "'Amiri',serif" }}>
                                                        ({getSurahNameAR(surah.number)})
                                                    </span>
                                                </span>
                                                {offlineManifest?.[surah.number] && (
                                                    <i className="fa-solid fa-circle-down text-teal-600 dark:text-teal-400 text-xs shrink-0" title="Çevrimdışı hazır"></i>
                                                )}
                                            </span>
                                            {sortType !== 'mushaf' && (
                                                <span className="text-xs text-slate-400">İniş: {REVELATION_ORDER_MAP[surah.number]}</span>
                                            )}
                                        </div>
                                    </button>
                                    <button
                                        type="button"
                                        onClick={(e) => { e.stopPropagation(); toggleSurahRead(surah.number); }}
                                        title={isRead ? 'Okundu işaretini kaldır' : 'Okundu olarak işaretle (Hatim)'}
                                        aria-label={`${getSurahNameTR(surah.number)} ${isRead ? 'okundu işaretini kaldır' : 'okundu işaretle'}`}
                                        className={`px-2.5 flex items-center justify-center transition-colors ${
                                            isRead
                                                ? 'text-emerald-600 dark:text-emerald-400 bg-emerald-50/50 dark:bg-emerald-950/20'
                                                : 'text-slate-300 dark:text-neutral-700 hover:text-emerald-500'
                                        }`}
                                    >
                                        <i className={`fa-${isRead ? 'solid fa-circle-check' : 'regular fa-circle'} text-sm`}></i>
                                    </button>
                                </li>
                            );
                        })}
                    </ul>
                ) : tab === 'juz' ? (
                    <ul>
                        {JUZ_DATA.map((j) => (
                            <li key={j.juz} className="border-b border-slate-100 dark:border-neutral-800">
                                <button
                                    type="button"
                                    onClick={() => { jumpToJuz(j.juz); onNavigateDone?.(); }}
                                    className="w-full text-left px-3 py-2.5 hover:bg-emerald-50 dark:hover:bg-neutral-900 flex items-center justify-between gap-2 transition-colors"
                                >
                                    <div className="flex items-center gap-2.5 min-w-0">
                                        <span className="w-7 h-7 rounded-lg bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center justify-center shrink-0">
                                            {j.juz}
                                        </span>
                                        <div className="min-w-0">
                                            <div className="text-sm font-semibold text-slate-800 dark:text-slate-100">{j.juz}. Cüz</div>
                                            <div className="text-xs text-slate-500 dark:text-slate-400 truncate">
                                                {getSurahNameTR(j.surah)}, {j.ayah}. Ayet
                                            </div>
                                        </div>
                                    </div>
                                    <i className="fa-solid fa-chevron-right text-xs text-slate-400"></i>
                                </button>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <div className="p-2.5 space-y-2.5">
                        {/* Active Bulk Download Progress */}
                        {bulkDownload && (
                            <div data-testid="bulk-download-progress" className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 space-y-1.5">
                                <div className="flex items-center justify-between gap-1 text-xs font-bold text-amber-800 dark:text-amber-300">
                                    <span className="truncate">{bulkDownload.label}</span>
                                    <span className="font-mono shrink-0">%{bulkDownload.percent}</span>
                                </div>
                                <div className="w-full h-1.5 bg-amber-200 dark:bg-neutral-800 rounded-full overflow-hidden">
                                    <div className="h-full bg-amber-600 transition-all duration-200" style={{ width: `${bulkDownload.percent}%` }} />
                                </div>
                                <button
                                    type="button"
                                    onClick={cancelBulkDownload}
                                    className="w-full py-1 rounded bg-red-100 dark:bg-red-950/50 text-red-700 dark:text-red-300 text-xs font-bold hover:bg-red-200 transition-colors"
                                >
                                    Durdur / İptal Et
                                </button>
                            </div>
                        )}

                        {/* Tier 1: Full Quran Text + 6 Meals + 114 Tafsirs (~28 MB) */}
                        <div className="p-2.5 rounded-lg bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-900/50 space-y-1.5">
                            <div className="flex items-center justify-between gap-1">
                                <span className="text-xs font-bold text-emerald-800 dark:text-emerald-300 flex items-center gap-1">
                                    <i className="fa-solid fa-book-quran text-xs"></i> Tüm Kur'an Metin & Tefsir
                                </span>
                                <span className="text-xs text-emerald-700/80 dark:text-emerald-400/80 font-mono shrink-0">~28 MB</span>
                            </div>
                            <p className="text-xs text-slate-600 dark:text-slate-400 leading-snug">
                                114 sure metni, 6 Türkçe meal, 604 sayfa haritası, tam arama indeksi ve 114 Diyanet tefsiri.
                            </p>
                            <label className="flex items-start gap-1.5 text-xs text-slate-600 dark:text-slate-300 cursor-pointer select-none pt-0.5 leading-snug">
                                <input
                                    type="checkbox"
                                    checked={includeExtras}
                                    onChange={(e) => setIncludeExtras(e.target.checked)}
                                    disabled={!!bulkDownload || !!downloadingSurah}
                                    className="mt-0.5 accent-emerald-600 cursor-pointer shrink-0"
                                />
                                <span>Osmanî / Tecvid hat ve kelime manalarını da indir (+~14 MB)</span>
                            </label>
                            {fullTextOffline ? (
                                <div data-testid="fulltext-offline-ready" className="space-y-1.5 pt-0.5">
                                    <div className={`flex items-center justify-between gap-1 text-xs font-bold ${fullTextComplete ? 'text-emerald-700 dark:text-emerald-400' : 'text-amber-700 dark:text-amber-400'}`}>
                                        {fullTextComplete
                                            ? <span><i className="fa-solid fa-circle-check mr-1"></i>114 Sure Metin & Tefsir Hazır</span>
                                            : <span className="font-semibold leading-snug"><i className="fa-solid fa-triangle-exclamation mr-1"></i>{describeFullTextPackage(fullTextOffline)}</span>}
                                        <button
                                            type="button"
                                            disabled={!!bulkDownload || !!downloadingSurah}
                                            onClick={() => downloadFullQuranText({ includeAltScripts: includeExtras, includeWbw: includeExtras })}
                                            title="Yeniden senkronize et"
                                            className="text-xs underline font-semibold opacity-80 hover:opacity-100 disabled:opacity-40 shrink-0"
                                        >
                                            Güncelle
                                        </button>
                                    </div>
                                    {confirmClearFullText ? (
                                        <div className="flex items-center gap-1.5">
                                            <button
                                                type="button"
                                                disabled={!!bulkDownload || !!downloadingSurah}
                                                onClick={() => { clearFullTextOfflineData(); setConfirmClearFullText(false); }}
                                                className="flex-1 py-1.5 rounded-md bg-red-600 hover:bg-red-700 text-white text-xs font-bold transition-colors disabled:opacity-40"
                                            >
                                                Evet, Sil
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setConfirmClearFullText(false)}
                                                className="px-2.5 py-1.5 rounded-md bg-slate-200 dark:bg-neutral-800 text-slate-700 dark:text-slate-300 text-xs font-semibold"
                                            >
                                                Vazgeç
                                            </button>
                                        </div>
                                    ) : (
                                        <button
                                            type="button"
                                            data-testid="btn-clear-full-text"
                                            disabled={!!bulkDownload || !!downloadingSurah}
                                            onClick={() => setConfirmClearFullText(true)}
                                            className="w-full py-1.5 rounded-md bg-red-50/90 dark:bg-red-950/40 text-red-600 dark:text-red-400 hover:bg-red-100 text-xs font-bold transition-colors disabled:opacity-40"
                                        >
                                            Metin & Tefsiri Sil
                                        </button>
                                    )}
                                </div>
                            ) : (
                                <button
                                    type="button"
                                    data-testid="btn-download-full-text"
                                    disabled={!!bulkDownload || !!downloadingSurah}
                                    onClick={() => downloadFullQuranText({ includeAltScripts: includeExtras, includeWbw: includeExtras })}
                                    className="w-full py-1.5 px-2.5 rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold transition-colors disabled:opacity-50"
                                >
                                    Tüm Kur'an Metin & Tefsir İndir
                                </button>
                            )}
                        </div>

                        {/* Tier 2: Current Surah Single Download */}
                        {activeSurah && Number(offlineManifest?.[activeSurah.number]?.reciterId) !== Number(activeReciter.id) && (
                            <button
                                type="button"
                                disabled={!!downloadingSurah || !!bulkDownload}
                                onClick={() => downloadSurahOffline(activeSurah.number, activeReciter)}
                                className="w-full py-2 px-3 rounded-lg bg-teal-600 hover:bg-teal-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm transition-colors disabled:opacity-60"
                            >
                                <i className={`fa-solid ${downloadingSurah?.surahNumber === activeSurah.number ? 'fa-circle-notch fa-spin' : 'fa-cloud-arrow-down'}`}></i>
                                {downloadingSurah?.surahNumber === activeSurah.number
                                    ? `İndiriliyor %${downloadingSurah.progress}`
                                    : `${getSurahNameTR(activeSurah.number)} Sesini İndir (${activeReciter.shortName})`}
                            </button>
                        )}

                        {/* Tier 3: Full Quran 114-Surah Audio Pack (Resumable) */}
                        <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800 space-y-1.5">
                            <button
                                type="button"
                                onClick={() => setShowFullAudioConfirm(p => !p)}
                                className="w-full flex items-center justify-between gap-1 text-xs font-bold text-slate-700 dark:text-slate-200"
                            >
                                <span className="flex items-center gap-1.5 text-left">
                                    <i className="fa-solid fa-headphones text-teal-600 shrink-0"></i> Tüm Kur'an Ses (114 Sure)
                                </span>
                                <i className={`fa-solid fa-chevron-${showFullAudioConfirm ? 'up' : 'down'} text-xs text-slate-400 shrink-0`}></i>
                            </button>
                            {showFullAudioConfirm && (
                                <div className="space-y-1.5 pt-1 text-xs text-slate-500 dark:text-slate-400 leading-snug">
                                    <p>
                                        <strong>{activeReciter.shortName}</strong> için 114 surenin tamamı yaklaşık <strong>{(activeReciter.totalMB / 1024).toLocaleString('tr-TR', { maximumFractionDigits: 1 })} GB</strong> yer kaplar.
                                        Wi-Fi önerilir; durdurulursa kaldığı yerden devam eder.
                                        {storageInfo?.formattedQuota ? ` (Kullanılan: ${storageInfo.formattedUsage} / Kota: ${storageInfo.formattedQuota})` : ''}
                                    </p>
                                    {otherReciterEntries.length > 0 && (
                                        <p data-testid="replace-audio-warning" className="text-amber-700 dark:text-amber-400 font-semibold">
                                            Dikkat: {otherReciterNames || 'Başka kâri'} sesiyle indirdiğiniz {otherReciterEntries.length} surenin kaydı, {activeReciter.shortName} kaydıyla değiştirilir.
                                        </p>
                                    )}
                                    {confirmReplaceAudio ? (
                                        <div className="flex items-center gap-1.5">
                                            <button
                                                type="button"
                                                data-testid="btn-confirm-replace-audio"
                                                disabled={!!bulkDownload || !!downloadingSurah}
                                                onClick={() => { setConfirmReplaceAudio(false); downloadFullQuranAudioPack(activeReciter); }}
                                                className="flex-1 py-1.5 rounded-md bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold transition-colors disabled:opacity-40"
                                            >
                                                Evet, değiştir ve indir
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setConfirmReplaceAudio(false)}
                                                className="px-2.5 py-1.5 rounded-md bg-slate-200 dark:bg-neutral-800 text-slate-700 dark:text-slate-300 text-xs font-semibold"
                                            >
                                                Vazgeç
                                            </button>
                                        </div>
                                    ) : (
                                        <button
                                            type="button"
                                            data-testid="btn-download-full-audio"
                                            disabled={!!bulkDownload || !!downloadingSurah}
                                            onClick={() => {
                                                if (otherReciterEntries.length > 0) setConfirmReplaceAudio(true);
                                                else downloadFullQuranAudioPack(activeReciter);
                                            }}
                                            className="w-full py-1.5 px-2.5 rounded-md bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold transition-colors disabled:opacity-50"
                                        >
                                            114 Sure Ses Paketini Başlat ({activeReciterCount}/114)
                                        </button>
                                    )}
                                </div>
                            )}
                        </div>

                        {offlineEntries.length === 0 ? (
                            <div className="text-center py-4 px-3 text-xs text-slate-500 dark:text-slate-400 space-y-1">
                                <p>Henüz çevrimdışı indirilmiş sure sesi yok.</p>
                            </div>
                        ) : (
                            <ul className="divide-y divide-slate-100 dark:divide-neutral-800 border border-slate-200 dark:border-neutral-800 rounded-lg overflow-hidden bg-white dark:bg-black">
                                {offlineEntries.map(entry => (
                                    <li key={entry.surahNumber} className="flex items-center justify-between gap-2 px-2.5 py-2">
                                        <button
                                            type="button"
                                            onClick={() => {
                                                const s = surahs.find(x => x.number === entry.surahNumber);
                                                if (s) { fetchSurah(s, { resetJump: true }); onNavigateDone?.(); }
                                            }}
                                            className="flex-1 min-w-0 text-left hover:text-emerald-600 transition-colors"
                                        >
                                            <div className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">
                                                {entry.surahNumber}. {entry.surahName}
                                            </div>
                                            <div className="text-xs text-slate-500 dark:text-slate-400">
                                                {entry.reciterName} · {formatBytes(entry.bytes)}
                                            </div>
                                        </button>
                                        <button
                                            type="button"
                                            disabled={!!bulkDownload || !!downloadingSurah}
                                            onClick={() => deleteOfflineSurah(entry.surahNumber)}
                                            aria-label={`${entry.surahName} çevrimdışı sil`}
                                            title="Çevrimdışı önbellekten sil"
                                            className="w-7 h-7 rounded-full text-red-500 hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center justify-center shrink-0 transition-colors disabled:opacity-40"
                                        >
                                            <i className="fa-solid fa-trash-can text-xs"></i>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
};

const SurahSidebar = React.memo(({ mobileOpen, onCloseMobile }) => {
    const [isDesktop, setIsDesktop] = useState(() => (
        typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(min-width: 768px)').matches : true
    ));
    const drawerRef = useRef(null);

    useEffect(() => {
        if (typeof window === 'undefined' || !window.matchMedia) return;
        const mq = window.matchMedia('(min-width: 768px)');
        const onChange = (ev) => setIsDesktop(ev.matches);
        setIsDesktop(mq.matches);
        mq.addEventListener?.('change', onChange);
        return () => mq.removeEventListener?.('change', onChange);
    }, []);

    const isMobileDrawerOpen = Boolean(mobileOpen && !isDesktop);
    const { closeForNavigation } = useModalBackHandler(
        isMobileDrawerOpen,
        'mobile-sidebar',
        onCloseMobile,
        { containerRef: drawerRef }
    );

    if (isDesktop) {
        return (
            <aside className="h-full bg-slate-50 border-r border-slate-200 dark:bg-black dark:border-neutral-800 w-72 lg:w-[19rem] flex-shrink-0 flex flex-col">
                <SidebarBody />
            </aside>
        );
    }

    if (!isMobileDrawerOpen) return null;

    return (
        <div className="fixed inset-0 z-[190] md:hidden flex" role="dialog" aria-modal="true" aria-label="Sure, Cüz ve Hatim Menüsü">
            <div className="fixed inset-0 bg-black/50" onClick={onCloseMobile} />
            <div ref={drawerRef} tabIndex={-1} className="relative z-10 w-80 max-w-[90vw] h-full bg-slate-50 dark:bg-black border-r border-slate-200 dark:border-neutral-800 shadow-2xl flex flex-col fade-in outline-none">
                <div className="bg-emerald-700 dark:bg-emerald-900 text-white px-4 py-3 flex items-center justify-between shrink-0">
                    <span className="font-bold text-sm flex items-center gap-2">
                        <i className="fa-solid fa-book-quran"></i> Sure, Cüz & Hatim
                    </span>
                    <button onClick={onCloseMobile} aria-label="Menüyü kapat" className="w-7 h-7 rounded-full hover:bg-emerald-600 flex items-center justify-center">
                        <i className="fa-solid fa-xmark text-sm"></i>
                    </button>
                </div>
                <div className="flex-1 overflow-hidden">
                    <SidebarBody onNavigateDone={closeForNavigation} />
                </div>
            </div>
        </div>
    );
});

export default SurahSidebar;
