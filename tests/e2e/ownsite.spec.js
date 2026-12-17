import { readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';
import { AYAH_COUNTS } from '../../src/lib/surahParser.js';
import { globalAyah, mockApi } from './helpers/mockApi.js';

const FIELDS = ['text', 'transliteration', 'diyanet', 'yazir', 'ates', 'ozturk', 'yildirim', 'yuksel'];
const surahFile = (s) => ({
    v: 1,
    s,
    t: Object.fromEntries(FIELDS.map(f => [f, Array.from({ length: AYAH_COUNTS[s - 1] }, (_, i) => (f === 'text' ? 'سَبَقَ لِلَّهِ' : `Kendi ${f} S${s}A${i + 1}${s === 19 && i === 3 ? ' zekeriyya' : ''}`))]))
});
const ownSite = (path) => {
    const name = path.split('/data/')[1];
    let m;
    if (name === 'kuran/tam.json') return { v: 1, sureler: AYAH_COUNTS.map((_, i) => surahFile(i + 1)) };
    if ((m = /^kuran\/(\d+)\.json$/.exec(name))) return surahFile(Number(m[1]));
    if ((m = /^yazi\/(\w+)\/(\d+)\.json$/.exec(name))) return { v: 1, s: Number(m[2]), a: Array.from({ length: AYAH_COUNTS[m[2] - 1] }, () => 'ٱلْحَمْدُ') };
    return null;
};

const card = (page, surah, ayah) => page.locator(`#ayah-${globalAyah(surah, ayah)} >> visible=true`);
const searchBox = (page) => page.getByLabel('Ayet, sure, cüz veya sayfa ara');
const ready = (page) => expect(page.locator('#main-scroll [id^=ayah-] >> visible=true').first()).toBeVisible({ timeout: 20000 });

/** Writes notes straight into the app's own database, like an earlier visit would have done. */
const putNotes = (page, notes) => page.evaluate((list) => new Promise((resolve, reject) => {
    const open = indexedDB.open('quran_app');
    open.onerror = () => reject(open.error);
    open.onsuccess = () => {
        const tx = open.result.transaction('notes', 'readwrite');
        list.forEach(([key, value]) => tx.objectStore('notes').put(value, key));
        tx.oncomplete = () => { open.result.close(); resolve(); };
        tx.onerror = () => reject(tx.error);
    };
}), notes);
const readNotes = (page) => page.evaluate(() => new Promise((resolve) => {
    const open = indexedDB.open('quran_app');
    open.onsuccess = () => {
        const store = open.result.transaction('notes').objectStore('notes');
        const keys = store.getAllKeys();
        const values = store.getAll();
        values.onsuccess = () => { open.result.close(); resolve(Object.fromEntries(keys.result.map((k, i) => [k, values.result[i].text]))); };
    };
}));
const note = (surah, ayah, text) => [`quran_note_${surah}_${ayah}`, {
    text, surahNumber: surah, numberInSurah: ayah, number: globalAyah(surah, ayah), surahName: 'Deneme', savedAt: Date.now()
}];

test.describe('Kendi sitemizdeki metinler', () => {
    test('okuma, arama, hat ve sayfa geçişi dış sunucuya hiç sormadan çalışır', async ({ page, context }) => {
        const net = await mockApi(context);
        net.ownText = ownSite;
        await page.addInitScript(() => localStorage.setItem('quran_viewPrefs_v1', JSON.stringify({ arabicScript: 'uthmani' })));
        await page.goto('/#quran/18/35');
        await expect(card(page, 18, 35)).toContainText('Kendi diyanet S18A35', { timeout: 20000 });
        await expect(card(page, 18, 35)).toContainText('ٱلْحَمْدُ');

        await searchBox(page).fill('zekeriyya');
        await expect(page.getByTestId('search-results-heading')).toBeVisible({ timeout: 30000 });
        await expect(card(page, 19, 4)).toContainText('S19A4');

        await searchBox(page).fill('sayfa 604');
        await expect(page.locator('#main-scroll h2').first()).toContainText('İhlâs', { timeout: 15000 });
        expect(net.requests.filter(u => u.includes('alquran.cloud'))).toEqual([]);

        // The search downloaded everything once: from now on every surah opens from the device
        await expect.poll(() => page.evaluate(() => new Promise((resolve) => {
            const open = indexedDB.open('quran_app');
            open.onsuccess = () => {
                const all = open.result.transaction('bigCache').objectStore('bigCache').getAllKeys();
                all.onsuccess = () => { open.result.close(); resolve(all.result.filter(k => String(k).startsWith('quran_surah_v1_')).length); };
            };
        })), { timeout: 60000 }).toBe(114);
        const asked = net.requests.length;
        await page.evaluate(() => { location.hash = '#quran/77/5'; });
        await expect(card(page, 77, 5)).toContainText('S77A5');
        expect(net.requests.slice(asked).filter(u => u.includes('/data/kuran/'))).toEqual([]);
    });
});

test.describe('Ayet kartı', () => {
    test.beforeEach(async ({ page, context }) => {
        await mockApi(context);
        await page.addInitScript(() => {
            window.shared = [];
            navigator.canShare = () => true;
            navigator.share = async (data) => { window.shared.push({ text: data.text, url: data.url, files: (data.files || []).map(f => [f.name, f.type, f.size]) }); };
        });
        await page.goto('/#quran/112/1');
        await expect(card(page, 112, 1)).toBeVisible({ timeout: 20000 });
        await openCard(page);
    });
    const openCard = async (page) => {
        await card(page, 112, 1).getByRole('button', { name: /paylaş/i }).first().click();
        await expect(page.getByTestId('share-card-modal')).toBeVisible();
    };
    const picture = (page) => page.getByTestId('share-card-canvas').evaluate(c => ({ w: c.width, h: c.height, data: c.toDataURL('image/png').length }));

    test('seçenekler resmi değiştirir ve bir dahaki sefere hatırlanır', async ({ page }) => {
        const modal = page.getByTestId('share-card-modal');
        await modal.getByRole('button', { name: 'Gül Kurusu' }).click();
        await modal.getByRole('button', { name: /Yatay/ }).click();
        expect(await picture(page)).toMatchObject({ w: 1600, h: 900 });
        const plain = (await picture(page)).data;

        await modal.getByText('Desen, çerçeve, fotoğraf ve not').click();
        await modal.getByRole('button', { name: 'Yıldız' }).click();
        await expect.poll(async () => (await picture(page)).data).not.toBe(plain);
        const withStars = (await picture(page)).data;
        await modal.getByLabel(/Kısa Not/).fill('Hayırlı cumalar');
        await expect.poll(async () => (await picture(page)).data).not.toBe(withStars);

        // Own photo: opened on the device, and can be taken away again
        const before = (await picture(page)).data;
        await modal.getByTestId('share-photo-input').setInputFiles({ name: 'foto.png', mimeType: 'image/png', buffer: readFileSync('public/icon-192.png') });
        await expect(modal.getByRole('button', { name: 'Kaldır' })).toBeVisible();
        await expect.poll(async () => (await picture(page)).data).not.toBe(before);
        await modal.getByTestId('share-photo-input').setInputFiles({ name: 'bozuk.png', mimeType: 'image/png', buffer: Buffer.from('resim değil') });
        await expect(page.getByText('Bu fotoğraf açılamadı')).toBeVisible();
        await modal.getByRole('button', { name: 'Kaldır' }).click();
        await expect.poll(async () => (await picture(page)).data).toBe(before);

        // At least one text always stays on the card
        await modal.getByRole('button', { name: 'Arapça', exact: true }).click();
        await modal.getByRole('button', { name: 'Meal', exact: true }).click();
        await expect(modal.getByRole('button', { name: 'Meal', exact: true })).toHaveAttribute('aria-pressed', 'true');

        await modal.getByRole('button', { name: 'Paylaşım penceresini kapat' }).click();
        await page.reload();
        await openCard(page);
        await expect(modal.getByRole('button', { name: 'Gül Kurusu' })).toHaveAttribute('aria-pressed', 'true');
        await expect(modal.getByRole('button', { name: /Yatay/ })).toHaveAttribute('aria-pressed', 'true');
        await expect(modal.getByRole('button', { name: 'Arapça', exact: true })).toHaveAttribute('aria-pressed', 'false');
    });

    test('görselle birlikte bağlantı da gider, bağlantı tek başına da gönderilir', async ({ page }) => {
        const modal = page.getByTestId('share-card-modal');
        await modal.getByRole('button', { name: 'Görsel Paylaş' }).click();
        await expect.poll(() => page.evaluate(() => window.shared.length)).toBe(1);
        const [image] = await page.evaluate(() => window.shared);
        expect(image.text).toContain('https://kurantalebesi.org/a/112/1');
        expect(image.files[0][0]).toBe('ihlas-1.png');
        expect(image.files[0][2]).toBeGreaterThan(10000);

        await modal.getByRole('button', { name: 'Tıklanır Bağlantı' }).click();
        await expect.poll(() => page.evaluate(() => window.shared[1]?.url)).toBe('https://kurantalebesi.org/a/112/1');

        // Another colour and translation: the preview in the chat shows the same
        await modal.getByRole('button', { name: 'Gül Kurusu' }).click();
        await modal.locator('#share-meal-select').selectOption('yazir');
        await modal.getByRole('button', { name: 'Tıklanır Bağlantı' }).click();
        await expect.poll(() => page.evaluate(() => window.shared[2]?.url)).toBe('https://kurantalebesi.org/a/112/1?renk=rose&meal=yazir');

        const download = page.waitForEvent('download');
        await modal.getByRole('button', { name: 'PNG İndir' }).click();
        expect((await download).suggestedFilename()).toBe('ihlas-1.png');
    });
});

test.describe('Yedek, kaynaklar ve kısayollar', () => {
    test.beforeEach(async ({ context }) => { await mockApi(context); });

    test('notu olan kişiye yedek hatırlatılır, yedek alınınca satır kaybolur', async ({ page }) => {
        await page.goto('/#quran/112');
        await ready(page);
        await expect(page.getByTestId('data-care-backup')).toHaveCount(0);
        await putNotes(page, [note(112, 1, 'önemli not')]);
        await page.evaluate(() => localStorage.setItem('quran_backup_state_v1', JSON.stringify({ firstSeenAt: Date.now() - 9 * 86400000 })));
        await page.reload();
        const strip = page.getByTestId('data-care-backup');
        await expect(strip).toBeVisible({ timeout: 15000 });
        const download = page.waitForEvent('download');
        await strip.getByRole('button', { name: 'Yedek al' }).click();
        const saved = JSON.parse(readFileSync(await (await download).path(), 'utf8'));
        expect(JSON.stringify(saved)).toContain('önemli not');
        await expect(strip).toHaveCount(0);
        await page.reload();
        await ready(page);
        await page.waitForTimeout(800);
        await expect(strip).toHaveCount(0);
    });

    test('yardımda kaynaklar ve gizlilik bulunur', async ({ page }) => {
        await page.goto('/#quran/112');
        await ready(page);
        await page.getByRole('button', { name: 'Kullanım rehberi' }).click();
        const sources = page.getByTestId('sources-section');
        await expect(sources.getByRole('link', { name: 'Tanzil Project' })).toHaveAttribute('href', 'https://tanzil.net');
        await expect(sources).toContainText('Elmalılı M. Hamdi Yazır');
        const choice = page.getByTestId('privacy-section').getByRole('checkbox');
        await expect(choice).toBeChecked();
        await choice.uncheck();
        expect(await page.evaluate(() => localStorage.getItem('quran_error_reports'))).toBe('off');
    });

    test('simge kısayolları: "Ara" arama kutusunu, "Kaldığım yer" son ayeti açar', async ({ page }) => {
        await page.addInitScript(() => localStorage.setItem('quran_bookmark', JSON.stringify({ surah: 'Kehf', surahNumber: 18, numberInSurah: 35, number: 2175 })));
        await page.goto('/index.html#quran/ara');
        await ready(page);
        await expect(searchBox(page)).toBeFocused();
        await page.evaluate(() => { location.hash = '#quran/devam'; });
        await expect(card(page, 18, 35)).toBeInViewport({ timeout: 15000 });
        await page.evaluate(() => { document.activeElement.blur(); location.hash = '#quran/ara'; });
        await expect(searchBox(page)).toBeFocused();
    });
});

test.describe('Gerçek adreslerde', () => {
    // Both addresses are played by the local test server; the live site is never touched
    test.use({ serviceWorkers: 'block' });
    let reports;
    test.beforeEach(async ({ context, baseURL }) => {
        reports = [];
        await mockApi(context);
        await context.route(/^https:\/\/kurantalebesi\.(org|com)\//, async (route) => {
            const url = new URL(route.request().url());
            if (url.pathname === '/api/hata') {
                reports.push(route.request().postDataJSON());
                return route.fulfill({ status: 204 });
            }
            if (/\/data\/(kuran|yazi|tafsir|wbw)\//.test(url.pathname)) return route.fulfill({ status: 404, body: '' });
            return route.fulfill({ response: await route.fetch({ url: `${baseURL}${url.pathname}${url.search}` }) });
        });
    });

    test('eski adresteki notlar yeni adrese taşınır, yeni adresteki not silinmez', async ({ page, context }) => {
        const main = await context.newPage();
        await main.goto('https://kurantalebesi.org/#quran/112');
        await ready(main);
        await putNotes(main, [note(112, 1, 'yeni adresteki not')]);
        await main.close();

        await page.goto('https://kurantalebesi.com/#quran/112');
        await ready(page);
        await putNotes(page, [note(112, 1, 'eski adresteki not'), note(2, 255, 'Âyetelkürsî notum')]);
        await page.reload();
        const strip = page.getByTestId('data-care-move');
        await expect(strip).toContainText('kurantalebesi.org', { timeout: 15000 });

        const popup = page.waitForEvent('popup');
        await strip.getByRole('button', { name: 'Şimdi taşı' }).click();
        const target = await popup;
        await expect(target.getByTestId('transfer-panel')).toContainText('Taşındı ✓ 2 not', { timeout: 20000 });
        await expect(strip).toHaveCount(0);
        await target.getByRole('button', { name: 'Uygulamayı aç' }).click();
        await ready(target);
        expect(new URL(target.url()).search).toBe('');
        expect(await readNotes(target)).toEqual({
            quran_note_112_1: 'yeni adresteki not\n\neski adresteki not',
            quran_note_2_255: 'Âyetelkürsî notum'
        });
        await page.reload();
        await ready(page);
        await page.waitForTimeout(800);
        await expect(strip).toHaveCount(0); // done once, never asked again
    });

    test('taşıma sayfası yabancı bir siteden veri kabul etmez', async ({ page, context }) => {
        await context.route('https://baska.example/**', route => route.fulfill({ contentType: 'text/html', body: '<!DOCTYPE html><p>x</p>' }));
        await page.goto('https://baska.example/');
        const popup = page.waitForEvent('popup');
        await page.evaluate((notes) => {
            const w = window.open('https://kurantalebesi.org/?tasi=1');
            setInterval(() => w.postMessage({ type: 'kuran-tasi-veri', payload: { app: 'x', notes, playlists: [], prefs: {} } }, '*'), 200);
        }, [{ key: 'quran_note_1_1', value: { text: 'sahte' } }]);
        const target = await popup;
        await expect(target.getByTestId('transfer-panel')).toBeVisible({ timeout: 15000 });
        await target.waitForTimeout(2000);
        await expect(target.getByTestId('transfer-panel')).not.toContainText('Taşındı');
    });

    test('beklenmeyen hata sessizce ve kişisel bilgi olmadan bildirilir, kapatılabilir', async ({ page }) => {
        await page.goto('https://kurantalebesi.org/#quran/112');
        await ready(page);
        reports.length = 0;
        await page.evaluate(() => { setTimeout(() => { throw new Error('deneme hatası'); }, 0); });
        await page.evaluate(() => { setTimeout(() => { throw new Error('deneme hatası'); }, 0); });
        await expect.poll(() => reports.length).toBe(1);
        expect(Object.keys(reports[0]).sort()).toEqual(['browser', 'installed', 'kind', 'message', 'stack', 'version']);
        expect(reports[0].message).toContain('deneme hatası');
        await expect(page.getByText('deneme hatası')).toHaveCount(0);

        await page.evaluate(() => localStorage.setItem('quran_error_reports', 'off'));
        await page.evaluate(() => { setTimeout(() => { throw new Error('ikinci hata'); }, 0); });
        await page.waitForTimeout(600);
        expect(reports).toHaveLength(1);
    });
});
