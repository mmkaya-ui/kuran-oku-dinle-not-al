import React, { useState, useEffect, useRef } from 'react';
import { useQuranPrefs, useQuranData } from '../QuranContext.jsx';
import { copyText, downloadBlob } from '../../lib/browserFiles.js';
import { isKnownAddress, previewImage, verseLink, withoutProtocol } from '../../lib/site.js';
import { TRANSLATIONS_META, getArabicFontMeta, getSurahNameTR, normalizeText, safeStorage } from '../constants.js';
import { parseTajweedTokens, stripBismillahPrefix } from '../tajweedParser.js';
import { useModalBackHandler } from '../useModalBackHandler.js';
import {
    MAX_SHARE_NOTE_LENGTH,
    SHARE_CARD_FORMATS,
    SHARE_CARD_FRAMES,
    SHARE_CARD_PATTERNS,
    SHARE_CARD_TEXT_SIZES,
    SHARE_CARD_THEMES,
    canvasToPngBlob,
    cleanShareOptions,
    renderAyahShareCanvas
} from '../shareCardGenerator.js';

const OPTIONS_KEY = 'quran_share_card_v1';
const ALIGNMENTS = { center: { id: 'center', label: 'Ortalı' }, left: { id: 'left', label: 'Soldan' } };

const loadOptions = () => {
    try {
        return cleanShareOptions(JSON.parse(safeStorage.getItem(OPTIONS_KEY) || 'null'));
    } catch {
        return cleanShareOptions(null);
    }
};

const chipClass = (active) => `min-h-[36px] py-1.5 px-2 rounded-xl border text-xs font-bold transition-colors flex items-center justify-center gap-1.5 ${
    active
        ? 'border-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500'
        : 'border-gray-200 dark:border-neutral-800 bg-gray-50 dark:bg-neutral-900 text-gray-700 dark:text-gray-200 hover:border-emerald-400'
}`;

const ChoiceRow = ({ title, items, value, onChange, columns, renderLabel }) => (
    <div role="group" aria-label={title}>
        <p className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-slate-400 mb-1.5">{title}</p>
        <div className={`grid gap-1.5 ${columns}`}>
            {Object.values(items).map(item => (
                <button
                    key={item.id}
                    type="button"
                    aria-pressed={value === item.id}
                    onClick={() => onChange(item.id)}
                    className={chipClass(value === item.id)}
                >
                    {renderLabel ? renderLabel(item) : <span className="truncate">{item.label}</span>}
                </button>
            ))}
        </div>
    </div>
);

const ShareCardModal = () => {
    const { shareCardAyah, closeShareCard, showToast, viewPrefs } = useQuranPrefs();
    const { activeSurah, scriptTexts } = useQuranData();

    const canvasRef = useRef(null);
    const dialogRef = useRef(null);
    const photoInputRef = useRef(null);
    const [options, setOptions] = useState(loadOptions);
    const [mealKey, setMealKey] = useState('diyanet');
    const [note, setNote] = useState('');
    const [photo, setPhoto] = useState(null); // stays in this window only: never stored, never uploaded
    const [shortened, setShortened] = useState(false);
    const [busy, setBusy] = useState(false);

    useModalBackHandler(Boolean(shareCardAyah), 'share-card-modal', closeShareCard, { containerRef: dialogRef });

    const change = (patch) => setOptions((prev) => {
        const next = { ...prev, ...patch };
        if (!next.showArabic && !next.showTransliteration && !next.showMeal) {
            showToast('Kartta en az bir metin kalmalı.');
            return prev;
        }
        return cleanShareOptions(next);
    });
    useEffect(() => { safeStorage.setItem(OPTIONS_KEY, JSON.stringify(options)); }, [options]);
    useEffect(() => () => { photo?.close?.(); }, [photo]);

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
    const arabicFont = getArabicFontMeta(viewPrefs?.arabicFont).fontFamily;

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
            const result = renderAyahShareCanvas(canvasRef.current, {
                ...options,
                arabic: cleanArabic,
                transliteration: shareCardAyah.transliteration || '',
                meal: mealText,
                mealAuthor: `${mealMeta.label} Meali`,
                surahName: resolvedSurahName,
                surahNumber: shareCardAyah.surahNumber,
                ayahNumber: shareCardAyah.numberInSurah,
                note,
                photo,
                arabicFont
            });
            setShortened(!!result?.shortened);
        };

        draw();
        // A canvas does not load fonts by itself: ask for them, then draw again
        const fonts = document.fonts;
        if (fonts?.load) {
            Promise.allSettled([
                fonts.load(`40px ${arabicFont}`, 'الله'),
                fonts.load('500 30px Inter', 'aşğı'),
                fonts.load('700 30px Inter', 'aşğı')
            ]).then(draw);
        }
        return () => { cancelled = true; };
    }, [shareCardAyah, options, cleanArabic, mealText, mealMeta.label, resolvedSurahName, note, photo, arabicFont]);

    if (!shareCardAyah) return null;

    const link = verseLink(shareCardAyah.surahNumber, shareCardAyah.numberInSurah);
    // The preview card in the chat shows the verse in the chosen colour and translation
    const choices = { renk: options.themeId, meal: mealKey };
    const previewLink = verseLink(shareCardAyah.surahNumber, shareCardAyah.numberInSurah, choices);
    const title = `${resolvedSurahName} Suresi, ${shareCardAyah.numberInSurah}. Ayet`;
    const slug = normalizeText(resolvedSurahName).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'ayet';
    const fileName = `${slug}-${shareCardAyah.numberInSurah}.png`;

    const runBusy = async (work, failMessage) => {
        if (!canvasRef.current || busy) return;
        setBusy(true);
        try {
            await work();
        } catch (err) {
            if (err?.name !== 'AbortError') {
                console.error('[ShareCard]', err);
                showToast(failMessage, { tone: 'warn' });
            }
        } finally {
            setBusy(false);
        }
    };

    const handleDownloadPng = () => runBusy(async () => {
        downloadBlob(await canvasToPngBlob(canvasRef.current), fileName);
        showToast('Ayet kartı PNG olarak indirildi ✓');
    }, 'Görsel indirilemedi.');

    const handleShareImage = () => runBusy(async () => {
        const blob = await canvasToPngBlob(canvasRef.current);
        const file = new File([blob], fileName, { type: 'image/png' });
        const copied = copyText(link); // some apps drop the text next to a picture: then it can be pasted
        const withText = { files: [file], title, text: `${title}\n${link}` };
        const data = navigator.canShare?.(withText) ? withText : { files: [file], title };
        if (navigator.share && navigator.canShare?.(data)) {
            await navigator.share(data);
            if (await copied) showToast('Bağlantı görselin yanında gitmediyse yapıştırabilirsiniz, kopyalandı ✓', { duration: 6000 });
        } else {
            downloadBlob(blob, fileName);
            showToast((await copied)
                ? 'Görsel indirildi, bağlantısı da kopyalandı: paylaşırken yapıştırın ✓'
                : 'Görsel indirildi, WhatsApp/Durum üzerinden paylaşabilirsiniz ✓', { duration: 6000 });
        }
    }, 'Paylaşım tamamlanamadı.');

    // Has the server draw the picture now, so it is ready when the chat app asks for it
    const preparePreview = () => {
        if (isKnownAddress(window.location.origin)) new Image().src = previewImage(shareCardAyah.surahNumber, shareCardAyah.numberInSurah, choices);
    };

    const handleShareLink = () => runBusy(async () => {
        preparePreview();
        if (navigator.share) {
            await navigator.share({ title, text: title, url: previewLink });
        } else if (await copyText(`${title}\n${previewLink}`)) {
            showToast('Bağlantı kopyalandı, sohbete yapıştırın ✓');
        } else {
            showToast(previewLink, { duration: 8000 });
        }
    }, 'Paylaşım tamamlanamadı.');

    const handleCopyText = async () => {
        const shareText = `"${mealText}"\n\n— ${title} (${mealMeta.label})\n${previewLink}`;
        preparePreview();
        if (await copyText(shareText)) {
            showToast('Ayet metni ve bağlantısı kopyalandı ✓');
        } else if (navigator.share) {
            try { await navigator.share({ text: shareText }); } catch {}
        } else {
            showToast('Kopyalama desteklenmiyor.');
        }
    };

    const handlePhoto = async (event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (!file) return;
        try {
            // Resized while it is read, so a 50-megapixel photo cannot fill the phone's memory
            const full = await createImageBitmap(file);
            const scale = Math.min(1, 2000 / Math.max(full.width, full.height));
            if (scale === 1) { setPhoto(full); return; }
            const small = document.createElement('canvas');
            small.width = Math.round(full.width * scale);
            small.height = Math.round(full.height * scale);
            small.getContext('2d').drawImage(full, 0, 0, small.width, small.height);
            full.close?.();
            setPhoto(small);
        } catch (err) {
            console.warn('[ShareCard] photo could not be opened:', err);
            showToast('Bu fotoğraf açılamadı. JPG veya PNG seçin.', { tone: 'warn' });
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
                className="relative bg-white dark:bg-neutral-950 border border-gray-200 dark:border-neutral-800 rounded-2xl shadow-2xl max-w-md w-full max-h-[92vh] flex flex-col overflow-hidden fade-in outline-none"
                onClick={e => e.stopPropagation()}
            >
                {/* Header */}
                <div className="bg-emerald-700 dark:bg-emerald-900 text-white px-4 py-3 flex justify-between items-center shrink-0">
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

                {/* Live Canvas Preview: stays visible while the choices scroll */}
                <div className="bg-slate-100 dark:bg-neutral-900 p-3 flex flex-col items-center justify-center border-b border-slate-200/70 dark:border-neutral-800 shrink-0">
                    <canvas
                        ref={canvasRef}
                        role="img"
                        aria-label={`${title} kartının önizlemesi. Üzerinde ${withoutProtocol(link)} adresi yazar.`}
                        data-testid="share-card-canvas"
                        className="max-h-[32vh] max-w-full w-auto h-auto rounded-xl shadow-md"
                    />
                    {shortened && (
                        <p data-testid="share-card-shortened" className="mt-2 text-xs text-amber-700 dark:text-amber-400 font-semibold text-center">
                            Ayet bu karta sığmadığı için sonu kısaltıldı. “Durum” boyutunu seçin veya metinlerden birini kapatın.
                        </p>
                    )}
                </div>

                <div className="p-4 space-y-4 overflow-y-auto min-h-0">
                    <ChoiceRow
                        title="Kart Teması"
                        items={SHARE_CARD_THEMES}
                        value={options.themeId}
                        onChange={(themeId) => change({ themeId })}
                        columns="grid-cols-2 sm:grid-cols-4"
                        renderLabel={(t) => (
                            <>
                                <span className="w-3.5 h-3.5 rounded-full border-2 shrink-0" style={{ background: t.swatch, borderColor: t.border }}></span>
                                <span className="truncate">{t.label}</span>
                            </>
                        )}
                    />

                    <ChoiceRow
                        title="Görsel Boyutu"
                        items={SHARE_CARD_FORMATS}
                        value={options.formatId}
                        onChange={(formatId) => change({ formatId })}
                        columns="grid-cols-4"
                        renderLabel={(f) => <span className="leading-tight text-center">{f.label}<br /><span className="font-mono font-normal opacity-70">{f.hint}</span></span>}
                    />

                    <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-slate-400 mb-1.5">Karttaki Metinler</p>
                        <div className="grid grid-cols-3 gap-1.5 mb-1.5">
                            {[['showArabic', 'Arapça'], ['showTransliteration', 'Okunuş'], ['showMeal', 'Meal']].map(([key, label]) => (
                                <button
                                    key={key}
                                    type="button"
                                    aria-pressed={options[key]}
                                    onClick={() => change({ [key]: !options[key] })}
                                    className={chipClass(options[key])}
                                >
                                    <i className={`fa-solid ${options[key] ? 'fa-check' : 'fa-plus'} text-[0.625rem]`}></i> {label}
                                </button>
                            ))}
                        </div>
                        <select
                            id="share-meal-select"
                            aria-label="Karttaki meal"
                            value={mealKey}
                            disabled={!options.showMeal}
                            onChange={(e) => setMealKey(e.target.value)}
                            className="w-full py-2 px-2.5 rounded-xl border border-gray-200 dark:border-neutral-800 bg-gray-50 dark:bg-neutral-900 text-xs font-semibold text-gray-800 dark:text-gray-100 outline-none focus:ring-1 focus:ring-emerald-500 disabled:opacity-50"
                        >
                            {TRANSLATIONS_META.map(t => (
                                <option key={t.key} value={t.key}>{t.label}</option>
                            ))}
                        </select>
                    </div>

                    <details className="group rounded-xl border border-gray-200 dark:border-neutral-800">
                        <summary className="cursor-pointer select-none px-3 py-2.5 text-xs font-bold text-gray-700 dark:text-gray-200 flex items-center justify-between">
                            <span><i className="fa-solid fa-sliders mr-1.5 text-emerald-600"></i> Desen, çerçeve, fotoğraf ve not</span>
                            <i className="fa-solid fa-chevron-down text-[0.625rem] transition-transform group-open:rotate-180"></i>
                        </summary>
                        <div className="px-3 pb-3 space-y-4">
                            <ChoiceRow title="Desen" items={SHARE_CARD_PATTERNS} value={options.patternId} onChange={(patternId) => change({ patternId })} columns="grid-cols-4" />
                            <ChoiceRow title="Çerçeve" items={SHARE_CARD_FRAMES} value={options.frameId} onChange={(frameId) => change({ frameId })} columns="grid-cols-3" />
                            <div className="grid gap-4 sm:grid-cols-5 sm:gap-3">
                                <div className="sm:col-span-3">
                                    <ChoiceRow title="Yazı Boyu" items={SHARE_CARD_TEXT_SIZES} value={options.sizeId} onChange={(sizeId) => change({ sizeId })} columns="grid-cols-3" />
                                </div>
                                <div className="sm:col-span-2">
                                    <ChoiceRow title="Hizalama" items={ALIGNMENTS} value={options.align} onChange={(align) => change({ align })} columns="grid-cols-2" />
                                </div>
                            </div>
                            <div>
                                <p className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-slate-400 mb-1.5">Arka Plan Fotoğrafı</p>
                                <input ref={photoInputRef} type="file" accept="image/*" onChange={handlePhoto} data-testid="share-photo-input" className="hidden" />
                                <div className="flex gap-1.5">
                                    <button type="button" onClick={() => photoInputRef.current?.click()} className={`flex-1 ${chipClass(!!photo)}`}>
                                        <i className="fa-regular fa-image"></i> {photo ? 'Başka fotoğraf seç' : 'Kendi fotoğrafımı seç'}
                                    </button>
                                    {photo && (
                                        <button type="button" onClick={() => setPhoto(null)} className={chipClass(false)}>Kaldır</button>
                                    )}
                                </div>
                                <p className="mt-1 text-[0.6875rem] text-gray-500 dark:text-slate-400">Fotoğraf telefonunuzdan çıkmaz, hiçbir yere yüklenmez.</p>
                            </div>
                            <div>
                                <label htmlFor="share-note" className="block text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-slate-400 mb-1.5">Kısa Not (isteğe bağlı)</label>
                                <input
                                    id="share-note"
                                    type="text"
                                    value={note}
                                    maxLength={MAX_SHARE_NOTE_LENGTH}
                                    onChange={(e) => setNote(e.target.value)}
                                    placeholder="Örn: Hayırlı cumalar"
                                    className="w-full py-2 px-2.5 rounded-xl border border-gray-200 dark:border-neutral-800 bg-gray-50 dark:bg-neutral-900 text-sm text-gray-800 dark:text-gray-100 outline-none focus:ring-1 focus:ring-emerald-500"
                                />
                            </div>
                        </div>
                    </details>
                </div>

                {/* Action Buttons */}
                <div className="p-3 border-t border-gray-200 dark:border-neutral-800 grid grid-cols-2 gap-2 shrink-0">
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
                        onClick={handleShareLink}
                        title="Sohbette ayeti seçtiğiniz renkte ve mealle gösterir, dokununca uygulamada açar"
                        className="py-2.5 px-3 rounded-xl bg-teal-700 hover:bg-teal-800 text-white text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm transition-colors disabled:opacity-60"
                    >
                        <i className="fa-solid fa-link"></i> Tıklanır Bağlantı
                    </button>
                    <button
                        type="button"
                        disabled={busy}
                        onClick={handleDownloadPng}
                        className={chipClass(false)}
                    >
                        <i className="fa-solid fa-download"></i> PNG İndir
                    </button>
                    <button type="button" onClick={handleCopyText} className={chipClass(false)}>
                        <i className="fa-regular fa-copy"></i> Metni Kopyala
                    </button>
                </div>
            </div>
        </div>
    );
};

export default ShareCardModal;
