import { expect, test } from '@playwright/test';
import { globalAyah, mockApi } from './helpers/mockApi.js';

const KEHF_35 = { surah: 'Kehf', number: 2175, numberInSurah: 35, surahNumber: 18 };
const isPhone = (page) => page.viewportSize().width < 768;
const searchBox = (page) => page.getByLabel('Ayet, sure, cüz veya sayfa ara');
const card = (page, surah, ayah) => page.locator(`#ayah-${globalAyah(surah, ayah)} >> visible=true`);
const player = (page) => page.getByRole('region', { name: 'Ses çalar' });
const title = (page) => page.locator('#main-scroll h2').first();
const bookmark = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('quran_bookmark')));
const audioState = (page) => page.evaluate(() => {
    const a = document.querySelector('body > audio');
    return { playing: !a.paused && !a.ended, src: a.src, time: a.currentTime };
});

async function openMenu(page) {
    if (!isPhone(page)) return page.locator('aside');
    await page.getByRole('button', { name: 'Cüz, Sayfa ve Hatim menüsünü aç' }).click();
    return page.getByRole('dialog', { name: 'Sure, Cüz ve Hatim Menüsü' });
}

async function searchFor(page, text) {
    await searchBox(page).fill(text);
    await expect(page.getByTestId('search-results-heading')).toBeVisible({ timeout: 30000 });
    await expect(page.locator('#main-scroll [id^=ayah-] >> visible=true').first()).toBeVisible();
}

test.describe('Düzeltilen hataların kalıcı testleri', () => {
    let net;
    test.beforeEach(async ({ context }) => {
        net = await mockApi(context);
    });
    const open = async (page, path = '/', bookmarkValue = null) => {
        if (bookmarkValue) {
            await page.addInitScript((b) => {
                if (!localStorage.getItem('quran_bookmark')) localStorage.setItem('quran_bookmark', JSON.stringify(b));
            }, bookmarkValue);
        }
        await page.goto(path);
        await expect(page.locator('#main-scroll [id^=ayah-] >> visible=true').first()).toBeVisible({ timeout: 20000 });
    };

    test('1 · aynı sure yüklenirken yeniden istenince açılır ve doğru ayete gider', async ({ page }) => {
        await open(page);
        net.delay.surah = 1500;
        await searchBox(page).pressSequentially('bakara 183', { delay: 40 });
        await page.waitForTimeout(900);
        await searchBox(page).press('Enter');
        await expect(card(page, 2, 183)).toBeVisible({ timeout: 15000 });
        await expect(card(page, 2, 183)).toBeInViewport({ timeout: 5000 });
    });

    test('1 · sure sunucudan gelmezse hata gösterilir ve "tekrar dene" çalışır', async ({ page }) => {
        await open(page);
        net.fail.surah = true;
        await page.evaluate(() => { location.hash = '#quran/112'; });
        const retry = page.locator('#main-scroll').getByRole('button', { name: /tekrar dene/i });
        await expect(retry).toBeVisible({ timeout: 20000 });
        net.fail.surah = false;
        await retry.click();
        await expect(card(page, 112, 1)).toBeVisible();
    });

    test('2 · Renkli Tecvid hiçbir zaman köşeli parantez veya kod göstermez', async ({ page }) => {
        net.tajweedText = 'سَبَق[o[ُوٓ[s[اْ]‌ۚ] إِ[g[نّ]َ [b[لَّ]هُمْ';
        await page.addInitScript(() => localStorage.setItem('quran_viewPrefs_v1', JSON.stringify({ arabicScript: 'tajweed' })));
        await open(page, '/#quran/8');
        const verse = card(page, 8, 2);
        await expect(verse).toContainText('سَبَق');
        // Only this verse's sample holds brackets, so nothing on the card may contain any
        expect(await verse.innerText()).not.toMatch(/[[\]]/);
        expect(await verse.locator('[data-word-index]').allInnerTexts()).toHaveLength(3);
    });

    test('3 · yalnızca bakmak "Son Okunan" yerini değiştirmez, dinlemek değiştirir', async ({ page, browserName }) => {
        await open(page, '/#quran/2/255', KEHF_35);
        await expect(card(page, 2, 255)).toBeInViewport({ timeout: 10000 });
        await searchBox(page).fill('ihlas 2');
        await expect(card(page, 112, 2)).toBeVisible();
        await page.waitForTimeout(1200);
        expect(await bookmark(page)).toMatchObject({ surahNumber: 18, numberInSurah: 35 });
        test.skip(browserName === 'webkit', 'WebKit test tarayıcısında ses çalınamıyor');
        await card(page, 112, 2).getByRole('button', { name: 'Dinle' }).click();
        await expect.poll(async () => (await bookmark(page)).surahNumber).toBe(112);
    });

    test('4 · iki sekme birbirinin listelerini silmez, silinen liste geri gelmez', async ({ page, context }) => {
        await open(page);
        const other = await context.newPage();
        await open(other);
        const addList = async (p, name) => {
            await card(p, 1, 1).getByLabel('Listeye ekle').first().click();
            await p.getByLabel('Yeni liste adı').fill(name);
            await p.getByLabel('Yeni liste adı').press('Enter');
        };
        await addList(page, 'Birinci sekme');
        await addList(other, 'İkinci sekme');
        for (const p of [page, other]) {
            await p.getByRole('button', { name: /Listelerim/i }).click();
            await expect(p.getByRole('heading', { name: 'Birinci sekme' })).toBeVisible();
            await expect(p.getByRole('heading', { name: 'İkinci sekme' })).toBeVisible();
        }
        await other.reload();
        await expect(other.getByRole('heading', { name: 'Birinci sekme' })).toBeVisible();
        await expect(other.getByRole('heading', { name: 'İkinci sekme' })).toBeVisible();
    });

    test('5 · depolama doluyken "hazır" denmez, kaydedilemeyen not için uyarı çıkar', async ({ page }) => {
        await page.addInitScript(() => {
            const put = IDBObjectStore.prototype.put;
            IDBObjectStore.prototype.put = function (...args) {
                if (['bigCache', 'notes'].includes(this.name)) throw new DOMException('dolu', 'QuotaExceededError');
                return put.apply(this, args);
            };
        });
        await open(page);
        await card(page, 1, 1).getByLabel('Not al').click();
        await card(page, 1, 1).getByLabel('Ayet notunuz').fill('önemli not');
        await expect(page.getByRole('status').filter({ hasText: /not.*kaydedilemedi/i })).toBeVisible();

        const menu = await openMenu(page);
        await menu.getByRole('button', { name: /^Çevrimdışı/ }).click();
        await menu.getByTestId('btn-download-full-text').click();
        await expect(page.getByRole('status').filter({ hasText: /depolama alanı yok/i })).toBeVisible({ timeout: 30000 });
        await expect(menu.getByTestId('fulltext-offline-ready')).toHaveCount(0);
        page.on('dialog', d => d.accept()); // the page asks before leaving, because the note is not saved
    });

    test('6 · metin paketi silinince tek tek indirilen sure çevrimdışı açılmaya devam eder', async ({ page, context }) => {
        await open(page);
        await page.getByRole('button', { name: 'Sureyi çevrimdışı indir' }).click();
        await expect(page.getByRole('button', { name: 'Çevrimdışı hazır' }).first()).toBeVisible({ timeout: 20000 });
        const menu = await openMenu(page);
        await menu.getByRole('button', { name: /^Çevrimdışı/ }).click();
        await menu.getByTestId('btn-download-full-text').click();
        await expect(menu.getByTestId('fulltext-offline-ready')).toBeVisible({ timeout: 40000 });
        await menu.getByTestId('btn-clear-full-text').click();
        await menu.getByRole('button', { name: 'Evet, Sil' }).click();
        await expect(menu.getByTestId('btn-download-full-text')).toBeVisible();
        const stored = await page.evaluate(() => new Promise((resolve, reject) => {
            const req = indexedDB.open('quran_app');
            req.onerror = () => reject(req.error);
            req.onsuccess = () => {
                const keys = req.result.transaction('bigCache').objectStore('bigCache').getAllKeys();
                keys.onsuccess = () => { resolve(keys.result.filter(k => /^quran_surah_v1_/.test(k))); req.result.close(); };
            };
        }));
        // (the neighbour surah may be prepared again in the meantime; the other 112 must be gone)
        expect(stored.filter(k => k !== 'quran_surah_v1_2')).toEqual(['quran_surah_v1_1']);
        await context.setOffline(true);
        if (isPhone(page)) await page.keyboard.press('Escape');
        await page.evaluate(() => { location.hash = '#quran/2'; });
        await page.waitForTimeout(600);
        await page.evaluate(() => { location.hash = '#quran/1'; });
        await expect(card(page, 1, 7)).toBeVisible();
        await context.setOffline(false);
    });

    test.describe('ses', () => {
        test.skip(({ browserName }) => browserName === 'webkit', 'WebKit test tarayıcısında ses çalınamıyor');

        test('8 · aramadan çalarken aramadan çıkılınca sıradaki sonuçla sürer, "Git" ayeti gösterir', async ({ page }) => {
            await open(page);
            await searchFor(page, 'sabır');
            await page.locator('#main-scroll [id^=ayah-] >> visible=true').first().getByRole('button', { name: 'Dinle' }).click();
            await expect.poll(async () => (await audioState(page)).playing).toBe(true);
            const first = await player(page).locator('h3').first().innerText();
            await page.getByRole('button', { name: 'Listeye Dön' }).click();
            await expect(player(page).locator('h3').first()).not.toHaveText(first, { timeout: 12000 });
            await expect.poll(async () => (await audioState(page)).playing).toBe(true);
            await player(page).getByRole('button', { name: /ayete git/i }).click();
            await expect(page.locator('#main-scroll [id^=ayah-] >> visible=true').first()).toBeVisible();
            await expect(title(page)).not.toContainText('Sonuçları');
        });

        test('9 · zaman bilgisi geç gelirse yanlış ayet duyulmaz', async ({ page }) => {
            net.delay.timestamps = 9000;
            await open(page);
            await page.evaluate(() => {
                window.__wrongSound = 0;
                setInterval(() => {
                    const a = document.querySelector('body > audio');
                    const wholeSurah = a && a.src.includes('/qdc/mock/') && a.currentTime < 30; // verse 5 starts at 34 s
                    if (wholeSurah && !a.paused && !a.muted) window.__wrongSound++;
                }, 50);
            });
            await card(page, 1, 5).getByRole('button', { name: 'Dinle' }).click();
            await expect.poll(async () => (await audioState(page)).src, { timeout: 8000 }).toContain('001005');
            await expect(player(page)).toContainText('5/7');
            expect(await page.evaluate(() => window.__wrongSound)).toBe(0);
        });

        test('10 · zaman bilgisi hiç yoksa "Sonraki ayet" sonraki sureye atlamaz', async ({ page }) => {
            net.fail.timestamps = true;
            await open(page);
            await card(page, 1, 1).getByRole('button', { name: 'Dinle' }).click();
            await expect(player(page)).toContainText('1/7');
            await player(page).getByRole('button', { name: 'Sonraki ayet' }).click();
            await expect(player(page)).toContainText('2/7');
            await expect(title(page)).toContainText('Fâtiha');
        });

        test('11 · hıfz aralığına 25 yazılabilir', async ({ page }) => {
            await open(page, '/#quran/2/10');
            await card(page, 2, 10).getByRole('button', { name: 'Dinle' }).click();
            await player(page).getByRole('button', { name: 'Hıfz aralığı ayarla' }).click();
            const panel = page.getByTestId('popover-hifz');
            const end = panel.getByLabel(/Bitiş Ayeti/);
            await end.fill('');
            await expect(end).toHaveValue('');
            await end.pressSequentially('25', { delay: 80 });
            await expect(end).toHaveValue('25');
            await end.fill('9999');
            await end.blur();
            await expect(end).toHaveValue('286');
            await end.fill('25');
            await panel.getByRole('button', { name: /Aralığı Başlat/ }).click();
            await expect(player(page).getByRole('button', { name: 'Hıfz aralığı ayarla' })).toContainText('-25');
        });
    });

    test('12 · tefsir açılır, kapanmış dipnot servisine istek gitmez, \\N yerine ortak açıklama gelir', async ({ page }) => {
        await open(page, '/#quran/2/123');
        const verse = card(page, 2, 123);
        await verse.getByRole('button', { name: /Tefsir ve/ }).click();
        await verse.getByRole('button', { name: 'Tefsir Metnini Buraya Getir' }).click();
        await expect(verse).toContainText('Tefsir 2:122');
        await expect(verse.getByTestId('tafsir-shared-note')).toContainText('122. ayetle birlikte');
        await expect(verse).not.toContainText('\\N');
        expect(net.requests.filter(u => u.includes('acikkuran'))).toEqual([]);
    });

    test('13 · geri tuşu: aramadan sureye, açık listeden listelere döner', async ({ page }) => {
        await open(page);
        await searchFor(page, 'sabır');
        await page.goBack();
        await expect(page.getByTestId('search-results-heading')).toHaveCount(0);
        await expect(card(page, 1, 1)).toBeVisible();

        await page.getByRole('button', { name: /Listelerim/i }).click();
        await page.getByTestId('curated-collections-grid').getByRole('button').first().click();
        await expect(page.getByRole('button', { name: /Listelerime Kaydet/i })).toBeVisible();
        await page.goBack();
        await expect(page.getByTestId('curated-collections-grid')).toBeVisible();
        await page.goForward();
        await expect(page.getByRole('button', { name: /Listelerime Kaydet/i })).toBeVisible();
        await page.goBack();
        await page.goBack();
        await expect(card(page, 1, 1)).toBeVisible();
    });

    test('14 · sure listesi sunucusu hiç cevap vermese de uygulama açılır', async ({ page }) => {
        net.delay.surahList = 60000;
        await page.goto('/');
        await expect(card(page, 1, 1)).toBeVisible({ timeout: 8000 });
    });

    test('15 · ilk arama yazarken duraklansa da mealleri yalnızca bir kez indirir', async ({ page }) => {
        await open(page);
        net.delay.bulk = 2000;
        for (const part of ['sab', 'ır', ' di']) {
            await searchBox(page).pressSequentially(part, { delay: 40 });
            await page.waitForTimeout(800);
        }
        await expect(page.getByTestId('search-results-heading')).toBeVisible({ timeout: 30000 });
        await expect(page.locator('#main-scroll [id^=ayah-] >> visible=true').first()).toBeVisible();
        expect(net.requests.filter(u => /\/v1\/quran\//.test(u))).toHaveLength(8);
    });

    test('16 · yüklenemeyen bölüm "Tekrar Dene" veya "Sayfayı Yenile" ile düzelir', async ({ page }) => {
        await page.route('**/assets/HelpModal*', r => r.abort());
        await open(page);
        await page.getByRole('button', { name: 'Kullanım rehberi' }).first().click();
        await expect(page.getByText('Bölüm yüklenemedi')).toBeVisible({ timeout: 15000 });
        await page.unroute('**/assets/HelpModal*');
        await page.getByRole('button', { name: 'Tekrar Dene' }).click();
        await expect(page.getByRole('dialog', { name: 'Kullanım Rehberi' }).or(page.getByRole('button', { name: 'Sayfayı Yenile' }))).toBeVisible({ timeout: 15000 });
    });

    test('18 · silinen not "Geri Al" ile döner', async ({ page }) => {
        await open(page);
        const verse = card(page, 1, 1);
        await verse.getByLabel('Not al').click();
        await verse.getByLabel('Ayet notunuz').fill('silinmemesi gereken not');
        await page.waitForTimeout(500);
        await verse.getByLabel('Notu sil').click();
        await page.getByRole('status').getByRole('button', { name: 'Geri Al' }).click();
        await expect(page.getByRole('status')).toContainText('geri getirildi');
        await page.reload();
        await page.getByRole('button', { name: /Notlarım/i }).click();
        await expect(page.locator('#main-scroll')).toContainText('silinmemesi gereken not');
    });

    test('18 · başka kârinin kayıtlarını değiştirecek indirme önce sorar', async ({ page }) => {
        await open(page);
        await page.evaluate(async () => {
            const url = 'https://download.quranicaudio.com/husari/36.mp3';
            await (await caches.open('quran-audio-v2')).put(url, new Response('ses'));
            localStorage.setItem('quran_offline_surahs_v1', JSON.stringify({
                36: { surahNumber: 36, surahName: 'Yâsîn', reciterId: 6, reciterName: 'Husari', audioUrl: url, bytes: 5000, downloadedAt: 1 }
            }));
        });
        const stored = () => page.evaluate(async () => [
            (await (await caches.open('quran-audio-v2')).keys()).length,
            Object.keys(JSON.parse(localStorage.getItem('quran_offline_surahs_v1') || '{}')).join()
        ]);
        await expect.poll(stored).toEqual([1, '36']);
        await page.reload();
        await expect(card(page, 1, 1)).toBeVisible();
        expect(await stored(), 'the browser kept the recording over the reload').toEqual([1, '36']);
        const menu = await openMenu(page);
        await menu.getByRole('button', { name: /^Çevrimdışı/ }).click();
        await menu.getByRole('button', { name: /Tüm Kur'an Ses/ }).click();
        await expect(menu.getByTestId('replace-audio-warning')).toContainText('Husari');
        const before = net.requests.filter(u => /download\..*\.mp3/.test(u)).length;
        await menu.getByTestId('btn-download-full-audio').click();
        await expect(menu.getByTestId('btn-confirm-replace-audio')).toBeVisible();
        await menu.getByRole('button', { name: 'Vazgeç' }).click();
        await expect(menu.getByTestId('btn-download-full-audio')).toBeVisible();
        expect(net.requests.filter(u => /download\..*\.mp3/.test(u)).length).toBe(before);
    });

    test('telefonda sure çubuğu başlığın hemen altında durur, yazının üstüne binmez', async ({ page }) => {
        test.skip(!isPhone(page), 'Bu çubuk yalnızca telefonda var');
        await open(page, '/#quran/2');
        const place = () => page.evaluate(() => {
            const box = (selector) => document.querySelector(selector).getBoundingClientRect();
            const bar = document.querySelector('[data-testid=mobile-surah-bar]');
            return {
                gap: box('[data-testid=mobile-surah-bar]').top - box('header').bottom,
                bottom: bar.getBoundingClientRect().bottom,
                opacity: Number(getComputedStyle(bar).opacity),
                titleTop: box('#main-scroll h2').top
            };
        });
        const scrollBy = async (pixels) => {
            for (let i = 0; i < 10; i++) {
                await page.evaluate((d) => document.querySelector('#main-scroll').scrollBy(0, d), pixels / 10);
                await page.waitForTimeout(40);
            }
            await page.waitForTimeout(500);
        };
        const atStart = await place();
        expect(atStart.gap).toBeGreaterThanOrEqual(0);
        expect(atStart.gap).toBeLessThan(24);
        expect(atStart.titleTop).toBeGreaterThan(atStart.bottom);

        await scrollBy(1500);
        const down = await place();
        expect(down.bottom).toBeLessThanOrEqual(0);
        expect(down.opacity).toBe(0);

        await scrollBy(-500);
        const up = await place();
        expect(up.gap).toBeGreaterThanOrEqual(0);
        expect(up.gap).toBeLessThan(24);
        expect(up.opacity).toBe(1);
    });

    test('telefonda dinlerken açılan başlık sekmelere basacak kadar açık kalır', async ({ page, context, browserName }) => {
        test.skip(!isPhone(page), 'Başlık yalnızca telefonda gizlenir');
        test.skip(browserName === 'webkit', 'WebKit test tarayıcısında ses çalınamıyor');
        await mockApi(context, { surahSeconds: 286 }); // one second per verse: a new verse is followed every second
        await open(page, '/#quran/2');
        const header = page.locator('#quran-root > div > header');
        await card(page, 2, 1).getByRole('button', { name: 'Dinle' }).click();
        await expect(header).toHaveClass(/quran-header-hidden/, { timeout: 10000 });

        const firstVerse = await player(page).innerText();
        await expect(async () => { // like a finger: pull the page down until the header is there
            await page.evaluate(() => {
                const list = document.getElementById('main-scroll');
                list.dispatchEvent(new Event('touchstart'));
                list.scrollTop = Math.max(0, list.scrollTop - 60);
            });
            await expect(header).not.toHaveClass(/quran-header-hidden/, { timeout: 150 });
        }).toPass({ timeout: 10000, intervals: [50] });
        for (let i = 0; i < 25; i++) {
            expect(await header.getAttribute('class')).not.toContain('quran-header-hidden');
            await page.waitForTimeout(100);
        }
        expect(await player(page).innerText()).not.toBe(firstVerse); // verses did change meanwhile
        await expect(header).toHaveClass(/quran-header-hidden/, { timeout: 10000 }); // and later it follows again
    });
});
