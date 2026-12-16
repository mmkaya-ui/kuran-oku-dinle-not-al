import React, { useRef } from 'react';
import { playlists as dbPlaylists } from '../../lib/storage.js';
import { isWakeLockSupported } from '../../lib/wakeLock.js';
import { useQuranPrefs, useQuranData, useQuranAudio } from '../QuranContext.jsx';
import { ARABIC_FONTS, ARABIC_SCRIPTS, THEME_MODES, TRANSLATIONS_META, UI_SCALES, VIEW_PRESETS } from '../constants.js';
import { exportFullBackup, importFullBackup } from '../fullBackup.js';
import { reloadNotesStore } from '../notesStore.js';
import { TAJWEED_LEGEND } from '../tajweedParser.js';
import { useModalBackHandler } from '../useModalBackHandler.js';

const ViewSettingsModal = ({ isOpen, onClose }) => {
    const {
        viewPrefs, setViewPrefs, resetViewPrefs, showToast,
        themeMode, setThemeMode, uiScale, setUiScale, keepScreenAwake, setKeepScreenAwake,
        readingStats, setDailyGoalAyahs, reloadAllPrefsFromStorage
    } = useQuranPrefs();
    const { setPlaylists, reloadBookmarkFromStorage } = useQuranData();
    const { reloadReciterFromStorage } = useQuranAudio();
    const dialogRef = useRef(null);

    useModalBackHandler(isOpen, 'view-settings-modal', onClose, { containerRef: dialogRef });

    if (!isOpen) return null;

    const handleExportFullBackup = async () => {
        try {
            const payload = await exportFullBackup();
            const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `kuran-tam-yedek-${new Date().toISOString().slice(0, 10)}.json`;
            document.body.appendChild(a);
            try {
                a.click();
            } finally {
                a.remove();
                setTimeout(() => URL.revokeObjectURL(url), 10000);
            }
            showToast(`Tam yedek indirildi (${payload.notes.length} not, ${payload.playlists.length} liste) ✓`);
        } catch (err) {
            console.error('[FullBackup] export failed:', err);
            showToast('Tam yedek oluşturulamadı.');
        }
    };

    const handleImportFullBackup = (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = async (ev) => {
            try {
                const json = JSON.parse(ev.target.result);
                const res = await importFullBackup(json);
                reloadAllPrefsFromStorage();
                reloadBookmarkFromStorage();
                reloadReciterFromStorage();
                await reloadNotesStore();
                const latestPlaylists = await dbPlaylists.getAll().catch(() => null);
                if (Array.isArray(latestPlaylists)) setPlaylists(latestPlaylists);
                showToast(`Yedek yüklendi: ${res.restoredNotes} not, ${res.restoredPlaylists} liste ✓`);
            } catch (err) {
                console.error('[FullBackup] import failed:', err);
                showToast(err?.message || 'Geçersiz yedek dosyası.');
            }
        };
        reader.onerror = () => showToast('Yedek dosyası okunamadı.');
        reader.readAsText(file);
        e.target.value = '';
    };

    const toggleField = (field) => {
        setViewPrefs(prev => ({ ...prev, [field]: !prev[field] }));
    };

    const toggleTranslation = (key) => {
        setViewPrefs(prev => ({
            ...prev,
            translations: {
                ...prev.translations,
                [key]: !prev.translations[key]
            }
        }));
    };

    // Preserve user's chosen Reading Mode, Arabic Script, and Word Highlight when applying a meal preset
    const applyPreset = (preset) => {
        setViewPrefs(prev => ({
            ...prev,
            showArabic: preset.prefs.showArabic,
            showTransliteration: preset.prefs.showTransliteration,
            translations: { ...preset.prefs.translations }
        }));
        showToast(`Görünüm: ${preset.label}`);
    };

    const activeMealCount = Object.values(viewPrefs.translations || {}).filter(Boolean).length;
    const readingMode = viewPrefs.readingMode || 'card';
    const arabicScript = viewPrefs.arabicScript || 'simple';
    const arabicFont = viewPrefs.arabicFont || 'amiri';

    return (
        <div
            className="fixed inset-0 z-[210] flex items-center justify-center p-2.5 sm:p-4"
            role="dialog"
            aria-modal="true"
            aria-label="Görünüm ve Meal Ayarları"
            onClick={onClose}
        >
            <div className="absolute inset-0 bg-black/50 backdrop-blur-[1px]"></div>
            <div
                ref={dialogRef}
                tabIndex={-1}
                className="relative bg-white dark:bg-neutral-950 border border-gray-200 dark:border-neutral-800 rounded-2xl shadow-2xl max-w-lg w-full max-h-[85vh] overflow-y-auto fade-in outline-none"
                onClick={e => e.stopPropagation()}
            >
                <div className="bg-emerald-700 dark:bg-emerald-900 text-white px-5 py-3.5 rounded-t-2xl flex justify-between items-center sticky top-0 z-10">
                    <h2 className="font-bold text-base flex items-center gap-2">
                        <i className="fa-solid fa-sliders"></i> Okuma Görünümü
                    </h2>
                    <button
                        onClick={onClose}
                        aria-label="Kapat"
                        className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-emerald-600 transition-colors shrink-0"
                    >
                        <i className="fa-solid fa-xmark"></i>
                    </button>
                </div>

                <div className="p-4 sm:p-5 space-y-5 text-sm">
                    {/* 3-Mode Theme: Light / Sepia / Dark */}
                    <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-slate-400 mb-2">
                            Görünüm Teması
                        </p>
                        <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                            {THEME_MODES.map(t => {
                                const active = themeMode === t.id;
                                return (
                                    <button
                                        key={t.id}
                                        type="button"
                                        onClick={() => { setThemeMode(t.id); showToast(`Tema: ${t.label}`); }}
                                        className={`p-2 rounded-xl border text-center transition-colors min-w-0 break-words ${
                                            active
                                                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500 text-emerald-800 dark:text-emerald-300 ring-1 ring-emerald-500'
                                                : 'bg-gray-50 dark:bg-neutral-900 border-gray-200 dark:border-neutral-800 text-gray-700 dark:text-gray-200 hover:border-emerald-400'
                                        }`}
                                    >
                                        <div className="font-bold text-xs flex items-center justify-center gap-1 leading-snug flex-wrap">
                                            <i className={`fa-solid ${t.icon} text-xs shrink-0`}></i>
                                            <span>{t.label}</span>
                                        </div>
                                        <div className="text-xs text-gray-500 dark:text-slate-400 mt-0.5 leading-snug">{t.desc}</div>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {/* Global UI Font Scale (scales entire app harmoniously via root rem) */}
                    <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-slate-400 mb-2">
                            Arayüz Yazı Boyutu
                        </p>
                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5 sm:gap-2" data-testid="ui-scale-selector">
                            {UI_SCALES.map(sc => {
                                const active = (uiScale || 'md') === sc.id;
                                return (
                                    <button
                                        key={sc.id}
                                        type="button"
                                        data-testid={`settings-ui-scale-${sc.id}`}
                                        aria-pressed={active}
                                        onClick={() => { setUiScale(sc.id); showToast(`Arayüz boyutu: ${sc.label} (${sc.pct})`); }}
                                        className={`p-2 rounded-xl border text-center transition-colors min-w-0 ${
                                            active
                                                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500 text-emerald-800 dark:text-emerald-300 ring-1 ring-emerald-500'
                                                : 'bg-gray-50 dark:bg-neutral-900 border-gray-200 dark:border-neutral-800 text-gray-700 dark:text-gray-200 hover:border-emerald-400'
                                        }`}
                                    >
                                        <div className={`font-extrabold leading-none ${sc.previewCls}`}>Aa</div>
                                        <div className="text-xs font-bold mt-1 leading-tight">{sc.label}</div>
                                        <div className="text-xs text-gray-500 dark:text-slate-400 font-mono leading-tight">{sc.pct}</div>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {/* Reading Mode */}
                    <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-slate-400 mb-2">
                            Okuma Modu
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                            <button
                                type="button"
                                onClick={() => setViewPrefs(prev => ({ ...prev, readingMode: 'card' }))}
                                className={`p-2.5 rounded-xl border text-left transition-colors min-w-0 ${
                                    readingMode === 'card'
                                        ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500 text-emerald-800 dark:text-emerald-300 ring-1 ring-emerald-500'
                                        : 'bg-gray-50 dark:bg-neutral-900 border-gray-200 dark:border-neutral-800 text-gray-700 dark:text-gray-200 hover:border-emerald-400'
                                }`}
                            >
                                <div className="font-bold text-xs flex items-center gap-1.5 leading-snug">
                                    <i className="fa-solid fa-layer-group text-xs shrink-0"></i> Kart Modu
                                </div>
                                <div className="text-xs text-gray-500 dark:text-slate-400 mt-0.5 leading-snug">Ayet bazlı tefsir & not</div>
                            </button>
                            <button
                                type="button"
                                onClick={() => setViewPrefs(prev => ({ ...prev, readingMode: 'flow' }))}
                                className={`p-2.5 rounded-xl border text-left transition-colors min-w-0 ${
                                    readingMode === 'flow'
                                        ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500 text-emerald-800 dark:text-emerald-300 ring-1 ring-emerald-500'
                                        : 'bg-gray-50 dark:bg-neutral-900 border-gray-200 dark:border-neutral-800 text-gray-700 dark:text-gray-200 hover:border-emerald-400'
                                }`}
                            >
                                <div className="font-bold text-xs flex items-center gap-1.5 leading-snug">
                                    <i className="fa-solid fa-book-open-reader text-xs shrink-0"></i> Akış Modu (Mushaf)
                                </div>
                                <div className="text-xs text-gray-500 dark:text-slate-400 mt-0.5 leading-snug">Kutusuz kitap akışı</div>
                            </button>
                        </div>
                        {readingMode === 'flow' && (
                            <label className="mt-2 flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-gray-50 dark:bg-neutral-900 border border-gray-200 dark:border-neutral-800 cursor-pointer">
                                <span className="text-xs font-semibold text-gray-700 dark:text-gray-200">Akış modunda altında meal göster</span>
                                <input
                                    type="checkbox"
                                    checked={viewPrefs.flowShowMeal !== false}
                                    onChange={() => toggleField('flowShowMeal')}
                                    className="w-4 h-4 accent-emerald-600 cursor-pointer shrink-0"
                                />
                            </label>
                        )}
                    </div>

                    {/* Arabic Script & Tajweed */}
                    <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-slate-400 mb-2">
                            Arapça Hat & Tecvid
                        </p>
                        <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                            {ARABIC_SCRIPTS.map(sc => {
                                const selected = arabicScript === sc.id;
                                return (
                                    <button
                                        key={sc.id}
                                        type="button"
                                        onClick={() => {
                                            setViewPrefs(prev => ({ ...prev, arabicScript: sc.id }));
                                            showToast(`Arapça hat: ${sc.label}`);
                                        }}
                                        className={`p-2 rounded-xl border text-center transition-colors min-w-0 break-words ${
                                            selected
                                                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500 text-emerald-800 dark:text-emerald-300 ring-1 ring-emerald-500'
                                                : 'bg-gray-50 dark:bg-neutral-900 border-gray-200 dark:border-neutral-800 text-gray-700 dark:text-gray-200 hover:border-emerald-400'
                                        }`}
                                    >
                                        <div className="font-bold text-xs leading-snug">{sc.label}</div>
                                        <div className="text-xs text-gray-500 dark:text-slate-400 mt-0.5 leading-snug">{sc.desc}</div>
                                    </button>
                                );
                            })}
                        </div>
                        {arabicScript === 'tajweed' && (
                            <div className="mt-2 flex flex-wrap gap-x-2.5 gap-y-1 p-2.5 rounded-xl bg-slate-50 dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800 text-xs text-slate-600 dark:text-slate-300">
                                {TAJWEED_LEGEND.map(item => (
                                    <span key={item.label} className="inline-flex items-center gap-1">
                                        <span className={`w-2 h-2 rounded-full ${item.dotClass}`}></span>
                                        {item.label}
                                    </span>
                                ))}
                            </div>
                        )}
                    </div>

                    {/* Arabic Font Family */}
                    <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-slate-400 mb-2">
                            Arapça Yazı Tipi
                        </p>
                        <div className="grid grid-cols-3 gap-1.5 sm:gap-2">
                            {ARABIC_FONTS.map(f => {
                                const active = arabicFont === f.id;
                                return (
                                    <button
                                        key={f.id}
                                        type="button"
                                        onClick={() => {
                                            setViewPrefs(prev => ({ ...prev, arabicFont: f.id }));
                                            showToast(`Yazı tipi: ${f.label}`);
                                        }}
                                        className={`p-2 rounded-xl border text-center transition-colors min-w-0 break-words ${
                                            active
                                                ? 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-500 text-emerald-800 dark:text-emerald-300 ring-1 ring-emerald-500'
                                                : 'bg-gray-50 dark:bg-neutral-900 border-gray-200 dark:border-neutral-800 text-gray-700 dark:text-gray-200 hover:border-emerald-400'
                                        }`}
                                    >
                                        <div className="font-bold text-xs leading-snug">{f.label}</div>
                                        <div className="text-xs text-gray-500 dark:text-slate-400 mt-0.5 leading-snug">{f.desc}</div>
                                    </button>
                                );
                            })}
                        </div>
                    </div>

                    {/* Quick Presets */}
                    <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-slate-400 mb-2">
                            Hızlı Şablonlar
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                            {VIEW_PRESETS.map(preset => (
                                <button
                                    key={preset.id}
                                    type="button"
                                    onClick={() => applyPreset(preset)}
                                    className="text-left p-2.5 rounded-xl border border-gray-200 dark:border-neutral-800 bg-gray-50 dark:bg-neutral-900 hover:border-emerald-500 hover:bg-emerald-50/50 dark:hover:bg-emerald-950/30 transition-colors min-w-0"
                                >
                                    <div className="font-bold text-xs text-gray-800 dark:text-gray-100 leading-snug">{preset.label}</div>
                                    <div className="text-xs text-gray-500 dark:text-slate-400 mt-0.5 leading-snug">{preset.desc}</div>
                                </button>
                            ))}
                        </div>
                    </div>

                    {/* Text layers */}
                    <div>
                        <p className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-slate-400 mb-2">
                            Metin Katmanları
                        </p>
                        <div className="space-y-2">
                            <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-gray-50 dark:bg-neutral-900 border border-gray-200 dark:border-neutral-800 cursor-pointer">
                                <div className="min-w-0">
                                    <div className="font-semibold text-gray-800 dark:text-gray-100">Arapça Metin</div>
                                    <div className="text-xs text-gray-500 dark:text-slate-400 leading-snug">Harekeli Mushaf yazısı</div>
                                </div>
                                <input
                                    type="checkbox"
                                    checked={!!viewPrefs.showArabic}
                                    onChange={() => toggleField('showArabic')}
                                    className="w-4 h-4 accent-emerald-600 cursor-pointer shrink-0"
                                />
                            </label>

                            <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-gray-50 dark:bg-neutral-900 border border-gray-200 dark:border-neutral-800 cursor-pointer">
                                <div className="min-w-0">
                                    <div className="font-semibold text-gray-800 dark:text-gray-100">Türkçe Okunuş</div>
                                    <div className="text-xs text-gray-500 dark:text-slate-400 leading-snug">Latin harfleriyle telaffuz</div>
                                </div>
                                <input
                                    type="checkbox"
                                    checked={!!viewPrefs.showTransliteration}
                                    onChange={() => toggleField('showTransliteration')}
                                    className="w-4 h-4 accent-emerald-600 cursor-pointer shrink-0"
                                />
                            </label>

                            <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-gray-50 dark:bg-neutral-900 border border-gray-200 dark:border-neutral-800 cursor-pointer">
                                <div className="min-w-0">
                                    <div className="font-semibold text-gray-800 dark:text-gray-100">Kelime-Kelime Ses Takibi</div>
                                    <div className="text-xs text-gray-500 dark:text-slate-400 leading-snug">Okunan Arapça kelimeyi anlık vurgula (6 kâri uyumlu)</div>
                                </div>
                                <input
                                    type="checkbox"
                                    checked={viewPrefs.wordHighlight !== false}
                                    onChange={() => toggleField('wordHighlight')}
                                    className="w-4 h-4 accent-emerald-600 cursor-pointer shrink-0"
                                />
                            </label>

                            <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-gray-50 dark:bg-neutral-900 border border-gray-200 dark:border-neutral-800 cursor-pointer">
                                <div className="min-w-0">
                                    <div className="font-semibold text-gray-800 dark:text-gray-100">Kelimeye Dokun → Türkçe Mana</div>
                                    <div className="text-xs text-gray-500 dark:text-slate-400 leading-snug">Arapça kelimenin birebir anlamını kartta gör</div>
                                </div>
                                <input
                                    type="checkbox"
                                    checked={viewPrefs.wbwTooltip !== false}
                                    onChange={() => toggleField('wbwTooltip')}
                                    className="w-4 h-4 accent-emerald-600 cursor-pointer shrink-0"
                                />
                            </label>

                            <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-gray-50 dark:bg-neutral-900 border border-gray-200 dark:border-neutral-800 cursor-pointer">
                                <div className="min-w-0">
                                    <div className="font-semibold text-gray-800 dark:text-gray-100">Ezber Testi (Bulanıklaştır)</div>
                                    <div className="text-xs text-gray-500 dark:text-slate-400 leading-snug">Arapça kelimeleri gizle, dokunarak kontrol et</div>
                                </div>
                                <input
                                    type="checkbox"
                                    checked={!!viewPrefs.hifzBlurMode}
                                    onChange={() => toggleField('hifzBlurMode')}
                                    className="w-4 h-4 accent-emerald-600 cursor-pointer shrink-0"
                                />
                            </label>

                            <label className="flex items-center justify-between gap-3 p-3 rounded-xl bg-gray-50 dark:bg-neutral-900 border border-gray-200 dark:border-neutral-800 cursor-pointer">
                                <div className="min-w-0">
                                    <div className="font-semibold text-gray-800 dark:text-gray-100 flex items-center gap-1.5">
                                        <i className="fa-solid fa-mobile-screen text-emerald-600 dark:text-emerald-400 text-xs"></i>
                                        <span>Ekranı Açık Tut</span>
                                    </div>
                                    <div className="text-xs text-gray-500 dark:text-slate-400 leading-snug">
                                        {isWakeLockSupported()
                                            ? 'Uygulama açıkken ekran otomatik kapanmasın'
                                            : 'Bu tarayıcı ekran açık tutma API’sini desteklemiyor'}
                                    </div>
                                </div>
                                <input
                                    type="checkbox"
                                    data-testid="toggle-keep-screen-awake"
                                    checked={!!keepScreenAwake}
                                    onChange={(e) => {
                                        const next = e.target.checked;
                                        setKeepScreenAwake(next);
                                        showToast(next ? 'Ekran açık tutma etkin ✓' : 'Ekran normal zaman aşımına döndü.');
                                    }}
                                    className="w-4 h-4 accent-emerald-600 cursor-pointer shrink-0"
                                />
                            </label>
                        </div>
                    </div>

                    {/* Translations */}
                    <div>
                        <div className="flex items-center justify-between gap-2 mb-2">
                            <p className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-slate-400">
                                Kartta Gösterilecek Mealler ({activeMealCount}/6)
                            </p>
                            <button
                                type="button"
                                onClick={() => { resetViewPrefs(); showToast('Varsayılan görünüme dönüldü.'); }}
                                className="text-xs text-emerald-600 dark:text-emerald-400 hover:underline font-semibold shrink-0"
                            >
                                Sıfırla
                            </button>
                        </div>
                        <div className="grid grid-cols-1 gap-1.5">
                            {TRANSLATIONS_META.map(item => {
                                const checked = !!viewPrefs.translations?.[item.key];
                                return (
                                    <label
                                        key={item.key}
                                        className={`flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl border cursor-pointer transition-colors ${
                                            checked
                                                ? 'bg-emerald-50/60 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60'
                                                : 'bg-gray-50 dark:bg-neutral-900 border-gray-200 dark:border-neutral-800'
                                        }`}
                                    >
                                        <span className="font-medium text-gray-800 dark:text-gray-100 text-xs sm:text-sm">
                                            {item.label}
                                        </span>
                                        <input
                                            type="checkbox"
                                            checked={checked}
                                            onChange={() => toggleTranslation(item.key)}
                                            className="w-4 h-4 accent-emerald-600 cursor-pointer shrink-0"
                                        />
                                    </label>
                                );
                            })}
                        </div>
                        <p className="text-xs text-gray-500 dark:text-slate-400 mt-2 leading-snug">
                            Seçilmeyen diğer meallere ve Diyanet Tefsiri'ne her ayetin altındaki <strong>Tefsir ve Diğer Mealler</strong> düğmesinden yine ulaşabilirsiniz.
                        </p>
                    </div>

                    {/* Daily Reading Goal & Full App Backup */}
                    <div className="pt-3 border-t border-gray-200 dark:border-neutral-800 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0 flex-1">
                                <div className="text-xs font-bold text-gray-800 dark:text-gray-100">Günlük Okuma Hedefi</div>
                                <div className="text-xs text-gray-500 dark:text-slate-400 leading-snug">Hatim ve günlük seri takibi için ayet sayısı</div>
                            </div>
                            <select
                                aria-label="Günlük ayet hedefi"
                                value={readingStats.dailyGoalAyahs}
                                onChange={(e) => setDailyGoalAyahs(Number(e.target.value))}
                                className="px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-neutral-700 bg-gray-50 dark:bg-neutral-900 text-xs font-bold text-gray-800 dark:text-white shrink-0"
                            >
                                {[10, 20, 40, 100, 200].map(g => (
                                    <option key={g} value={g}>{g} Ayet / gün</option>
                                ))}
                            </select>
                        </div>

                        <div>
                            <p className="text-xs font-bold uppercase tracking-wider text-gray-500 dark:text-slate-400 mb-2 leading-snug">
                                Tam Uygulama Yedeği (Notlar + Listeler + Hatim + Ayarlar)
                            </p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                <button
                                    type="button"
                                    onClick={handleExportFullBackup}
                                    className="py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold flex items-center justify-center gap-1.5 transition-colors"
                                >
                                    <i className="fa-solid fa-cloud-arrow-down"></i> Tüm Veriyi Yedekle
                                </button>
                                <label className="py-2.5 px-3 rounded-xl bg-gray-50 dark:bg-neutral-900 border border-emerald-500 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors">
                                    <i className="fa-solid fa-cloud-arrow-up"></i> Yedekten Yükle
                                    <input type="file" accept=".json" className="hidden" onChange={handleImportFullBackup} />
                                </label>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
};

export default ViewSettingsModal;
