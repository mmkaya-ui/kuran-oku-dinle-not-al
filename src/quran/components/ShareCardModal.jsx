import React, { useState, useEffect, useRef } from 'react';
import { useQuranPrefs, useQuranData } from '../QuranContext.jsx';
import { TRANSLATIONS_META, getSurahNameTR, normalizeText } from '../constants.js';
import { parseTajweedTokens, stripBismillahPrefix } from '../tajweedParser.js';
import { useModalBackHandler } from '../useModalBackHandler.js';
import {
    SHARE_CARD_FORMATS,
    SHARE_CARD_THEMES,
    canvasToPngBlob,
    renderAyahShareCanvas
} from '../shareCardGenerator.js';

const THEME_SWATCHES = {
    emerald: 'bg-emerald-800 border-emerald-400',
    parchment: 'bg-[#f6ebd7] border-amber-700',
    night: 'bg-slate-900 border-amber-400'
};

const ShareCardModal = () => {
    const { shareCardAyah, closeShareCard, showToast, viewPrefs } = useQuranPrefs();
    const { activeSurah, scriptTexts } = useQuranData();

    const canvasRef = useRef(null);
    const dialogRef = useRef(null);
    const [themeId, setThemeId] = useState('emerald');
    const [formatId, setFormatId] = useState('square');
    const [mealKey, setMealKey] = useState('diyanet');
    const [busy, setBusy] = useState(false);

    useModalBackHandler(Boolean(shareCardAyah), 'share-card-modal', closeShareCard, { containerRef: dialogRef });

    // Default to user's first active translation when opening a new ayah
    useEffect(() => {
        if (!shareCardAyah) return;
        const firstActive = TRANSLATIONS_META.find(t => viewPrefs?.translations?.[t.key]);
        setMealKey(firstActive ? firstActive.key : 'diyanet');
    }, [shareCardAyah?.number, viewPrefs?.translations]);

    const resolvedSurahName = shareCardAyah
        ? (shareCardAyah.surahName || getSurahNameTR(shareCardAyah.surahNumber) || '')
        : '';

    const mealMeta = TRANSLATIONS_META.find(t => t.key === mealKey) || TRANSLATIONS_META[0];
    const mealText = shareCardAyah ? (shareCardAyah[mealKey] || shareCardAyah.diyanet || '') : '';

    // Resolve clean Arabic string ONLY using scriptTexts when shareCardAyah belongs to activeSurah
    let cleanArabic = '';
    if (shareCardAyah) {
        const scriptId = viewPrefs?.arabicScript || 'simple';
        const scriptMatchesSurah = Number(activeSurah?.number) === Number(shareCardAyah.surahNumber);
        let raw = shareCardAyah.text || '';
        if (scriptMatchesSurah && scriptId === 'uthmani' && scriptTexts?.[shareCardAyah.numberInSurah]) {
            raw = scriptTexts[shareCardAyah.numberInSurah];
        } else if (scriptMatchesSurah && scriptId === 'tajweed' && scriptTexts?.[shareCardAyah.numberInSurah]) {
            raw = parseTajweedTokens(scriptTexts[shareCardAyah.numberInSurah]).map(t => t.text).join('');
        }
        cleanArabic = stripBismillahPrefix(raw, shareCardAyah.surahNumber, shareCardAyah.numberInSurah).text;
    }

    // Re-render canvas preview whenever options or fonts settle
    useEffect(() => {
        if (!shareCardAyah || !canvasRef.current) return;
        let cancelled = false;

        const draw = () => {
            if (cancelled || !canvasRef.current) return;
            renderAyahShareCanvas(canvasRef.current, {
                arabic: cleanArabic,
                meal: mealText,
                mealAuthor: `${mealMeta.label} Meali`,
                surahName: resolvedSurahName,
                ayahNumber: shareCardAyah.numberInSurah,
                themeId,
                formatId
            });
        };

        draw();
        if (document.fonts?.ready) {
            document.fonts.ready.then(draw).catch(() => {});
        }
        return () => { cancelled = true; };
    }, [shareCardAyah, cleanArabic, mealText, mealMeta.label, resolvedSurahName, themeId, formatId]);

    if (!shareCardAyah) return null;

    const slug = normalizeText(resolvedSurahName).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'ayet';
    const fileName = `${slug}-${shareCardAyah.numberInSurah}.png`;

    const triggerDownload = (blob) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = fileName;
        document.body.appendChild(a);
        try {
            a.click();
        } finally {
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 10000);
        }
    };

    const handleDownloadPng = async () => {
        if (!canvasRef.current || busy) return;
        setBusy(true);
        try {
            const blob = await canvasToPngBlob(canvasRef.current);
            triggerDownload(blob);
            showToast('Ayet kartı PNG olarak indirildi ✓');
        } catch (err) {
            console.error('[ShareCard] download failed:', err);
            showToast('Görsel indirilemedi.');
        } finally {
            setBusy(false);
        }
    };

    const handleShareImage = async () => {
        if (!canvasRef.current || busy) return;
        setBusy(true);
        try {
            const blob = await canvasToPngBlob(canvasRef.current);
            const file = new File([blob], fileName, { type: 'image/png' });
            if (navigator.canShare && navigator.canShare({ files: [file] })) {
                await navigator.share({
                    files: [file],
                    title: `${resolvedSurahName} Suresi, ${shareCardAyah.numberInSurah}. Ayet`
                });
                showToast('Paylaşım açıldı ✓');
            } else {
                triggerDownload(blob);
                showToast('Görsel indirildi, WhatsApp/Durum üzerinden paylaşabilirsiniz ✓');
            }
        } catch (err) {
            if (err?.name !== 'AbortError') {
                console.error('[ShareCard] share failed:', err);
                showToast('Paylaşım tamamlanamadı.');
            }
        } finally {
            setBusy(false);
        }
    };

    const handleCopyText = async () => {
        const deepLink = `${window.location.origin}${window.location.pathname}#quran/${shareCardAyah.surahNumber}/${shareCardAyah.numberInSurah}`;
        const shareText = `"${mealText}"\n\n— ${resolvedSurahName} Suresi, ${shareCardAyah.numberInSurah}. Ayet (${mealMeta.label}) — ${deepLink}`;
        let copied = false;
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(shareText);
                copied = true;
            }
        } catch {}
        if (!copied) {
            try {
                const ta = document.createElement('textarea');
                ta.value = shareText;
                ta.style.position = 'fixed';
                ta.style.opacity = '0';
                document.body.appendChild(ta);
                ta.select();
                copied = document.execCommand('copy');
                ta.remove();
            } catch {}
        }
        if (copied) {
            showToast('Ayet metni ve bağlantısı kopyalandı ✓');
        } else if (navigator.share) {
            try { await navigator.share({ text: shareText }); } catch {}
        } else {
            showToast('Kopyalama desteklenmiyor.');
        }
    };

    return (
        <div
            className="fixed inset-0 z-[220] flex items-center justify-center p-3 sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Ayet Paylaşım Kartı"
            onClick={closeShareCard}
        >
            <div className="absolute inset-0 bg-black/60 backdrop-blur-[2px]" />
            <div
                ref={dialogRef}
                tabIndex={-1}
                data-testid="share-card-modal"
                className="relative bg-white dark:bg-neutral-950 border border-gray-200 dark:border-neutral-800 rounded-2xl shadow-2xl max-w-md w-full max-h-[90vh] overflow-y-auto fade-in outline-none"
                onClick={e => e.stopPropagation()}
            >
                {/* Header */}
                <div className="bg-emerald-700 dark:bg-emerald-900 text-white px-4 py-3 rounded-t-2xl flex justify-between items-center sticky top-0 z-10">
                    <h2 className="font-bold text-sm sm:text-base flex items-center gap-2 truncate">
                        <i className="fa-solid fa-image"></i>
                        <span className="truncate">{resolvedSurahName} · {shareCardAyah.numberInSurah}. Ayet Kartı</span>
                    </h2>
                    <button
                        type="button"
                        onClick={closeShareCard}
                        aria-label="Paylaşım penceresini kapat"
                        className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-emerald-600 transition-colors shrink-0"
                    >
                        <i className="fa-solid fa-xmark"></i>
                    </button>
                </div>

                <div className="p-4 space-y-4">
                    {/* Live Canvas Preview */}
                    <div className="bg-slate-100 dark:bg-neutral-900 rounded-xl p-3 flex items-center justify-center border border-slate-200/70 dark:border-neutral-800">
                        <canvas
                            ref={canvasRef}
                            data-testid="share-card-canvas"
                            className="max-h-[38vh] max-w-full w-auto h-auto rounded-xl shadow-md"
                        />
                    </div>

                    {/* Theme Selector */}
                    <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-slate-400 mb-1.5">
                            Kart Teması
                        </p>
                        <div className="grid grid-cols-3 gap-2">
                            {Object.values(SHARE_CARD_THEMES).map(t => {
                                const active = themeId === t.id;
                                return (
                                    <button
                                        key={t.id}
                                        type="button"
                                        onClick={() => setThemeId(t.id)}
                                        className={`px-2 py-2 rounded-xl border text-xs font-bold flex items-center justify-center gap-1.5 transition-colors ${
                                            active
                                                ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500'
                                                : 'border-gray-200 dark:border-neutral-800 bg-gray-50 dark:bg-neutral-900 text-gray-700 dark:text-gray-200 hover:border-emerald-400'
                                        }`}
                                    >
                                        <span className={`w-3.5 h-3.5 rounded-full border-2 shrink-0 ${THEME_SWATCHES[t.id]}`}></span>
                                        <span className="truncate">{t.label}</span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {/* Format + Meal Selector */}
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div>
                            <p className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-slate-400 mb-1.5">
                                Görsel Boyutu
                            </p>
                            <div className="grid grid-cols-2 gap-1.5">
                                {Object.values(SHARE_CARD_FORMATS).map(fmt => (
                                    <button
                                        key={fmt.id}
                                        type="button"
                                        onClick={() => setFormatId(fmt.id)}
                                        className={`py-2 px-2 rounded-xl border text-xs font-bold transition-colors ${
                                            formatId === fmt.id
                                                ? 'bg-emerald-600 text-white border-emerald-600'
                                                : 'bg-gray-50 dark:bg-neutral-900 text-gray-700 dark:text-gray-200 border-gray-200 dark:border-neutral-800 hover:border-emerald-400'
                                        }`}
                                    >
                                        {fmt.id === 'square' ? 'Kare 1:1' : 'Story 9:16'}
                                    </button>
                                ))}
                            </div>
                        </div>

                        <div>
                            <label htmlFor="share-meal-select" className="block text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-slate-400 mb-1.5">
                                Karttaki Meal
                            </label>
                            <select
                                id="share-meal-select"
                                value={mealKey}
                                onChange={(e) => setMealKey(e.target.value)}
                                className="w-full py-2 px-2.5 rounded-xl border border-gray-200 dark:border-neutral-800 bg-gray-50 dark:bg-neutral-900 text-xs font-semibold text-gray-800 dark:text-gray-100 outline-none focus:ring-1 focus:ring-emerald-500"
                            >
                                {TRANSLATIONS_META.map(t => (
                                    <option key={t.key} value={t.key}>{t.label}</option>
                                ))}
                            </select>
                        </div>
                    </div>

                    {/* Action Buttons */}
                    <div className="grid grid-cols-2 gap-2 pt-1">
                        <button
                            type="button"
                            disabled={busy}
                            onClick={handleShareImage}
                            className="py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm transition-colors disabled:opacity-60"
                        >
                            <i className="fa-solid fa-share-nodes"></i> Görsel Paylaş
                        </button>
                        <button
                            type="button"
                            disabled={busy}
                            onClick={handleDownloadPng}
                            className="py-2.5 px-3 rounded-xl bg-slate-800 hover:bg-slate-900 dark:bg-neutral-800 dark:hover:bg-neutral-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm transition-colors disabled:opacity-60"
                        >
                            <i className="fa-solid fa-download"></i> PNG İndir
                        </button>
                        <button
                            type="button"
                            onClick={handleCopyText}
                            className="col-span-2 py-2 px-3 rounded-xl border border-gray-200 dark:border-neutral-800 bg-gray-50 dark:bg-neutral-900 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 text-gray-700 dark:text-gray-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors"
                        >
                            <i className="fa-regular fa-copy"></i> Düz Metin & Bağlantı Kopyala
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default ShareCardModal;
