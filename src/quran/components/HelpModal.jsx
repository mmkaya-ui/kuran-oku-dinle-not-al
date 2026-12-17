import React, { useRef, useState } from 'react';
import { errorReportsEnabled, setErrorReportsEnabled } from '../../lib/errorReport.js';
import { RECITERS } from '../constants.js';
import { useModalBackHandler } from '../useModalBackHandler.js';

const SourceLink = ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer" className="font-semibold text-emerald-700 dark:text-emerald-400 underline underline-offset-2">{children}</a>
);

const SourcesSection = () => (
    <section data-testid="sources-section">
        <h3 className="font-bold text-emerald-700 dark:text-emerald-400 mb-2 flex items-center gap-2"><i className="fa-solid fa-book text-xs"></i> Kaynaklar</h3>
        <ul className="space-y-2 pl-2">
            <li><span className="font-semibold">Arapça metin:</span> <SourceLink href="https://tanzil.net">Tanzil Project</SourceLink> (Copyright © 2007-2026 Tanzil Project, <SourceLink href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</SourceLink>). Metin aynen kullanılır, değiştirilmez. Tecvid renkleri ve dağıtım: <SourceLink href="https://alquran.cloud">AlQuran Cloud / Islamic Network</SourceLink>.</li>
            <li><span className="font-semibold">Mealler:</span> Türkiye Diyanet Vakfı, Elmalılı M. Hamdi Yazır, Süleyman Ateş, Yaşar Nuri Öztürk, Suat Yıldırım, Edip Yüksel. Her meal çevirmeninin eseridir.</li>
            <li><span className="font-semibold">Tefsir:</span> Diyanet İşleri Başkanlığı, <em>Kur'an Yolu</em> (Hayreddin Karaman, Mustafa Çağrıcı, İbrahim Kâfi Dönmez, Sadrettin Gümüş).</li>
            <li><span className="font-semibold">Ses kayıtları ve kelime zamanları:</span> <SourceLink href="https://quran.com">Quran.com / Quran Foundation</SourceLink>, <SourceLink href="https://quranicaudio.com">QuranicAudio</SourceLink>. Okuyanlar: {RECITERS.map(r => r.name).join(', ')}.</li>
            <li><span className="font-semibold">Kelime manaları:</span> <SourceLink href="https://qul.tarteel.ai">QUL, Tarteel</SourceLink> ve Quran.com.</li>
            <li><span className="font-semibold">Yazı tipleri ve simgeler:</span> Amiri, Scheherazade New, Noto Naskh Arabic, Inter (SIL OFL 1.1) ve Font Awesome Free (CC BY 4.0).</li>
        </ul>
    </section>
);

const PrivacySection = () => {
    const [reports, setReports] = useState(errorReportsEnabled);
    return (
        <section data-testid="privacy-section">
            <h3 className="font-bold text-emerald-700 dark:text-emerald-400 mb-2 flex items-center gap-2"><i className="fa-solid fa-shield-halved text-xs"></i> Gizlilik</h3>
            <ul className="space-y-2 pl-2">
                <li>Notlarınız, listeleriniz, hatminiz ve aramalarınız yalnızca bu cihazda durur. Üyelik ve takip yoktur. Ses dinlerken kayıt doğrudan Quran.com sunucularından gelir.</li>
                <li>
                    <label className="flex items-start gap-2.5 cursor-pointer">
                        <input
                            type="checkbox"
                            checked={reports}
                            onChange={(e) => { setErrorReportsEnabled(e.target.checked); setReports(e.target.checked); }}
                            className="mt-0.5 w-4 h-4 accent-emerald-600 shrink-0"
                        />
                        <span>Uygulama hata verirse hatanın teknik bilgisi (hata yazısı, sürüm, tarayıcı türü) bize iletilsin. Notlarınız, aramalarınız ve hangi ayeti okuduğunuz gönderilmez.</span>
                    </label>
                </li>
            </ul>
        </section>
    );
};

const HelpModal = ({ isOpen, onClose }) => {
    const dialogRef = useRef(null);
    useModalBackHandler(isOpen, 'help-modal', onClose, { containerRef: dialogRef });

    if (!isOpen) return null;

    return (
        <div className="fixed inset-0 z-[200] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Kullanım Rehberi" onClick={onClose}>
            <div className="absolute inset-0 bg-black/50"></div>
            <div ref={dialogRef} tabIndex={-1} className="relative bg-white dark:bg-gray-900 rounded-2xl shadow-2xl max-w-lg w-full max-h-[85vh] overflow-y-auto outline-none" onClick={e => e.stopPropagation()}>
                <div className="bg-emerald-600 text-white px-6 py-4 rounded-t-2xl flex justify-between items-center sticky top-0 z-10">
                    <h2 className="font-bold text-lg flex items-center gap-2"><i className="fa-solid fa-circle-question"></i> Kullanım Rehberi</h2>
                    <button onClick={onClose} aria-label="Kapat" className="w-8 h-8 flex items-center justify-center rounded-full hover:bg-emerald-500"><i className="fa-solid fa-xmark"></i></button>
                </div>
                <div className="p-6 space-y-5 text-sm text-gray-700 dark:text-gray-300">
                    <section>
                        <h3 className="font-bold text-emerald-700 dark:text-emerald-400 mb-2 flex items-center gap-2"><i className="fa-solid fa-magnifying-glass text-xs"></i> Arama & Navigasyon</h3>
                        <ul className="space-y-2 pl-2">
                            <li><span className="font-semibold">6 Meal + Okunuş + Harekesiz Arapça:</span> Çoklu kelime (<code className="bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded text-xs">namaz sabır</code>), tırnaklı birebir ifade (<code className="bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded text-xs">"sabır ve namaz"</code>), okunuş ve harekesiz Arapça araması çevrimdışı da süresiz çalışır.</li>
                            <li><span className="font-semibold">Sure İçi Arama & Hızlı Geçiş:</span> <code className="bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded text-xs">bakara: namaz</code> ile doğrudan sure içinde arayın; sure adı veya <code className="bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded text-xs">bakara namaz</code> yazınca sonuç tepesinde tek tık hızlı geçiş / filtre kartı çıkar.</li>
                            <li><span className="font-semibold">Ayete Doğrudan Gitme:</span> Sure adı + ayet no (<code className="bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded text-xs">Bakara 183</code>, <code className="bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded text-xs">2:255</code>, <code className="bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded text-xs">Amme 1</code>) veya <code className="bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded text-xs">Bakara suresi</code>.</li>
                            <li><span className="font-semibold">Cüz & Mushaf Sayfası:</span> <code className="bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded text-xs">cüz 30</code> / <code className="bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded text-xs">sayfa 250</code> yazın veya sol menüden anında atlayın.</li>
                        </ul>
                    </section>

                    <section>
                        <h3 className="font-bold text-emerald-700 dark:text-emerald-400 mb-2 flex items-center gap-2"><i className="fa-solid fa-sliders text-xs"></i> Okuma Modları, Tecvid, Ezber & Çevrimdışı</h3>
                        <ul className="space-y-2 pl-2">
                            <li><span className="font-semibold">Kart Modu ↔ Mushaf Akış Modu & 604 Sayfa:</span> Kutusuz kitap akışına geçebilir, <em>Önceki/Sonraki Sayfa</em> ile 1–604 Mushaf sayfalarını gezebilirsiniz. Secde ayetleri <strong>۩ Secde Ayeti</strong> rozetiyle işaretlenir.</li>
                            <li><span className="font-semibold">Sepya Tema, Hat & Font:</span> Ayarlardan <em>Açık / Sepya Mushaf / Koyu OLED</em> teması, <em>Sade / Osmanî / Renkli Tecvid</em> hattı ve <em>Amiri / Scheherazade / Noto Naskh</em> fontunu seçebilirsiniz.</li>
                            <li><span className="font-semibold">Ezber Testi & Kelime Manası:</span> <em>Ezber Testi</em> ile Arapça kelimeleri bulanıklaştırıp dokunarak açabilir; normal okumada herhangi bir Arapça kelimeye dokunarak Türkçe birebir manasını görebilirsiniz.</li>
                            <li><span className="font-semibold">Tam Kur'an Çevrimdışı İndirme:</span> Sol menüdeki <em>Çevrimdışı</em> sekmesinden tek tıkla <strong>Tüm Kur'an Metin + 6 Meal + 114 Tefsir (~28 MB)</strong> veya duraklatılabilir <strong>114 Sure Ses Paketi</strong> indirebilirsiniz.</li>
                            <li><span className="font-semibold">Tam Yedekleme & Hazır Koleksiyonlar:</span> Ayarlardan tüm not, liste, hatim ve tercihlerinizi tek <code className="bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded text-xs">.json</code> dosyasıyla yedekleyebilir; <em>Listelerim</em> altında hazır Dua/Konu koleksiyonlarına ulaşabilirsiniz.</li>
                        </ul>
                    </section>

                    <section>
                        <h3 className="font-bold text-emerald-700 dark:text-emerald-400 mb-2 flex items-center gap-2"><i className="fa-solid fa-play text-xs"></i> Kâri, Kelime Takibi, Mini-Oynatıcı & Hıfz</h3>
                        <ul className="space-y-2 pl-2">
                            <li><span className="font-semibold">Kâri Seçimi & Kelime-Kelime Takip:</span> 6 hafız (Afasi, Husari, Abdülbasit, Minşavi, Sudeys, Şatri) arasında anında geçiş yapın; okunan Arapça kelime tüm 6 kâride anlık olarak vurgulanır ve kelimeye dokunarak oraya atlayabilirsiniz.</li>
                            <li><span className="font-semibold">Katlanabilir Mini-Oynatıcı:</span> Oynatıcı çubuğunu tek dokunuşla ince tek satıra (Önceki · Oynat/Dur · Sonraki) küçültüp büyütebilirsiniz.</li>
                            <li><span className="font-semibold">Uyku Zamanlayıcısı:</span> 15 / 30 / 45 / 60 dakika veya <em>Sure bitince dur</em> seçeneğiyle kilit ekranda bile tam vaktinde durur.</li>
                            <li><span className="font-semibold">Hıfz (A–B Aralığı Tekrarı):</span> Sure içinde belirli ayet aralığını (örn. 1–5. ayetler) sonsuz veya belirli tur sayısıyla tekrar edin.</li>
                            <li>Klavye kısayolları: <code className="bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded text-xs">Space</code> oynat/duraklat · <code className="bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded text-xs">→</code> sonraki · <code className="bg-gray-100 dark:bg-gray-800 px-1.5 py-0.5 rounded text-xs">←</code> önceki ayet.</li>
                        </ul>
                    </section>

                    <section>
                        <h3 className="font-bold text-emerald-700 dark:text-emerald-400 mb-2 flex items-center gap-2"><i className="fa-solid fa-layer-group text-xs"></i> Listeler, Çoklu Ayraç & Kişisel Notlar</h3>
                        <ul className="space-y-2 pl-2">
                            <li>Ayetleri kişisel listelerinize ekleyebilir, liste içinde arama yapabilir, <em>Baştan Dinle</em> ile sırayla dinleyebilir, yeniden adlandırabilir, ayet sırasını ↑/↓ ile düzenleyebilir ve yanlışlıkla silinen listeyi <em>Geri Al</em> ile kurtarabilirsiniz.</li>
                            <li>Kart üzerindeki yer imi düğmesiyle <em>Son Okunan</em> dışında 3 renkli ayraç (<strong>Hatim / Ezber / Ders</strong>) atayabilir; oynatıcıdaki kaynak rozetine dokunarak aktif kuyruğu görüp istediğiniz ayete atlayabilirsiniz.</li>
                            <li><span className="font-semibold">Ayet Kartı:</span> Paylaş düğmesiyle ayeti resim yapın: tema, desen, boyut, kendi fotoğrafınız ve kısa notunuz. Kartta her zaman ayetin adresi yazar; <em>Tıklanır Bağlantı</em> sohbette ayeti seçtiğiniz renkte ve mealle gösterir, dokununca uygulamada açar.</li>
                            <li>Ayet kartlarındaki not simgesiyle notlar ekleyebilir, Notlarım sekmesinde <code>#etiket</code>, 6 meal, okunuş ve harekesiz Arapça ile anında arama yapabilirsiniz.</li>
                        </ul>
                    </section>

                    <SourcesSection />
                    <PrivacySection />
                </div>
            </div>
        </div>
    );
};

export default HelpModal;
