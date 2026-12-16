import React, { useState } from 'react';
import { useQuranPrefs, useQuranData, useQuranAudio } from '../QuranContext.jsx';
import { getSurahNameTR, normalizeText } from '../constants.js';
import { CURATED_COLLECTIONS } from '../sajdahAndCollections.js';

const PlaylistsView = () => {
    const { showToast } = useQuranPrefs();
    const { playlists, setPlaylists, renamePlaylist, activePlaylist, setActivePlaylist, openCuratedCollection, setViewMode } = useQuranData();
    const { closePlayer, playbackPlaylistRef } = useQuranAudio();
    const [editingId, setEditingId] = useState(null);
    const [editingName, setEditingName] = useState('');

    const exportPlaylistsJson = () => {
        if (playlists.length === 0) { showToast('Kaydedilmiş liste yok.'); return; }
        const blob = new Blob([JSON.stringify(playlists, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `kuran-listeler-${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(a);
        try {
            a.click();
        } finally {
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 10000);
        }
        showToast(`${playlists.length} liste yedeklendi.`);
    };

    const importPlaylistsJson = (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (ev) => {
            try {
                const data = JSON.parse(ev.target.result);
                if (!Array.isArray(data)) { showToast('Geçersiz dosya formatı.'); return; }
                const validated = [];
                for (const p of data) {
                    if (!p || typeof p !== 'object' || !p.id || typeof p.name !== 'string' || !p.name.trim() || !Array.isArray(p.items)) continue;
                    const cleanItems = p.items.map(item => {
                        if (!item || typeof item !== 'object') return null;
                        const num = parseInt(item.number, 10);
                        if (!(num >= 1 && num <= 6236)) return null;
                        const sNum = parseInt(item.surahNumber || item.surah?.number || 0, 10) || null;
                        const aNum = parseInt(item.numberInSurah, 10) || null;
                        const hasBody = typeof item.diyanet === 'string' && item.diyanet.trim().length > 0;
                        return {
                            number: num,
                            surahNumber: sNum,
                            numberInSurah: aNum,
                            surahName: (typeof item.surahName === 'string' && item.surahName.trim()) ? item.surahName.trim() : (sNum ? getSurahNameTR(sNum) : ''),
                            isPartial: item.isPartial !== undefined ? !!item.isPartial : !hasBody,
                            text: typeof item.text === 'string' ? item.text : undefined,
                            transliteration: typeof item.transliteration === 'string' ? item.transliteration : undefined,
                            audio: typeof item.audio === 'string' ? item.audio : undefined,
                            diyanet: typeof item.diyanet === 'string' ? item.diyanet : undefined,
                            yazir: typeof item.yazir === 'string' ? item.yazir : undefined,
                            ates: typeof item.ates === 'string' ? item.ates : undefined,
                            ozturk: typeof item.ozturk === 'string' ? item.ozturk : undefined,
                            yildirim: typeof item.yildirim === 'string' ? item.yildirim : undefined,
                            yuksel: typeof item.yuksel === 'string' ? item.yuksel : undefined
                        };
                    }).filter(Boolean);
                    validated.push({ id: String(p.id), name: p.name.trim(), items: cleanItems });
                }
                if (validated.length === 0) { showToast('Yüklenecek geçerli bir liste bulunamadı.'); return; }
                const byId = new Map(playlists.map(p => [String(p.id), { ...p, items: [...(p.items || [])] }]));
                let restoredCount = 0;
                for (const incoming of validated) {
                    const key = String(incoming.id);
                    const existing = byId.get(key);
                    if (!existing) {
                        byId.set(key, incoming);
                        restoredCount++;
                    } else {
                        // Duplicate-free merge: keep local items and add any missing ayahs from imported list
                        const seenNums = new Set(existing.items.map(i => Number(i.number)));
                        let addedAny = false;
                        for (const it of incoming.items) {
                            if (!seenNums.has(Number(it.number))) {
                                existing.items.push(it);
                                seenNums.add(Number(it.number));
                                addedAny = true;
                            }
                        }
                        if (addedAny) restoredCount++;
                    }
                }
                setPlaylists(Array.from(byId.values()));
                showToast(`${validated.length} liste işlendi (${restoredCount} eklendi/birleştirildi) ✓`);
            } catch (err) {
                console.error('Playlist import parse error', err);
                showToast('Geçersiz dosya formatı.');
            }
        };
        reader.onerror = () => showToast('Dosya okunamadı.');
        reader.readAsText(file);
        e.target.value = '';
    };

    const exportPlaylistTxt = (p, e) => {
        e.stopPropagation();
        const lines = p.items.filter(it => !it.isPartial).map((it, i) => {
            const sName = it.surahName || (it.surahNumber ? getSurahNameTR(it.surahNumber) : '');
            return `${i + 1}. ${sName} ${it.numberInSurah}. Ayet\n${it.text || ''}\n${it.transliteration || ''}\n${it.diyanet || ''}\n`;
        });
        if (lines.length === 0) { showToast('Liste henüz yüklenmedi, lütfen önce listeyi açın.'); return; }
        const content = `${p.name}\n${'='.repeat(p.name.length)}\n\n${lines.join('\n')}`;
        const blob = new Blob(['\uFEFF', content], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        const safeFileName = normalizeText(p.name).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '') || 'liste';
        a.download = `${safeFileName}.txt`;
        document.body.appendChild(a);
        try {
            a.click();
        } finally {
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 10000);
        }
        showToast(`'${p.name}' metin olarak aktarıldı.`);
    };

    const deletePlaylist = (p, e) => {
        e.stopPropagation();
        const deletedSnapshot = { ...p, items: [...(p.items || [])] };
        const originalIdx = playlists.findIndex(x => String(x.id) === String(p.id));
        const wasActive = String(activePlaylist?.id) === String(p.id);
        if (String(playbackPlaylistRef.current?.id) === String(p.id)) closePlayer();
        setPlaylists(prev => prev.filter(x => String(x.id) !== String(p.id)));
        if (wasActive) {
            setActivePlaylist(null);
            setViewMode('playlists_list');
        }
        showToast(`'${p.name}' listesi silindi.`, {
            actionLabel: 'Geri Al',
            duration: 6000,
            onAction: () => {
                setPlaylists(prev => {
                    if (prev.some(x => String(x.id) === String(deletedSnapshot.id))) return prev;
                    const copy = [...prev];
                    const idx = originalIdx >= 0 && originalIdx <= copy.length ? originalIdx : copy.length;
                    copy.splice(idx, 0, deletedSnapshot);
                    return copy;
                });
                showToast(`'${deletedSnapshot.name}' geri yüklendi ✓`);
            }
        });
    };

    const startRename = (p, e) => {
        e.stopPropagation();
        setEditingId(p.id);
        setEditingName(p.name);
    };

    const commitRename = (p, e) => {
        e?.stopPropagation?.();
        if (editingName.trim() && editingName.trim() !== p.name) {
            renamePlaylist(p.id, editingName.trim());
        }
        setEditingId(null);
        setEditingName('');
    };

    return (
        <div className="fade-in transition-colors duration-300">
            <div className="flex justify-between items-center mb-6 flex-wrap gap-2">
                <div>
                    <h2 className="text-2xl font-bold flex items-center gap-2 dark:text-slate-100">
                        <i className="fa-solid fa-layer-group text-emerald-600"></i> Listelerim
                    </h2>
                    <p className="text-sm text-gray-500 dark:text-slate-400 mt-1">{playlists.length} liste oluşturuldu</p>
                </div>
                <div className="flex gap-2 items-center">
                    <button title="Tüm listeleri yedek olarak bilgisayarına kaydet" onClick={exportPlaylistsJson} className="flex items-center gap-1.5 text-xs bg-emerald-600 hover:bg-emerald-700 text-white px-2.5 py-1.5 rounded-lg font-bold shadow-sm transition-colors shrink-0">
                        <i className="fa-solid fa-file-export"></i> Yedekle
                    </button>
                    <label title="Daha önce kaydettiğin listeleri yükle" className="flex items-center gap-1.5 text-xs bg-white dark:bg-black border border-emerald-500 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-900/20 px-2.5 py-1.5 rounded-lg font-bold shadow-sm cursor-pointer transition-colors shrink-0">
                        <i className="fa-solid fa-file-import"></i> Yükle
                        <input type="file" accept=".json" className="hidden" onChange={importPlaylistsJson} />
                    </label>
                </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {playlists.map(p => (
                    <div
                        key={p.id}
                        onClick={() => { setActivePlaylist(p); setViewMode('playlist_view'); }}
                        className="bg-white dark:bg-black p-4 rounded-xl shadow-sm border border-gray-200 dark:border-neutral-800 cursor-pointer hover:border-emerald-400 transition relative group"
                    >
                        <div className="absolute top-2 right-2 flex gap-1">
                            <button aria-label={`${p.name} listesini yeniden adlandır`} title="Yeniden adlandır" onClick={(e) => startRename(p, e)} className="w-8 h-8 flex items-center justify-center rounded-full text-slate-600 bg-slate-100 hover:bg-slate-200 dark:text-slate-300 dark:bg-neutral-900 dark:hover:bg-neutral-800 border border-slate-200/70 dark:border-neutral-700 hover:scale-105 active:scale-95 transition-all shadow-sm">
                                <i className="fa-solid fa-pen text-xs"></i>
                            </button>
                            <button aria-label={`${p.name} listesini metin olarak aktar`} title="Metin olarak aktar" onClick={(e) => exportPlaylistTxt(p, e)} className="w-8 h-8 flex items-center justify-center rounded-full text-emerald-600 bg-emerald-50 hover:bg-emerald-100 dark:text-emerald-400 dark:bg-emerald-950/40 dark:hover:bg-emerald-900/50 border border-emerald-200/50 dark:border-emerald-800/30 hover:scale-105 active:scale-95 transition-all shadow-sm">
                                <i className="fa-solid fa-download text-xs"></i>
                            </button>
                            <button aria-label={`${p.name} listesini sil`} title="Listeyi sil" onClick={(e) => deletePlaylist(p, e)} className="w-8 h-8 rounded-full flex items-center justify-center text-red-500 bg-red-50 hover:bg-red-100 dark:text-red-400 dark:bg-red-950/40 dark:hover:bg-red-900/50 border border-red-200/50 dark:border-red-800/30 hover:scale-105 active:scale-95 transition-all shadow-sm">
                                <i className="fa-solid fa-eraser text-xs"></i>
                            </button>
                        </div>
                        {editingId === p.id ? (
                            <div className="pr-28 flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                                <input
                                    type="text"
                                    autoFocus
                                    value={editingName}
                                    onChange={(e) => setEditingName(e.target.value)}
                                    onKeyDown={(e) => {
                                        if (e.key === 'Enter') commitRename(p, e);
                                        if (e.key === 'Escape') { setEditingId(null); setEditingName(''); }
                                    }}
                                    aria-label="Yeni liste adı"
                                    className="flex-1 min-w-0 text-sm font-bold px-2 py-1 rounded border border-emerald-400 bg-white dark:bg-neutral-900 dark:text-white outline-none"
                                />
                                <button type="button" onClick={(e) => commitRename(p, e)} aria-label="Kaydet" className="px-2 py-1 rounded bg-emerald-600 text-white text-xs font-bold">
                                    <i className="fa-solid fa-check"></i>
                                </button>
                            </div>
                        ) : (
                            <h3 className="font-bold text-lg pr-28 dark:text-slate-100 truncate">{p.name}</h3>
                        )}
                        <p className="text-sm text-gray-500 dark:text-slate-400">{p.items.length} Ayet</p>
                    </div>
                ))}
                {playlists.length === 0 && (
                    <p className="text-gray-500 dark:text-slate-400 italic">Henüz kişisel liste oluşturmadınız.</p>
                )}
            </div>

            {/* Curated Dua & Topic Collections */}
            <div className="mt-10 pt-6 border-t border-gray-200 dark:border-neutral-800">
                <div className="mb-4">
                    <h3 className="text-lg font-bold flex items-center gap-2 text-gray-800 dark:text-slate-100">
                        <i className="fa-solid fa-hands-praying text-amber-500"></i>
                        Kur'an'dan Dualar & Konu Koleksiyonları
                    </h3>
                    <p className="text-xs text-gray-500 dark:text-slate-400 mt-0.5">
                        Tek tıkla okuyup sırayla dinleyebileceğiniz seçkin ayet listeleri
                    </p>
                </div>
                <div data-testid="curated-collections-grid" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {CURATED_COLLECTIONS.map(col => (
                        <button
                            key={col.id}
                            type="button"
                            onClick={() => openCuratedCollection(col)}
                            className="text-left bg-white dark:bg-black p-4 rounded-xl border border-gray-200 dark:border-neutral-800 hover:border-emerald-500 hover:shadow-md transition-all group"
                        >
                            <div className="flex items-center justify-between gap-2 mb-1.5">
                                <span className="w-8 h-8 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-400 flex items-center justify-center">
                                    <i className={`fa-solid ${col.icon} text-sm`}></i>
                                </span>
                                <span className="text-xs font-bold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-neutral-900 text-slate-600 dark:text-slate-300">
                                    {col.items.length} Ayet
                                </span>
                            </div>
                            <div className="font-bold text-sm text-gray-800 dark:text-slate-100 group-hover:text-emerald-600 transition-colors">
                                {col.name}
                            </div>
                            <p className="text-xs text-gray-500 dark:text-slate-400 mt-1 line-clamp-2">
                                {col.desc}
                            </p>
                        </button>
                    ))}
                </div>
            </div>
        </div>
    );
};

export default PlaylistsView;
