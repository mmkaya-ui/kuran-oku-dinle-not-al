import http from 'node:http';
import { test, expect } from '@playwright/test';
import { NO_OWN_TEXT, OWN_TEXT_FILES } from './helpers/mockApi.js';
import { AYAH_COUNTS, SURAH_NAMES_TR, getGlobalAyahID } from '../../src/lib/surahParser.js';
import { pageOfGlobalAyah } from '../../src/quran/mushafPages.js';

// Compact valid 25-second silent WAV (PCM 8kHz 8-bit mono) so mid-surah seeks (e.g., Alak 11 at 10s) land cleanly in Chromium & WebKit
function createSilentWavBuffer(durationSec = 25) {
    const sampleRate = 8000;
    const numSamples = sampleRate * durationSec;
    const buf = Buffer.alloc(44 + numSamples);
    buf.write('RIFF', 0);
    buf.writeUInt32LE(36 + numSamples, 4);
    buf.write('WAVE', 8);
    buf.write('fmt ', 12);
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(1, 22);
    buf.writeUInt32LE(sampleRate, 24);
    buf.writeUInt32LE(sampleRate, 28);
    buf.writeUInt16LE(1, 32);
    buf.writeUInt16LE(8, 34);
    buf.write('data', 36);
    buf.writeUInt32LE(numSamples, 40);
    buf.fill(128, 44);
    return buf;
}

const SILENT_WAV = createSilentWavBuffer();

function buildAllSurahsList() {
    return SURAH_NAMES_TR.map((name, idx) => ({
        number: idx + 1,
        name,
        englishName: name,
        englishNameTranslation: name,
        numberOfAyahs: AYAH_COUNTS[idx],
        revelationType: idx < 5 ? 'Medinan' : 'Meccan'
    }));
}

function buildSurahAyahs(surahNum) {
    const count = AYAH_COUNTS[surahNum - 1] || 7;
    let baseGlobal = 0;
    for (let i = 0; i < surahNum - 1; i++) baseGlobal += AYAH_COUNTS[i];

    const makeList = (prefix, isAudio = false) => Array.from({ length: count }, (_, idx) => {
        const numInSurah = idx + 1;
        const globalNum = baseGlobal + numInSurah;
        return {
            number: globalNum,
            numberInSurah: numInSurah,
            juz: surahNum >= 78 ? 30 : 1,
            page: pageOfGlobalAyah(getGlobalAyahID(surahNum, idx + 1)),
            text: isAudio ? '' : `${prefix} Sure ${surahNum} Ayet ${numInSurah}`,
            audio: isAudio ? `https://verses.quran.com/Alafasy/mp3/${String(surahNum).padStart(3, '0')}${String(numInSurah).padStart(3, '0')}.mp3` : undefined
        };
    });

    const editions = [
        { ayahs: makeList('بِسْمِ اللَّهِ') },
        { ayahs: makeList('Okunus:') },
        { ayahs: makeList('Diyanet Meali: insan sabır ve şükür') },
        { ayahs: makeList('Elmalili Meali:') },
        { ayahs: makeList('Suleyman Ates Meali:') },
        { ayahs: makeList('Yasar Nuri Meali:') },
        { ayahs: makeList('Suat Yildirim Meali:') },
        { ayahs: makeList('Edip Yuksel Meali:') },
        { ayahs: makeList('', true) }
    ];

    const meta = {
        number: surahNum,
        name: SURAH_NAMES_TR[surahNum - 1],
        englishName: SURAH_NAMES_TR[surahNum - 1],
        numberOfAyahs: count,
        revelationType: surahNum <= 5 ? 'Medinan' : 'Meccan',
        ayahs: editions[0].ayahs
    };

    return { editions, meta };
}

function buildCompactBulkQuranPayload(edition) {
    // Lightweight 114-surah payload for fast E2E offline bulk download testing
    const surahs = SURAH_NAMES_TR.map((name, idx) => {
        const sNum = idx + 1;
        return {
            number: sNum,
            name,
            englishName: name,
            revelationType: sNum <= 5 ? 'Medinan' : 'Meccan',
            ayahs: [
                {
                    number: sNum * 10,
                    numberInSurah: 1,
                    juz: sNum >= 78 ? 30 : 1,
                    page: sNum === 114 ? 604 : (sNum === 36 ? 440 : 1),
                    text: edition === 'quran-simple'
                        ? 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ'
                        : `${edition} Sure ${sNum} sabır ve şükür ayeti insan`
                }
            ]
        };
    });
    return { code: 200, status: 'OK', data: { surahs } };
}

// Every one of the 6236 verses: the offline package refuses an answer with missing verses
function buildFullBulkQuranPayload(edition) {
    let globalNum = 0;
    const surahs = SURAH_NAMES_TR.map((name, idx) => ({
        number: idx + 1,
        name,
        englishName: name,
        revelationType: idx < 5 ? 'Medinan' : 'Meccan',
        ayahs: Array.from({ length: AYAH_COUNTS[idx] }, (_, i) => ({
            number: ++globalNum,
            numberInSurah: i + 1,
            juz: idx + 1 >= 78 ? 30 : 1,
            page: idx + 1 === 36 ? 440 : 1,
            text: edition === 'quran-simple' ? 'بِسْمِ اللَّهِ' : `${edition} Sure ${idx + 1} sabır ve şükür ayeti insan`
        }))
    }));
    return { code: 200, status: 'OK', data: { surahs } };
}

async function mockFullBulkDownload(page) {
    await page.route(/\/v1\/quran\/[^/?]+$/, async (route) => {
        const edition = route.request().url().split('/').pop();
        await route.fulfill({
            status: 200,
            headers: { 'Access-Control-Allow-Origin': '*' },
            contentType: 'application/json',
            body: JSON.stringify(buildFullBulkQuranPayload(edition))
        });
    });
}

/** verseMs: how long a verse lasts. Longer where a slow machine must still find the same verse playing. */
async function setupMockRoutes(page, { verseMs = 1000 } = {}) {
    const state = { foreignFontRequests: [] };
    const recording = verseMs * 2 > 25000 ? createSilentWavBuffer(Math.ceil(verseMs * 2 / 1000) + 1) : SILENT_WAV; // at least two whole verses
    const surahList = buildAllSurahsList();
    const cors = { 'Access-Control-Allow-Origin': '*' };

    // The texts come from the fake API below, whether or not this build contains our own copy
    await page.route(OWN_TEXT_FILES, (route) => route.fulfill(NO_OWN_TEXT));
    // Fonts and icons belong to our own site: nothing may be asked from other servers for them
    await page.route(/cdnjs\.cloudflare\.com|fonts\.(gstatic|googleapis)\.com/, (route) => {
        state.foreignFontRequests.push(route.request().url());
        return route.abort();
    });

    await page.route('https://api.quran.com/api/v4/verses/by_chapter/**', async (route) => {
        const m = route.request().url().match(/by_chapter\/(\d+)/);
        const sNum = m ? parseInt(m[1], 10) : 1;
        const count = AYAH_COUNTS[sNum - 1] || 7;
        const verses = Array.from({ length: count }, (_, idx) => ({
            verse_number: idx + 1,
            verse_key: `${sNum}:${idx + 1}`,
            words: [
                { char_type_name: 'word', text_uthmani: 'اقْرَأْ', translation: { text: 'Oku', language_name: 'turkish' }, transliteration: { text: "iq'ra" } },
                { char_type_name: 'word', text_uthmani: 'بِاسْمِ', translation: { text: 'In the name of', language_name: 'english' }, transliteration: { text: "bis'mi" } },
                { char_type_name: 'word', text_uthmani: 'رَبِّكَ', translation: { text: 'Rabbinin', language_name: 'turkish' }, transliteration: { text: 'rabbika' } },
                { char_type_name: 'end', text_uthmani: String(idx + 1), translation: { text: `(${idx + 1})`, language_name: 'english' }, transliteration: null }
            ]
        }));
        await route.fulfill({
            status: 200,
            headers: cors,
            contentType: 'application/json',
            body: JSON.stringify({ verses, pagination: { next_page: null } })
        });
    });

    await page.route('https://api.alquran.cloud/v1/**', async (route) => {
        const url = route.request().url();
        if (url.endsWith('/v1/surah')) {
            await route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ code: 200, data: surahList }) });
            return;
        }
        const bulkQuranMatch = url.match(/\/v1\/quran\/([^/?]+)$/);
        if (bulkQuranMatch) {
            const payload = buildCompactBulkQuranPayload(bulkQuranMatch[1]);
            await route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(payload) });
            return;
        }
        const scriptMatch = url.match(/\/v1\/surah\/(\d+)\/(quran-uthmani|quran-tajweed)$/);
        if (scriptMatch) {
            const sNum = parseInt(scriptMatch[1], 10);
            const edition = scriptMatch[2];
            const count = AYAH_COUNTS[sNum - 1] || 7;
            const ayahs = Array.from({ length: count }, (_, idx) => ({
                number: idx + 1,
                numberInSurah: idx + 1,
                text: edition === 'quran-tajweed'
                    ? `[h:1[ٱ][q:2[قْ]رَأْ بِ[h:3[ٱ]سْمِ رَبِّكَ [n[ـٰ]${idx + 1}`
                    : `ٱقْرَأْ بِٱسْمِ رَبِّكَ عُثْمَانِيّ ${idx + 1}`
            }));
            await route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ code: 200, data: { number: sNum, ayahs } }) });
            return;
        }
        const edMatch = url.match(/\/v1\/surah\/(\d+)\/editions\//);
        if (edMatch) {
            const { editions } = buildSurahAyahs(parseInt(edMatch[1], 10));
            await route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ code: 200, data: editions }) });
            return;
        }
        const surahMatch = url.match(/\/v1\/surah\/(\d+)$/);
        if (surahMatch) {
            const { meta } = buildSurahAyahs(parseInt(surahMatch[1], 10));
            await route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ code: 200, data: meta }) });
            return;
        }
        const ayahEdMatch = url.match(/\/v1\/ayah\/(\d+):(\d+)\/editions\//);
        if (ayahEdMatch) {
            const sNum = parseInt(ayahEdMatch[1], 10);
            const aNum = parseInt(ayahEdMatch[2], 10);
            const { editions } = buildSurahAyahs(sNum);
            const payload = editions.map((ed) => ({ ...ed.ayahs[aNum - 1], surah: { number: sNum } }));
            await route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ code: 200, data: payload }) });
            return;
        }
        await route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ code: 200, data: {} }) });
    });

    await page.route('https://api.quran.com/api/v4/chapter_recitations/**', async (route) => {
        const m = route.request().url().match(/chapter_recitations\/(\d+)\/(\d+)/);
        const sNum = m ? parseInt(m[2], 10) : 1;
        const count = AYAH_COUNTS[sNum - 1] || 7;
        const timestamps = Array.from({ length: count }, (_, i) => ({
            verse_key: `${sNum}:${i + 1}`,
            timestamp_from: i * verseMs,
            timestamp_to: (i + 1) * verseMs,
            segments: [
                [1, i * verseMs, i * verseMs + 320],
                [2, i * verseMs + 320, i * verseMs + 650],
                [3, i * verseMs + 650, (i + 1) * verseMs - 20]
            ]
        }));
        await route.fulfill({
            status: 200,
            headers: cors,
            contentType: 'application/json',
            body: JSON.stringify({
                audio_file: {
                    audio_url: `https://download.quranicaudio.com/qdc/mock/${sNum}.mp3`,
                    timestamps
                }
            })
        });
    });

    const fulfillAudio = async (route) => {
        await route.fulfill({
            status: 200,
            contentType: 'audio/wav',
            headers: { 'Access-Control-Allow-Origin': '*', 'Accept-Ranges': 'bytes' },
            body: recording
        });
    };
    await page.route('https://download.quranicaudio.com/**', fulfillAudio);
    await page.route('https://verses.quran.com/**', fulfillAudio);
    await page.route('https://mirrors.quranicaudio.com/**', fulfillAudio);
    await page.route('https://cdn.islamic.network/**', fulfillAudio);

    return state;
}

async function assertNoHorizontalOverflow(page, label) {
    const metrics = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        clientWidth: document.documentElement.clientWidth
    }));
    expect(metrics.scrollWidth, `Horizontal overflow at "${label}"`).toBeLessThanOrEqual(metrics.clientWidth + 1);
}

async function assertInsideViewport(page, locator, label) {
    const box = await locator.boundingBox();
    const vp = page.viewportSize();
    expect(box, `Missing bounding box for ${label}`).not.toBeNull();
    expect(box.x, `${label} clipped left`).toBeGreaterThanOrEqual(-1);
    expect(box.x + box.width, `${label} clipped right`).toBeLessThanOrEqual(vp.width + 1);
}

// On phones, following the played verse hides the header shortly after the tap: scroll up to get the tabs back
async function revealMobileHeader(page) {
    if (page.viewportSize().width >= 768) return;
    await expect(async () => {
        await page.evaluate(() => {
            const el = document.getElementById('main-scroll');
            el.dispatchEvent(new Event('wheel'));
            el.scrollTop = 0;
            el.dispatchEvent(new Event('scroll'));
        });
        await page.waitForTimeout(900);
        await expect(page.locator('#quran-root > div > header')).not.toHaveClass(/quran-header-hidden/, { timeout: 200 });
    }).toPass({ timeout: 15000 });
}

/**
 * While a recitation is followed, the phone header may hide again at any moment: show it and press, until it worked.
 * On a slow machine a press can arrive after its time was up; it counts, because a second one means something else.
 */
async function pressHeaderTab(page, name, reveal = revealMobileHeader) {
    const tab = page.getByRole('button', { name });
    await tab.evaluate((el) => {
        window.tabPressed = false;
        el.addEventListener('click', () => { window.tabPressed = true; }, { once: true });
    });
    const arrived = () => page.evaluate(() => window.tabPressed);
    await expect(async () => {
        if (await arrived()) return;
        await reveal(page);
        try {
            await tab.click({ timeout: 3000 });
        } catch (err) {
            await page.waitForTimeout(500);
            if (!(await arrived())) throw err;
        }
    }).toPass({ timeout: 45000 });
}

test.describe('Kuran Talebesi v3 — Full Multi-Platform E2E', () => {
    test('Reader, ViewSettings, Cüz/Sayfa/Hatim, PlayerBar (Kâri, Sleep, Hıfz A-B), Notes & Playlists', async ({ page, browserName }) => {
        test.slow(browserName === 'webkit', 'Uzun test: WebKit’te tek başına 50 saniyeye yaklaşıyor');
        const errors = [];
        page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));
        page.on('console', msg => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });

        // Playwright's headless Windows WebKit lacks an OS audio codec sink for <audio>.play();
        // gracefully fallback ONLY when WebKit throws NotSupportedError so real app errors still fail the test.
        if (browserName === 'webkit') {
            await page.addInitScript(() => {
                const origPlay = HTMLMediaElement.prototype.play;
                HTMLMediaElement.prototype.play = function (...args) {
                    const p = origPlay.apply(this, args);
                    return p.catch((err) => {
                        if (err && err.name === 'NotSupportedError') {
                            this.dispatchEvent(new Event('play'));
                            return;
                        }
                        throw err;
                    });
                };
            });
        }

        const routeState = await setupMockRoutes(page);
        await page.goto('/');

        // 0. Root loads directly into Kuran Talebesi (no schedule wrapper, no Back button on root reader)
        await expect(page.locator('#quran-root')).toBeVisible();
        await expect(page.locator('#quran-root header h1')).toContainText('Kuran Talebesi');
        await expect(page.locator('#quran-root h2', { hasText: 'Fâtiha' })).toBeVisible();
        await expect(page.getByRole('button', { name: 'Önceki görünüme dön' })).toHaveCount(0);
        await expect.poll(() => page.evaluate(() => document.fonts.check('900 16px "Font Awesome 6 Free"', '\uf013')), { timeout: 15000 }).toBe(true);

        // Dark mode toggle on root + forced-dark protection (<meta name="color-scheme"> syncs + darkreader-lock)
        await expect(page.locator('meta[name="darkreader-lock"]')).toHaveCount(1);
        const wasDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
        expect(await page.locator('meta[name="color-scheme"]').getAttribute('content')).toBe(wasDark ? 'dark' : 'only light');
        await page.getByRole('button', { name: wasDark ? 'Açık temaya geç' : 'Koyu temaya geç' }).click();
        const isDarkNow = await page.evaluate(() => document.documentElement.classList.contains('dark'));
        expect(isDarkNow).toBe(!wasDark);
        expect(await page.locator('meta[name="color-scheme"]').getAttribute('content')).toBe(isDarkNow ? 'dark' : 'only light');
        // Toggle back so light mode checks proceed cleanly
        await page.getByRole('button', { name: isDarkNow ? 'Açık temaya geç' : 'Koyu temaya geç' }).click();

        // 1. Navigate to Alak 11 via #quran/96/11 -> verify 604-Page Bar + Sajdah badge on Alak 19
        await page.goto('/#quran/96/11');
        await expect(page.locator('#quran-root h2', { hasText: 'Alak' })).toBeVisible();
        await expect(page.getByTestId('mushaf-page-bar')).toContainText('Sayfa 597 / 604');
        await expect(page.getByTestId('sajdah-badge')).toContainText('Secde Ayeti');
        // Ayah 11 card rendered
        await expect(page.locator('#quran-root', { hasText: 'Alak - 11' })).toBeVisible();
        await assertNoHorizontalOverflow(page, 'Quran Reader Alak');

        // 1b. Ezber Testi (Hıfz Maskeleme) + Word-by-Word Turkish Meaning Tooltip
        await page.getByRole('button', { name: 'Ezber maskeleme modunu aç veya kapat' }).click();
        const firstBlurredWord = page.locator('[data-hifz-blurred="true"]').first();
        await expect(firstBlurredWord).toBeVisible();
        await firstBlurredWord.click(); // reveal single word
        await page.getByRole('button', { name: 'Ezber maskeleme modunu aç veya kapat' }).click(); // turn blur off
        // Tap first & second Arabic words -> verify 100% Turkish WBW tooltip (overrides English Quran.com fallback!)
        await page.locator('[id^="ayah-"]').first().locator('[data-word-index="1"]').click();
        const wbwTooltip = page.getByTestId('wbw-tooltip');
        await expect(wbwTooltip).toBeVisible();
        await expect(wbwTooltip).toContainText(/oku/i);
        await page.locator('[id^="ayah-"]').first().locator('[data-word-index="2"]').click();
        await expect(wbwTooltip).toContainText('adıyla');
        await expect(wbwTooltip).not.toContainText('In the name of');
        await wbwTooltip.getByRole('button', { name: 'Kelime manasını kapat' }).click();
        await expect(wbwTooltip).toHaveCount(0);

        if (page.viewportSize().width < 768) {
            await page.evaluate(() => {
                const el = document.getElementById('main-scroll');
                el.dispatchEvent(new Event('wheel'));
                el.scrollTop = 0;
                el.dispatchEvent(new Event('scroll'));
            });
            await expect(page.locator('#quran-root > div > header')).not.toHaveClass(/quran-header-hidden/);
        }

        // 2. Quick Aa menu in Quran header + ViewSettingsModal (Sepia Theme, Arabic Font, Tajweed, Meal Customizer & Full Backup)
        const quranAaBtn = page.viewportSize().width < 640
            ? page.getByTestId('quran-ui-scale-btn-mobile')
            : page.getByTestId('quran-ui-scale-btn-desktop');
        await expect(quranAaBtn).toBeVisible();
        await quranAaBtn.click();
        const quranAaMenu = page.getByTestId('quran-ui-scale-menu');
        await expect(quranAaMenu).toBeVisible();
        await assertInsideViewport(page, quranAaMenu, 'Quran Header Aa Menu');
        await quranAaMenu.getByTestId('quran-ui-scale-opt-xl').click();
        await expect(quranAaMenu).toHaveCount(0);
        const quranXlMetrics = await page.evaluate(() => {
            const sub = document.querySelector('#quran-root header p');
            const tab = document.querySelector('#quran-root header button[aria-current]');
            const card = document.querySelector('[id^="ayah-"]');
            const dinle = card && Array.from(card.querySelectorAll('button')).find(b => /Dinle|Dur/.test(b.textContent || ''));
            return {
                rootPx: parseFloat(getComputedStyle(document.documentElement).fontSize),
                subPx: sub ? parseFloat(getComputedStyle(sub).fontSize) : 0,
                tabPx: tab ? parseFloat(getComputedStyle(tab).fontSize) : 0,
                dinlePx: dinle ? parseFloat(getComputedStyle(dinle).fontSize) : 0,
                overflow: document.documentElement.scrollWidth - window.innerWidth
            };
        });
        expect(quranXlMetrics.rootPx).toBeGreaterThanOrEqual(19.5);
        expect(quranXlMetrics.subPx).toBeGreaterThanOrEqual(13.5);
        expect(quranXlMetrics.tabPx).toBeGreaterThanOrEqual(16);
        expect(quranXlMetrics.dinlePx).toBeGreaterThanOrEqual(16);
        expect(quranXlMetrics.overflow).toBeLessThanOrEqual(2);
        await assertNoHorizontalOverflow(page, 'Quran Reader XL (125%)');
        // Reset back to Normal before continuing flow
        await quranAaBtn.click();
        await page.getByTestId('quran-ui-scale-opt-md').click();

        await page.getByRole('button', { name: 'Görünüm ve meal ayarları' }).click();
        const settingsDialog = page.getByRole('dialog', { name: 'Görünüm ve Meal Ayarları' });
        await expect(settingsDialog).toBeVisible();
        await assertInsideViewport(page, settingsDialog.locator('> div').nth(1), 'ViewSettingsModal');
        await settingsDialog.getByRole('button', { name: /Sepya Mushaf/i }).click();
        expect(await page.evaluate(() => document.documentElement.classList.contains('sepia'))).toBe(true);
        // Verify Global UI Scale ("Çok Büyük" 120%) inside ViewSettingsModal -> zero overflow & persisted in Full Backup!
        await settingsDialog.getByTestId('settings-ui-scale-xl').click();
        expect(await page.evaluate(() => document.documentElement.dataset.uiScale)).toBe('xl');
        await assertInsideViewport(page, settingsDialog.locator('> div').nth(1), 'ViewSettingsModal XL');
        const modalHorizOverflow = await settingsDialog.locator('> div').nth(1).evaluate((el) => el.scrollWidth - el.clientWidth);
        expect(modalHorizOverflow).toBeLessThanOrEqual(2);
        await settingsDialog.getByRole('button', { name: /Scheherazade/i }).click();
        // Verify Full Backup JSON download actually produces valid v3 envelope (including ui_scale!)
        const backupDownloadPromise = page.waitForEvent('download');
        await settingsDialog.getByRole('button', { name: /Tüm Veriyi Yedekle/i }).click();
        const backupDl = await backupDownloadPromise;
        expect(backupDl.suggestedFilename()).toMatch(/^kuran-tam-yedek-.*\.json$/);
        const bStream = await backupDl.createReadStream();
        const bChunks = [];
        for await (const ch of bStream) bChunks.push(ch);
        const backupJson = JSON.parse(Buffer.concat(bChunks).toString('utf8'));
        expect(backupJson.app).toBe('kuran-talebesi');
        expect(backupJson.version).toBe(3);
        expect(backupJson.prefs.ui_scale).toBe('xl');
        await settingsDialog.getByTestId('settings-ui-scale-md').click();
        await settingsDialog.getByRole('button', { name: /Açık\s+Parlak gündüz/i }).click();

        // Preset "Sade" hides transliteration & Elmalılı
        await settingsDialog.getByRole('button', { name: /Sade\s+Arapça \+ Diyanet/i }).click();
        await settingsDialog.getByRole('button', { name: 'Kapat' }).click();
        await expect(page.locator('#quran-root')).not.toContainText('Elmalılı Hamdi Yazır');
        await expect(page.locator('#quran-root')).toContainText('Diyanet Vakfı');

        // Preset "Tümü (6 Meal)" shows all 6 meals right on main card
        await page.getByRole('button', { name: 'Görünüm ve meal ayarları' }).click();
        await settingsDialog.getByRole('button', { name: /Tümü \(6 Meal\)/i }).click();
        // Switch Arabic script to Renkli Tecvid & verify word highlight checkbox exists
        await settingsDialog.getByRole('button', { name: /Renkli Tecvid/i }).click();
        await expect(settingsDialog.getByText('Kelime-Kelime Ses Takibi')).toBeVisible();
        // Verify Escape key closes ViewSettingsModal cleanly
        await page.keyboard.press('Escape');
        await expect(settingsDialog).toHaveCount(0);
        await expect(page.locator('#quran-root')).toContainText('Yaşar Nuri Öztürk');
        await expect(page.locator('#quran-root')).toContainText('Suat Yıldırım');
        await expect(page.locator('#quran-root')).toContainText('Edip Yüksel');
        await expect(page.getByTestId('tajweed-legend')).toBeVisible();
        await expect(page.locator('[data-tajweed="q"]').first()).toBeVisible();

        // 2b. Reading Mode (Kart Modu <-> Akış Modu / Mushaf)
        await page.getByRole('button', { name: 'Okuma modunu değiştir' }).click();
        const flowView = page.getByTestId('flow-reading-view');
        await expect(flowView).toBeVisible();
        await expect(flowView.locator('[data-ayah-rosette="1"]')).toContainText('﴿١﴾');
        await assertNoHorizontalOverflow(page, 'Quran Flow Reading Mode');
        // Toggle Sadece Arapça -> back to Kart Modu
        await flowView.getByRole('button', { name: 'Arapça + Meal' }).click();
        await expect(flowView.getByRole('button', { name: 'Sadece Arapça' })).toBeVisible();
        await flowView.getByRole('button', { name: 'Kart Modu' }).click();
        await expect(flowView).toHaveCount(0);

        // 2c. Share Card Modal (<canvas> PNG generator)
        await page.locator('[id^="ayah-"]').first().getByRole('button', { name: 'Ayeti paylaş' }).click();
        const shareModal = page.getByTestId('share-card-modal');
        await expect(shareModal).toBeVisible();
        await assertInsideViewport(page, shareModal, 'ShareCardModal');
        const shareCanvas = page.getByTestId('share-card-canvas');
        await expect(shareCanvas).toBeVisible();
        await shareModal.getByRole('button', { name: /Krem Mushaf/i }).click();
        await shareModal.getByRole('button', { name: /Durum/i }).click();
        const canvasDims = await shareCanvas.evaluate(el => ({ w: el.width, h: el.height }));
        expect(canvasDims).toEqual({ w: 1080, h: 1920 });
        await shareModal.getByRole('button', { name: 'Paylaşım penceresini kapat' }).click();
        await expect(shareModal).toHaveCount(0);

        // 2d. Offline Surah Download & Manager
        await page.getByRole('button', { name: 'Sureyi çevrimdışı indir' }).click();
        await expect(page.getByRole('button', { name: 'Çevrimdışı hazır' })).toBeVisible();

        // 3. Hatim Toggle + Offline Manager verify + Cüz 30 & Mushaf Page 604 Jump (Desktop Sidebar OR Mobile Drawer)
        await page.getByRole('button', { name: /Okudum İşaretle/i }).click();
        await expect(page.getByRole('button', { name: /Okundu \(Hatim\)/i })).toBeVisible();

        const isMobile = page.viewportSize().width < 768;
        const openNav = async () => {
            if (isMobile) {
                await page.getByRole('button', { name: 'Cüz, Sayfa ve Hatim menüsünü aç' }).click();
            }
            const container = isMobile ? page.getByRole('dialog', { name: 'Sure, Cüz ve Hatim Menüsü' }) : page.locator('aside');
            await expect(container).toContainText('1/114');
            return container;
        };

        let navContainer = await openNav();
        await navContainer.getByRole('button', { name: /Çevrimdışı/i }).click();
        await expect(navContainer.getByTestId('offline-summary')).toContainText('1 sure çevrimdışı hazır');
        await expect(navContainer.getByTestId('btn-download-full-text')).toBeVisible();
        await navContainer.getByRole('button', { name: /Tüm Kur'an Ses \(114 Sure\)/i }).click();
        await expect(navContainer.getByTestId('btn-download-full-audio')).toBeVisible();
        await navContainer.getByRole('button', { name: 'Tümünü Temizle' }).click();
        await navContainer.getByRole('button', { name: 'Evet, Tümünü Sil' }).click();
        await expect(navContainer.getByTestId('offline-summary')).toContainText('0 sure çevrimdışı hazır');

        await navContainer.getByRole('button', { name: 'Cüz & Sayfa' }).click();
        await navContainer.getByRole('button', { name: /30\. Cüz/i }).click();
        await expect(page.locator('#quran-root h2', { hasText: "Nebe'" })).toBeVisible();

        navContainer = await openNav();
        await navContainer.getByRole('button', { name: 'Cüz & Sayfa' }).click();
        await navContainer.getByLabel('Mushaf sayfa numarası').fill('604');
        await navContainer.getByRole('button', { name: 'Git' }).click();
        await expect(page.locator('#quran-root h2', { hasText: 'İhlâs' })).toBeVisible();
        // Verify 604-page Prev -> Next navigation actually switches pages (604 -> 603 -> 604)
        await page.getByRole('button', { name: 'Önceki Mushaf sayfası' }).click();
        await expect(page.locator('#quran-root h2', { hasText: 'Kâfirûn' })).toBeVisible();
        await page.getByRole('button', { name: 'Sonraki Mushaf sayfası' }).click();
        await expect(page.locator('#quran-root h2', { hasText: 'İhlâs' })).toBeVisible();
        expect(routeState.foreignFontRequests).toEqual([]);
        await assertNoHorizontalOverflow(page, 'Quran After Page 604 Jump');

        // 4. PlayerBar: Play -> Reciter Popover -> Sleep Timer -> Hıfz A-B (verify all popovers inside viewport!)
        await page.goto('/#quran/114/1');
        await expect(page.locator('#quran-root h2', { hasText: 'Nâs' })).toBeVisible();
        const firstAyahCard = page.locator('[id^="ayah-"]').first();
        await firstAyahCard.getByRole('button', { name: /Dinle/i }).click();

        const player = page.getByRole('region', { name: 'Ses çalar' });
        await expect(player).toBeVisible();
        await expect(player).toContainText('Nâs 1/6 Ayet');
        await assertNoHorizontalOverflow(page, 'PlayerBar Open');

        // Reciter Switcher
        await player.getByRole('button', { name: /Kâri seç/i }).click();
        const reciterPop = page.getByTestId('popover-reciter');
        await expect(reciterPop).toBeVisible();
        await assertInsideViewport(page, reciterPop, 'Reciter Popover');
        await reciterPop.getByRole('button', { name: /Mahmud Halil el-Husari/i }).click();
        await expect(player).toContainText('Husari');

        // Sleep Timer (15 dk) + clean cancel
        await player.getByRole('button', { name: 'Uyku zamanlayıcısı' }).click();
        const sleepPop = page.getByTestId('popover-sleep');
        await expect(sleepPop).toBeVisible();
        await assertInsideViewport(page, sleepPop, 'Sleep Popover');
        await sleepPop.getByRole('button', { name: '15 dakika' }).click();
        await expect(player.getByRole('button', { name: 'Uyku zamanlayıcısı' })).toContainText(/\d{1,2}:\d{2}/);
        await player.getByRole('button', { name: 'Uyku zamanlayıcısı' }).click();
        await page.getByTestId('popover-sleep').getByRole('button', { name: 'Zamanlayıcıyı Kapat' }).click();

        // Hıfz A–B Range Repeat (1 to 3, 3x)
        await player.getByRole('button', { name: 'Hıfz aralığı ayarla' }).click();
        const hifzPop = page.getByTestId('popover-hifz');
        await expect(hifzPop).toBeVisible();
        await assertInsideViewport(page, hifzPop, 'Hıfz Popover');
        const numInputs = hifzPop.locator('input[type="number"]');
        await numInputs.nth(0).fill('1');
        await numInputs.nth(1).fill('3');
        await hifzPop.getByRole('button', { name: '3x' }).click();
        await hifzPop.getByRole('button', { name: /Aralığı Başlat/i }).click();
        await expect(player.getByRole('button', { name: 'Hıfz aralığı ayarla' })).toContainText('1-3 (1/3)');
        await expect(firstAyahCard).toContainText('Hıfz');

        // Collapsible Mini-Player (must keep Prev, Play/Pause, Next, Expand, Close!)
        await player.getByRole('button', { name: 'Oynatıcıyı küçült' }).click();
        const miniPlayer = page.getByTestId('player-compact');
        await expect(miniPlayer).toBeVisible();
        await assertInsideViewport(page, miniPlayer, 'Compact Mini-Player');
        await expect(miniPlayer.getByRole('button', { name: 'Önceki ayet' })).toBeVisible();
        await expect(miniPlayer.getByRole('button', { name: 'Sonraki ayet' })).toBeVisible();
        await expect(miniPlayer.getByRole('button', { name: /^(Dur|Oynat)$/ })).toBeVisible();
        await miniPlayer.getByRole('button', { name: 'Sonraki ayet' }).click();
        await miniPlayer.getByRole('button', { name: 'Oynatıcıyı genişlet' }).click();
        await expect(miniPlayer).toHaveCount(0);
        await expect(player.getByRole('button', { name: 'Oynatıcıyı küçült' })).toBeVisible();

        // Close PlayerBar
        await player.getByRole('button', { name: 'Çaları kapat' }).click();
        await expect(player).toHaveCount(0);

        // 5. Personal Note with #ders hashtag -> Notlarım Tab (tag filter, playback highlight & Print/PDF)
        await firstAyahCard.getByRole('button', { name: /Not al/i }).click();
        await firstAyahCard.locator('textarea').fill('Test tefsir notum #ders');
        await page.getByRole('button', { name: /Notlarım/i }).click();
        await expect(page.locator('#main-scroll')).toContainText('Test tefsir notum');
        await expect(page.getByTestId('note-tag-filters')).toContainText('#ders (1)');
        await expect(page.getByRole('button', { name: /Yazdır \/ PDF/i })).toBeVisible();
        // Verify playing audio right inside Notlarım highlights the note's AyahCard & toggles to "Dur"
        const noteCardPlayBtn = page.locator('.print-note-card [id^="ayah-"]').first().getByRole('button', { name: /Dinle/i });
        await noteCardPlayBtn.click();
        await expect(page.locator('.print-note-card [id^="ayah-"]').first().getByRole('button', { name: /^Dur$/i })).toBeVisible();
        await page.getByRole('region', { name: 'Ses çalar' }).getByRole('button', { name: 'Çaları kapat' }).click();

        // 6. Back to Reader -> Add to Playlist -> Listelerim (+ Curated Collections) -> Back to Schedule
        await page.getByRole('button', { name: /^Kur'an$/i }).click();
        await page.locator('[id^="ayah-"]').first().getByRole('button', { name: 'Listeye ekle' }).click();
        await page.locator('input[placeholder="Yeni Liste"]').fill('Favorilerim');
        await page.locator('input[placeholder="Yeni Liste"] + button').click();
        if (page.viewportSize().width < 768) {
            await page.evaluate(() => {
                const el = document.getElementById('main-scroll');
                el.dispatchEvent(new Event('wheel'));
                el.scrollTop = 0;
                el.dispatchEvent(new Event('scroll'));
            });
            await expect(page.locator('#quran-root > div > header')).not.toHaveClass(/quran-header-hidden/);
        }
        await page.getByRole('button', { name: /Listelerim/i }).click();
        await expect(page.locator('#main-scroll')).toContainText('Favorilerim');
        await expect(page.getByTestId('curated-collections-grid')).toBeVisible();
        await page.getByTestId('curated-collections-grid').getByRole('button', { name: /Rabbena Duaları/i }).click();
        await expect(page.getByRole('button', { name: /Listelerime Kaydet/i })).toBeVisible();
        // Verify Word-by-Word Turkish Meaning works inside Curated Collections too (not just Reader!)
        const curatedFirstWord = page.locator('[id^="ayah-"] [data-word-index="1"] >> visible=true').first();
        await expect(curatedFirstWord).toBeVisible();
        await curatedFirstWord.click();
        await expect(page.getByTestId('wbw-tooltip')).toContainText('ve onlardan');
        await page.getByTestId('wbw-tooltip').getByRole('button', { name: 'Kelime manasını kapat' }).click();

        // Navigate back via top-left Back button: curated playlist_view -> playlists_list -> reader (where Back button hides)
        await page.getByRole('button', { name: 'Önceki görünüme dön' }).click(); // curated playlist_view -> playlists_list
        await expect(page.getByRole('heading', { name: 'Listelerim' })).toBeVisible();
        await page.getByRole('button', { name: 'Önceki görünüme dön' }).click(); // playlists -> reader
        await expect(page.locator('#quran-root')).toBeVisible();
        await expect(page.getByRole('button', { name: 'Önceki görünüme dön' })).toHaveCount(0);

        expect(errors).toEqual([]);
    });

    test('True Offline Mode: Tier 1 Full Quran Text+Tafsir bulk download -> context offline -> surah switch & offline search', async ({ page, context }) => {
        const errors = [];
        page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));
        page.on('console', msg => {
            // The browser itself logs its own requests (tab icon) while this test is deliberately offline
            if (msg.type() === 'error' && !/ERR_INTERNET_DISCONNECTED/.test(msg.text())) errors.push(`console.error: ${msg.text()}`);
        });

        await setupMockRoutes(page);
        await mockFullBulkDownload(page);
        await page.goto('/#quran/1');
        await expect(page.locator('#quran-root h2', { hasText: 'Fâtiha' })).toBeVisible();

        // Open Offline Manager tab & trigger Tier 1 Full Quran Text + 6 Meals + 114 Tafsirs download
        const isMobile = page.viewportSize().width < 768;
        if (isMobile) {
            await page.getByRole('button', { name: 'Cüz, Sayfa ve Hatim menüsünü aç' }).click();
        }
        const navContainer = isMobile
            ? page.getByRole('dialog', { name: 'Sure, Cüz ve Hatim Menüsü' })
            : page.locator('aside');

        await navContainer.getByRole('button', { name: /Çevrimdışı/i }).click();
        await navContainer.getByTestId('btn-download-full-text').click();
        await expect(navContainer.getByTestId('fulltext-offline-ready')).toBeVisible({ timeout: 25000 });
        if (isMobile) {
            await navContainer.getByRole('button', { name: 'Menüyü kapat' }).click();
        }

        // Go 100% OFFLINE — abort all external API requests & set browser context offline!
        await page.unroute('https://api.alquran.cloud/v1/**');
        await page.route('https://api.alquran.cloud/v1/**', route => route.abort('internetdisconnected'));
        await context.setOffline(true);

        // Navigate to Yâsîn (36) purely from IndexedDB offline store
        if (isMobile) {
            await page.getByRole('button', { name: 'Cüz, Sayfa ve Hatim menüsünü aç' }).click();
        }
        const nav2 = isMobile
            ? page.getByRole('dialog', { name: 'Sure, Cüz ve Hatim Menüsü' })
            : page.locator('aside');
        await nav2.getByRole('button', { name: 'Sureler' }).click();
        await nav2.getByRole('button', { name: /Yâsîn suresi/i }).click();
        await expect(page.locator('#quran-root h2', { hasText: 'Yâsîn' })).toBeVisible();
        await expect(page.locator('#quran-root')).toContainText('Sure 36 sabır ve şükür ayeti');

        // Switch into Flow Reading Mode completely offline
        await page.getByRole('button', { name: 'Okuma modunu değiştir' }).click();
        await expect(page.getByTestId('flow-reading-view')).toBeVisible();
        await assertNoHorizontalOverflow(page, 'Offline Flow Mode Yasin');

        // Perform full-Quran Turkish search 100% OFFLINE (zero network calls!) & verify search input clears on "Listeye Dön"
        const searchBox = page.getByLabel('Ayet, sure, cüz veya sayfa ara');
        await searchBox.fill('sabır');
        await expect(page.locator('#main-scroll')).toContainText('"sabır" Sonuçları');
        await expect(page.locator('#main-scroll')).toContainText('sabır ve şükür ayeti');
        await page.getByRole('button', { name: 'Listeye Dön' }).click();
        await expect(searchBox).toHaveValue('');

        // Restore online state cleanly before test teardown
        await context.setOffline(false);
        expect(errors).toEqual([]);
    });

    test('View Independence, Scroll Memory, Double-Tap Tabs & Two-Way Playback Isolation', async ({ page, browserName }) => {
        test.slow(true, 'Uzun test');
        const errors = [];
        page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));
        page.on('console', msg => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });

        if (browserName === 'webkit') {
            await page.addInitScript(() => {
                const origPlay = HTMLMediaElement.prototype.play;
                HTMLMediaElement.prototype.play = function (...args) {
                    const p = origPlay.apply(this, args);
                    return p.catch((err) => {
                        if (err && err.name === 'NotSupportedError') {
                            this.dispatchEvent(new Event('play'));
                            return;
                        }
                        throw err;
                    });
                };
            });
        }

        await setupMockRoutes(page, { verseMs: 60000 }); // verses 1 and 2 are still playing however slow the machine is
        await page.goto('/#quran/2');
        await expect(page.locator('#quran-root h2', { hasText: 'Bakara' })).toBeVisible();

        // Create two playlists sharing Bakara 1: Liste A = [Bakara 1, Bakara 2], Liste B = [Bakara 1]
        const readerCards = page.locator('[id^="ayah-"] >> visible=true');
        await expect(readerCards.first()).toBeVisible();

        // Add Bakara 1 to Liste A & Liste B
        await readerCards.nth(0).getByRole('button', { name: 'Listeye ekle' }).click();
        await page.locator('input[placeholder="Yeni Liste"]').fill('Liste A');
        await page.getByRole('button', { name: 'Yeni liste oluştur ve ekle' }).click();

        await readerCards.nth(0).getByRole('button', { name: 'Listeye ekle' }).click();
        await page.locator('input[placeholder="Yeni Liste"]').fill('Liste B');
        await page.getByRole('button', { name: 'Yeni liste oluştur ve ekle' }).click();

        // Add Bakara 2 to Liste A
        await readerCards.nth(1).getByRole('button', { name: 'Listeye ekle' }).click();
        await page.getByRole('button', { name: 'Liste A', exact: true }).click();

        // Save a personal note on Bakara 1 so Notlarım also has Bakara 1
        await readerCards.nth(0).getByRole('button', { name: /Not al/i }).click();
        await readerCards.nth(0).locator('textarea').fill('Bakara 1 izolasyon notu #izolasyon');
        await readerCards.nth(0).locator('textarea').blur();

        // Record a known bookmark in Reader (Bakara 3) via the Multi-Ribbon Bookmark popover so we can assert Playlist/Notes NEVER overwrite it
        await readerCards.nth(2).getByRole('button', { name: 'Yer imi ve ayraç kaydet' }).click();
        await page.getByTestId('bookmark-ribbon-menu').getByRole('button', { name: 'Son Okunan' }).click();
        const savedBookmarkBefore = await page.evaluate(() => JSON.parse(localStorage.getItem('quran_bookmark')));
        expect(savedBookmarkBefore.numberInSurah).toBe(3);

        // Scroll Reader down to 450px
        await page.evaluate(() => {
            const el = document.getElementById('main-scroll');
            el.scrollTop = 450;
            el.dispatchEvent(new Event('scroll'));
        });
        await page.waitForTimeout(80);
        // On mobile, scroll up slightly (> 300 preserved) so the collapsible header tabs are visible before switching views
        if (page.viewportSize().width < 768) {
            await page.evaluate(() => {
                const el = document.getElementById('main-scroll');
                el.scrollTop = 410;
                el.dispatchEvent(new Event('scroll'));
            });
            await expect(page.locator('#quran-root > div > header')).not.toHaveClass(/quran-header-hidden/);
        }

        // 1. Open Listelerim -> Liste A -> Start playback on Bakara 1 inside Liste A
        await page.getByRole('button', { name: /Listelerim/i }).click();
        await page.getByRole('heading', { name: 'Liste A' }).click();
        const plCards = page.locator('[id^="ayah-"] >> visible=true');
        await expect(plCards).toHaveCount(2);
        await plCards.nth(0).getByRole('button', { name: /Dinle/i }).click();
        await expect(plCards.nth(0).getByRole('button', { name: /^Dur$/i })).toBeVisible();

        // Switch to Kur'an -> Reader MUST restore scroll (>300), MUST NOT highlight Bakara 1, and MUST keep Bakara 3 bookmark!
        await pressHeaderTab(page, /^Kur'an$/i);
        await expect.poll(() => page.evaluate(() => document.getElementById('main-scroll').scrollTop)).toBeGreaterThan(300);
        await expect(page.locator('[id^="ayah-"] >> visible=true').nth(0).getByRole('button', { name: /Dinle/i })).toBeVisible();
        const bookmarkDuringPlaylist = await page.evaluate(() => JSON.parse(localStorage.getItem('quran_bookmark')));
        expect(bookmarkDuringPlaylist.numberInSurah).toBe(3);

        // Advance Next while sitting on Reader -> follows Liste A (Bakara 2) and MUST NOT hijack Reader scroll!
        const player = page.getByRole('region', { name: 'Ses çalar' });
        await player.getByRole('button', { name: 'Sonraki ayet' }).click();
        await expect(player).toContainText('Bakara 2/286');
        await page.waitForTimeout(180);
        const readerScrollAfterPlaylistAdvance = await page.evaluate(() => document.getElementById('main-scroll').scrollTop);
        expect(readerScrollAfterPlaylistAdvance).toBeGreaterThan(300);

        // 2. Click Listelerim (1st tap) -> returns directly INSIDE Liste A!
        await page.getByRole('button', { name: /Listelerim/i }).click();
        await expect(page.getByRole('heading', { name: 'Liste A' })).toBeVisible();
        await expect(page.locator('[id^="ayah-"] >> visible=true').nth(1).getByRole('button', { name: /^Dur$/i })).toBeVisible();

        // Click Listelerim (2nd tap) -> exits Liste A to Listelerim main menu!
        await pressHeaderTab(page, /Listelerim/i);
        await expect(page.getByRole('heading', { name: 'Listelerim' })).toBeVisible();

        // Open Liste B (shares Bakara 1) -> rewind to Bakara 1 in Liste A via PlayerBar Prev -> Liste B MUST NOT highlight Bakara 1!
        await page.getByRole('heading', { name: 'Liste B' }).click();
        await player.getByRole('button', { name: 'Önceki ayet' }).click();
        await expect(player).toContainText('Bakara 1/286');
        await expect(page.locator('[id^="ayah-"] >> visible=true').nth(0).getByRole('button', { name: /Dinle/i })).toBeVisible();

        // Click PlayerBar "Git" -> jumps straight back into Liste A (where playback originated!)
        await player.getByRole('button', { name: /ayete git/i }).click();
        await expect(page.getByRole('heading', { name: 'Liste A' })).toBeVisible();

        // 3. Switch to Kur'an & click Dinle on Bakara 1 -> switches playback source to Reader (NOT pausing!)
        await pressHeaderTab(page, /^Kur'an$/i);
        await page.locator('[id^="ayah-"] >> visible=true').nth(0).getByRole('button', { name: /Dinle/i }).click();
        await expect(page.locator('[id^="ayah-"] >> visible=true').nth(0).getByRole('button', { name: /^Dur$/i })).toBeVisible();
        await expect(player.getByTestId('player-source-badge')).toContainText('2:1/286');

        // Switch to Notlarım -> Reader playback MUST NOT bleed into Notlarım's Bakara 1!
        await pressHeaderTab(page, /Notlarım/i);
        await expect(page.locator('#main-scroll')).toContainText('Bakara 1 izolasyon notu');
        const noteAyahCard = page.locator('.print-note-card [id^="ayah-"] >> visible=true').first();
        await expect(noteAyahCard.getByRole('button', { name: /Dinle/i })).toBeVisible();

        // Tapping Dinle inside Notlarım switches ownership to Notlarım (instead of pausing Reader!)
        await noteAyahCard.getByRole('button', { name: /Dinle/i }).click();
        await expect(noteAyahCard.getByRole('button', { name: /^Dur$/i })).toBeVisible();

        // Switch back to Kur'an -> Reader's Bakara 1 is NO LONGER highlighted; PlayerBar "Git" returns to Notlarım!
        await pressHeaderTab(page, /^Kur'an$/i);
        await expect(page.locator('[id^="ayah-"] >> visible=true').nth(0).getByRole('button', { name: /Dinle/i })).toBeVisible();
        await player.getByRole('button', { name: /ayete git/i }).click();
        await expect(page.getByRole('heading', { name: 'Notlarım' })).toBeVisible();
        await player.getByRole('button', { name: 'Çaları kapat' }).click();

        // 4. Search -> "Listeye Dön" MUST preserve Reader's saved scroll position & double-tap Kur'an scrolls to top!
        await page.getByRole('button', { name: /^Kur'an$/i }).click();
        await page.waitForTimeout(120); // let double-rAF scroll restoration settle before manually scrolling
        await page.evaluate(() => {
            const el = document.getElementById('main-scroll');
            el.scrollTop = 480;
            el.dispatchEvent(new Event('scroll'));
        });
        await expect.poll(() => page.evaluate(() => document.getElementById('main-scroll').scrollTop)).toBeGreaterThan(400);
        await page.getByLabel('Ayet, sure, cüz veya sayfa ara').fill('sabır');
        await expect(page.locator('#main-scroll')).toContainText('"sabır" Sonuçları');
        await page.getByRole('button', { name: 'Listeye Dön' }).click();
        await expect.poll(() => page.evaluate(() => document.getElementById('main-scroll').scrollTop)).toBeGreaterThan(300);

        // Second tap on Kur'an tab while already in Reader -> scrolls cleanly back to top (0)!
        // (On phones the header may just be sliding away: a small scroll up, still far from the top, brings the tabs back)
        await pressHeaderTab(page, /^Kur'an$/i, async () => {
            if (page.viewportSize().width >= 768) return;
            for (const top of [480, 410]) {
                await page.evaluate((y) => {
                    const el = document.getElementById('main-scroll');
                    el.scrollTop = y;
                    el.dispatchEvent(new Event('scroll'));
                }, top);
                await page.waitForTimeout(80);
            }
        });
        await expect.poll(() => page.evaluate(() => document.getElementById('main-scroll').scrollTop)).toBeLessThan(20);

        expect(errors).toEqual([]);
    });

    test('Smart Search (Multi-word, Non-Hijack Surah Card, Bakara Scope Offer, Highlight, Playlist Search & Sepia Theme)', async ({ page, browserName }) => {
        const errors = [];
        page.on('console', msg => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });
        page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));

        if (browserName === 'webkit') {
            await page.addInitScript(() => {
                const origPlay = HTMLMediaElement.prototype.play;
                HTMLMediaElement.prototype.play = function (...args) {
                    const p = origPlay.apply(this, args);
                    return p.catch((err) => {
                        if (err && err.name === 'NotSupportedError') {
                            this.dispatchEvent(new Event('play'));
                            return;
                        }
                        throw err;
                    });
                };
            });
        }

        await setupMockRoutes(page);

        // 1. Open Quran -> Multi-word AND search ("şükür sabır" in reverse order!) + <mark> highlight
        await page.goto('/#quran/1');
        await expect(page.locator('#quran-root')).toBeVisible();
        await expect(page.locator('[id^="ayah-"] >> visible=true').first()).toBeVisible({ timeout: 10000 });

        const searchInput = page.getByLabel('Ayet, sure, cüz veya sayfa ara');
        await searchInput.fill('şükür sabır');
        await searchInput.press('Enter');
        await expect(page.locator('#main-scroll')).toContainText('"şükür sabır" Sonuçları');
        await expect(page.locator('#main-scroll mark.search-mark').first()).toBeVisible();

        // 2b. Search Playback auto-hydrates past #5 -> #6 + PlayerBar source badge & Queue Drawer!
        const searchCards = page.locator('[id^="ayah-"] >> visible=true');
        await expect(searchCards).toHaveCount(5);
        await searchCards.nth(4).getByRole('button', { name: /Dinle/i }).click();
        const player = page.getByRole('region', { name: 'Ses çalar' });
        await expect(player).toBeVisible();
        await expect(player.getByTestId('player-source-badge')).toContainText('Arama');
        // Advancing from 5th loaded search card MUST auto-hydrate result #6 (En'âm)!
        await player.getByRole('button', { name: 'Sonraki ayet' }).click();
        await expect(player).toContainText("En'âm");
        await player.getByTestId('player-source-badge').click();
        await expect(player.getByTestId('player-queue-panel')).toBeVisible();
        await expect(player.getByTestId('player-queue-panel')).toContainText("En'âm");
        await player.getByRole('button', { name: 'Kuyruğu kapat' }).click();
        await player.getByRole('button', { name: 'Çaları kapat' }).click();

        // 3. Non-hijacking single surah word ("insan" + Enter) -> shows BOTH word results AND top Quick-Jump Surah card!
        await searchInput.fill('insan');
        await searchInput.press('Enter');
        await expect(page.locator('#main-scroll')).toContainText('"insan" Sonuçları');
        await expect(page.getByTestId('search-surah-jump-card')).toContainText("İnsân Suresi'ne Git");

        // 4. "bakara sabır" -> offers "Bakara Suresi içinde 'sabır' ara" chip -> clicking scopes results to Bakara,
        //    and switching Surah filter dropdown to Mâide / Tüm Sureler keeps heading, jump card & input 100% synced!
        await searchInput.fill('bakara sabır');
        await searchInput.press('Enter');
        const scopeOfferBtn = page.getByTestId('search-scope-offer-btn');
        await expect(scopeOfferBtn).toBeVisible();
        await expect(scopeOfferBtn).toContainText('Bakara Suresi içinde "sabır" ara');
        await scopeOfferBtn.click();
        const surahFilterSelect = page.getByTestId('search-surah-filter');
        const resultsHeading = page.getByTestId('search-results-heading');
        await expect(surahFilterSelect).toHaveValue('2');
        await expect(resultsHeading).toContainText('Bakara içinde "sabır" Sonuçları');
        await expect(page.getByTestId('search-surah-jump-card')).toContainText("Bakara Suresi'ne Git");
        await expect(searchInput).toHaveValue('Bakara: sabır');
        await expect(page.locator('#main-scroll')).toContainText('Bakara - 1');

        // Switch dropdown from Bakara -> Mâide: heading, jump card & search bar MUST update to Mâide!
        await surahFilterSelect.selectOption('5');
        await expect(resultsHeading).toContainText('Mâide içinde "sabır" Sonuçları');
        await expect(page.getByTestId('search-surah-jump-card')).toContainText("Mâide Suresi'ne Git");
        await expect(searchInput).toHaveValue('Mâide: sabır');
        await expect(page.locator('#main-scroll')).toContainText('Mâide - 1');

        // Switch dropdown to "Tüm Sureler": heading drops surah prefix, non-surah jump card hides, input resets to "sabır"
        await surahFilterSelect.selectOption('');
        await expect(resultsHeading).toContainText('"sabır" Sonuçları');
        await expect(resultsHeading).not.toContainText('içinde');
        await expect(page.getByTestId('search-surah-jump-card')).toHaveCount(0);
        await expect(searchInput).toHaveValue('sabır');

        // Zero-match scoped search ("Fatiha: olmayanbirsey999"): dropdown MUST still display "1. Fâtiha (0)" (never fall back to "Tüm Sureler")!
        await searchInput.fill('Fatiha: olmayanbirsey999');
        await searchInput.press('Enter');
        await expect(page.getByTestId('search-empty-state')).toBeVisible();
        await expect(surahFilterSelect).toHaveValue('1');
        const fatihaOptText = await surahFilterSelect.evaluate(el => el.selectedOptions[0]?.textContent?.trim() || '');
        expect(fatihaOptText).toContain('Fâtiha (0)');

        // Re-scope to Bakara: sabır for Step 5 "Surede Gör" verification
        await searchInput.fill('Bakara: sabır');
        await searchInput.press('Enter');
        await expect(page.locator('#main-scroll')).toContainText('Bakara - 1');

        // 5. "Surede Gör" button on search card jumps directly to Reader at Bakara + Multi-Ribbon Bookmark (Ezber Ayracı)!
        await page.locator('[id^="ayah-"] >> visible=true').first().getByTitle('Surede Gör').click();
        await expect(page.locator('#main-scroll')).toContainText('Bakara');
        await expect(page.locator('#main-scroll')).not.toContainText('Sonuçları (');
        await page.locator('[id^="ayah-"] >> visible=true').first().getByRole('button', { name: 'Yer imi ve ayraç kaydet' }).click();
        await page.getByTestId('bookmark-ribbon-menu').getByRole('button', { name: /Ezber Ayracı/i }).click();
        await expect(page.getByTestId('ribbon-bookmarks-bar')).toContainText('Ezber:');
        await page.getByTestId('ribbon-bookmarks-bar').getByRole('button', { name: /Ezber ayracını kaldır/i }).click();
        await expect(page.getByTestId('ribbon-bookmarks-bar')).toHaveCount(0);

        // 5b. Direct Surah+Ayah command ("bakara 182") MUST jump to Bakara 182 AND preserve "bakara 182" in search bar!
        await searchInput.fill('bakara 182');
        await searchInput.press('Enter');
        await expect(page.locator('#main-scroll')).toContainText('Bakara - 182');
        await expect(searchInput).toHaveValue('bakara 182');
        await page.getByRole('button', { name: 'Aramayı temizle' }).click();
        await expect(searchInput).toHaveValue('');

        // 6. Focusing empty search bar displays Recent Searches dropdown!
        await searchInput.fill('');
        await searchInput.click();
        await expect(page.getByTestId('recent-searches-dropdown')).toBeVisible();
        await expect(page.getByTestId('recent-searches-dropdown')).toContainText('insan');
        await searchInput.press('Escape');

        // 7. Playlist Pro: Curated -> Save to personal -> Local Search + Baştan Dinle + Reorder + Rename + Delete & Undo!
        await page.getByRole('button', { name: /Listelerim/i }).click();
        await page.getByTestId('curated-collections-grid').locator('button').first().click();
        const plSearch = page.getByTestId('playlist-search-input');
        await expect(plSearch).toBeVisible();
        await plSearch.fill('الله');
        await expect(page.locator('[id^="ayah-"] >> visible=true').first()).toBeVisible();
        await plSearch.fill('olmayankelime999');
        await expect(page.getByTestId('playlist-search-empty')).toBeVisible();
        await page.getByRole('button', { name: 'Filtreyi Temizle' }).click();
        await expect(page.locator('[id^="ayah-"] >> visible=true').first()).toBeVisible();

        // Save curated collection as personal list, open it, test Baştan Dinle, Reorder (↓), Rename & Undo Delete!
        await page.getByRole('button', { name: /Listelerime Kaydet/i }).click();
        await page.getByRole('button', { name: 'Geri Dön' }).click();
        const savedCard = page.locator('#main-scroll h3 >> visible=true').first();
        const savedTitle = (await savedCard.textContent()).trim();
        await savedCard.click();
        await expect(page.getByTestId('playlist-play-all-btn')).toBeVisible();
        await page.getByTestId('playlist-play-all-btn').click();
        await expect(player).toBeVisible();
        await expect(player.getByTestId('player-source-badge')).toContainText('Listem:');
        await player.getByRole('button', { name: 'Çaları kapat' }).click();

        // Verify Playlist Detail AyahCard "Dinle" button NEVER clips off the right edge on 360px/375px mobile!
        const firstPlCard = page.locator('[id^="ayah-"] >> visible=true').nth(0);
        await assertInsideViewport(page, firstPlCard.getByRole('button', { name: /Dinle/i }), 'Playlist Detail Dinle');

        // Reorder 1st ayah down -> swap with 2nd ayah cleanly
        const firstIdBefore = await firstPlCard.getAttribute('id');
        const secondIdBefore = await page.locator('[id^="ayah-"] >> visible=true').nth(1).getAttribute('id');
        await firstPlCard.getByRole('button', { name: 'Aşağı taşı' }).click();
        await expect(page.locator('[id^="ayah-"] >> visible=true').nth(0)).toHaveAttribute('id', secondIdBefore);
        await expect(page.locator('[id^="ayah-"] >> visible=true').nth(1)).toHaveAttribute('id', firstIdBefore);

        // Inline rename inside playlist view
        await page.getByRole('button', { name: 'Liste adını düzenle' }).click();
        const renameInput = page.getByLabel('Liste adını düzenle');
        await renameInput.fill('Özel Dua Listem');
        await renameInput.press('Enter');
        await expect(page.locator('#main-scroll h2', { hasText: 'Özel Dua Listem' })).toBeVisible();

        // Go back to Listelerim -> Delete -> Click "Geri Al" undo toast -> restored!
        await page.getByRole('button', { name: 'Geri Dön' }).click();
        await expect(page.locator('#main-scroll')).toContainText('Özel Dua Listem');
        await page.getByRole('button', { name: 'Özel Dua Listem listesini sil' }).click();
        await expect(page.locator('#main-scroll')).not.toContainText('Özel Dua Listem');
        await page.getByTestId('toast-action-btn').click();
        await expect(page.locator('#main-scroll')).toContainText('Özel Dua Listem');
        expect(savedTitle.length).toBeGreaterThan(0);

        // 8. Mobile/Desktop Collision, Layout & WCAG 2.2 Touch-Target Verification (Toast vs Header, Bulk vs PlayerBar, Readable Title, Single-line Page Bar)
        await page.getByRole('button', { name: /^Kur'an$/i }).click();
        const readerCard0 = page.locator('[id^="ayah-"] >> visible=true').first();
        await expect(readerCard0).toBeVisible();

        // Trigger Bulk Bar + PlayerBar + Toast simultaneously!
        await readerCard0.getByRole('button', { name: 'Ayeti seç' }).click();
        const selectCheckboxBox = await readerCard0.getByRole('button', { name: 'Ayeti seçimden kaldır' }).boundingBox();
        await readerCard0.getByRole('button', { name: /Dinle/i }).click();
        await expect(player).toBeVisible();
        // Pause immediately so the 1-second test WAV doesn't auto-advance to the next surah during box assertions
        const pauseBtn = player.getByRole('button', { name: 'Dur' });
        if (await pauseBtn.isVisible().catch(() => false)) await pauseBtn.click();
        await page.getByRole('button', { name: /Okudum İşaretle/i }).click();

        const headerBox = await page.locator('#quran-root header').boundingBox();
        const toastBox = await page.locator('#quran-root [role="status"]').boundingBox();
        const playerBox = await player.boundingBox();
        const bulkBox = await page.getByTestId('bulk-selection-bar').boundingBox();
        const playerTitleBox = await player.locator('h3').boundingBox();
        const pageBarBox = await page.getByTestId('mushaf-page-bar').boundingBox();
        const helpBox = await page.getByRole('button', { name: 'Kullanım rehberi' }).boundingBox();
        const settingsBtnBox = await page.getByRole('button', { name: 'Görünüm ve meal ayarları' }).boundingBox();

        expect(toastBox.y, 'Toast must sit strictly below sticky header').toBeGreaterThanOrEqual(headerBox.y + headerBox.height - 1);
        expect(bulkBox.y + bulkBox.height, 'Bulk selection bar must sit strictly above PlayerBar').toBeLessThanOrEqual(playerBox.y - 4);
        expect(helpBox.x + helpBox.width, 'Header Help (?) button must never overlap Settings button on 360px mobile').toBeLessThanOrEqual(settingsBtnBox.x - 1);
        expect(playerTitleBox.width, 'PlayerBar Surah/Ayah title must remain readable on mobile').toBeGreaterThanOrEqual(80);
        expect(pageBarBox.height, 'Mushaf 604-page bar must stay single-line').toBeLessThanOrEqual(54);
        expect(helpBox.width).toBeGreaterThanOrEqual(24);
        expect(helpBox.height).toBeGreaterThanOrEqual(24);
        expect(settingsBtnBox.width).toBeGreaterThanOrEqual(24);
        expect(settingsBtnBox.height).toBeGreaterThanOrEqual(24);
        expect(selectCheckboxBox.width).toBeGreaterThanOrEqual(24);
        expect(selectCheckboxBox.height).toBeGreaterThanOrEqual(24);

        await player.getByRole('button', { name: 'Çaları kapat' }).click();
        await page.getByTestId('bulk-selection-bar').getByRole('button', { name: 'Seçimi temizle' }).click();

        // 9. Editorial Sepia Theme: ZERO CSS `filter: sepia(...)`, distinct parchment canvas, cream cards & harmonized walnut modal header!
        await page.getByRole('button', { name: 'Görünüm ve meal ayarları' }).click();
        const sepiaDialog = page.getByRole('dialog', { name: 'Görünüm ve Meal Ayarları' });
        await sepiaDialog.getByRole('button', { name: /Sepya Mushaf/i }).click();
        await expect.poll(() => page.evaluate(() => {
            const dlgHeader = document.querySelector('[role="dialog"] .bg-emerald-700');
            return dlgHeader ? getComputedStyle(dlgHeader).backgroundColor : '';
        })).toBe('rgb(61, 46, 30)');
        await sepiaDialog.getByRole('button', { name: 'Kapat' }).click();
        await expect.poll(() => page.evaluate(() => ({
            sepia: document.documentElement.classList.contains('sepia'),
            htmlFilter: getComputedStyle(document.documentElement).filter,
            mainBg: getComputedStyle(document.getElementById('main-scroll')).backgroundColor,
            cardBg: document.querySelector('[id^="ayah-"]') ? getComputedStyle(document.querySelector('[id^="ayah-"]')).backgroundColor : '',
            headerBg: getComputedStyle(document.querySelector('#quran-root header')).backgroundColor
        }))).toEqual({
            sepia: true,
            htmlFilter: 'none',
            mainBg: 'rgb(237, 228, 209)',   // #ede4d1 warm parchment canvas
            cardBg: 'rgb(250, 246, 236)',   // #faf6ec crisp cream card
            headerBg: 'rgb(61, 46, 30)'     // #3d2e1e deep walnut header
        });

        expect(errors).toEqual([]);
    });

    test('Audit Regressions: Back-Stack Modals, Popover Outside-Click & Metin/Tefsir Clear', async ({ page, browserName }) => {
        const errors = [];
        page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));
        page.on('console', msg => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });

        if (browserName === 'webkit') {
            await page.addInitScript(() => {
                const origPlay = HTMLMediaElement.prototype.play;
                HTMLMediaElement.prototype.play = function (...args) {
                    const p = origPlay.apply(this, args);
                    return p.catch((err) => {
                        if (err && err.name === 'NotSupportedError') {
                            this.dispatchEvent(new Event('play'));
                            return;
                        }
                        throw err;
                    });
                };
            });
        }

        await setupMockRoutes(page);
        await mockFullBulkDownload(page);

        // 1. K2: Browser Back across Surahs (Fatiha -> Bakara -> goBack -> Fatiha) WITHOUT infinite loop!
        await page.goto('/#quran/1');
        await expect(page.locator('#quran-root h2', { hasText: 'Fâtiha' })).toBeVisible();
        const isMobile = page.viewportSize().width < 768;
        if (isMobile) {
            await page.getByRole('button', { name: 'Cüz, Sayfa ve Hatim menüsünü aç' }).click();
        }
        const nav1 = isMobile ? page.getByRole('dialog', { name: 'Sure, Cüz ve Hatim Menüsü' }) : page.locator('aside');
        await nav1.getByRole('button', { name: /Bakara suresi/i }).click();
        await expect(page.locator('#quran-root h2', { hasText: 'Bakara' })).toBeVisible();
        await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('#quran/2');

        await page.goBack();
        await expect(page.locator('#quran-root h2', { hasText: 'Fâtiha' })).toBeVisible();
        await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('#quran/1');

        // 3. Y10: Opening ViewSettingsModal + pressing Browser Back dismisses ONLY the modal & stays on Fâtiha!
        await page.getByRole('button', { name: 'Görünüm ve meal ayarları' }).click();
        const settingsDlg = page.getByRole('dialog', { name: 'Görünüm ve Meal Ayarları' });
        await expect(settingsDlg).toBeVisible();
        await expect(settingsDlg).toContainText('Tam Uygulama Yedeği (Notlar + Listeler + Hatim + Ayarlar)');
        await expect(settingsDlg).not.toContainText('Kaydedilen Dersler');
        await page.goBack();
        await expect(settingsDlg).toHaveCount(0);
        await expect(page.locator('#quran-root h2', { hasText: 'Fâtiha' })).toBeVisible();

        // 4. K6: PlayerBar popover outside-click dismissal works cleanly (no viewport backdrop trap!)
        await page.locator('[id^="ayah-"]').first().getByRole('button', { name: /Dinle/i }).click();
        const player = page.getByRole('region', { name: 'Ses çalar' });
        await expect(player).toBeVisible();
        const pauseBtn = player.getByRole('button', { name: 'Dur' });
        if (await pauseBtn.isVisible().catch(() => false)) await pauseBtn.click();
        await player.getByRole('button', { name: /Kâri seç/i }).click();
        await expect(page.getByTestId('popover-reciter')).toBeVisible();
        // Click outside popover (on the top header subtitle, always unobstructed on mobile & desktop) -> popover closes cleanly!
        await page.locator('#quran-root header p').click();
        await expect(page.getByTestId('popover-reciter')).toHaveCount(0);
        await player.getByRole('button', { name: 'Çaları kapat' }).click();

        // 5. Offline "Metin & Tefsiri Sil" (2-step inline confirm) + optional Extras checkbox
        if (isMobile) {
            await page.getByRole('button', { name: 'Cüz, Sayfa ve Hatim menüsünü aç' }).click();
        }
        const nav2 = isMobile ? page.getByRole('dialog', { name: 'Sure, Cüz ve Hatim Menüsü' }) : page.locator('aside');
        await nav2.getByRole('button', { name: /Çevrimdışı/i }).click();
        await expect(nav2).toContainText('Osmanî / Tecvid hat ve kelime manalarını da indir');
        await nav2.getByTestId('btn-download-full-text').click();
        await expect(nav2.getByTestId('fulltext-offline-ready')).toBeVisible({ timeout: 25000 });
        await nav2.getByTestId('btn-clear-full-text').click();
        await nav2.getByRole('button', { name: 'Evet, Sil' }).click();
        await expect(nav2.getByTestId('btn-download-full-text')).toBeVisible();

        expect(errors).toEqual([]);
    });

    test('Mobile Smart Header, Auto-Follow Alignment (Arabic + Okunuş + 1st Meal) & Long-Ayah Word Follow', async ({ page, browserName }) => {
        const errors = [];
        page.on('pageerror', err => errors.push(`pageerror: ${err.message}`));
        page.on('console', msg => { if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`); });

        if (browserName === 'webkit') {
            await page.addInitScript(() => {
                const origPlay = HTMLMediaElement.prototype.play;
                HTMLMediaElement.prototype.play = function (...args) {
                    const p = origPlay.apply(this, args);
                    return p.catch((err) => {
                        if (err && err.name === 'NotSupportedError') {
                            this.dispatchEvent(new Event('play'));
                            return;
                        }
                        throw err;
                    });
                };
            });
        }

        await setupMockRoutes(page);

        const LONG_TEST_WAV = createSilentWavBuffer(90);
        const audioSrv = http.createServer((req, res) => {
            const corsHeaders = {
                'Access-Control-Allow-Origin': '*',
                'Accept-Ranges': 'bytes',
                'Content-Type': 'audio/wav'
            };
            const total = LONG_TEST_WAV.length;
            const range = req.headers.range;
            if (range) {
                const m = /^bytes=(\d*)-(\d*)$/i.exec(String(range).trim());
                if (m) {
                    const start = m[1] ? parseInt(m[1], 10) : 0;
                    const end = m[2] ? Math.min(total - 1, parseInt(m[2], 10)) : total - 1;
                    const slice = LONG_TEST_WAV.subarray(start, end + 1);
                    res.writeHead(206, {
                        ...corsHeaders,
                        'Content-Range': `bytes ${start}-${end}/${total}`,
                        'Content-Length': String(slice.length)
                    });
                    res.end(slice);
                    return;
                }
            }
            res.writeHead(200, { ...corsHeaders, 'Content-Length': String(total) });
            res.end(LONG_TEST_WAV);
        });
        await new Promise((resolve) => audioSrv.listen(0, '127.0.0.1', resolve));
        const audioPort = audioSrv.address().port;
        try {

        // Give Bakara Ayah 3 (~240 Arabic words + 240 word segments) enough height so later words extend below PlayerBar even on desktop
        const longArabicAyah3 = Array.from({ length: 240 }, (_, idx) => (idx % 2 === 0 ? 'فَاكْتُبُوهُ' : 'بِدَيْنٍ')).join(' ');
        await page.route('https://api.alquran.cloud/v1/surah/2/editions/*', async (route) => {
            const { editions } = buildSurahAyahs(2);
            editions[0].ayahs[2].text = longArabicAyah3;
            editions[1].ayahs[2].text = 'Uzun ayet türkçe okunuş metni '.repeat(12).trim();
            editions[2].ayahs[2].text = 'Ey iman edenler! Belirli bir süre için borçlandığınızda bunu yazın. '.repeat(8).trim();
            await route.fulfill({
                status: 200,
                headers: { 'Access-Control-Allow-Origin': '*' },
                contentType: 'application/json',
                body: JSON.stringify({ code: 200, data: editions })
            });
        });

        await page.route('https://api.quran.com/api/v4/chapter_recitations/**', async (route) => {
            const m = route.request().url().match(/chapter_recitations\/(\d+)\/(\d+)/);
            const sNum = m ? parseInt(m[2], 10) : 2;
            const count = AYAH_COUNTS[sNum - 1] || 286;
            const timestamps = Array.from({ length: count }, (_, i) => {
                if (sNum === 2 && i === 0) {
                    return {
                        verse_key: '2:1',
                        timestamp_from: 0,
                        timestamp_to: 15000,
                        segments: [[1, 0, 5000], [2, 5000, 10000], [3, 10000, 14900]]
                    };
                }
                if (sNum === 2 && i === 1) {
                    return {
                        verse_key: '2:2',
                        timestamp_from: 15000,
                        timestamp_to: 35000,
                        segments: [[1, 15000, 21000], [2, 21000, 28000], [3, 28000, 34900]]
                    };
                }
                if (sNum === 2 && i === 2) {
                    // Ayah 3 (index 2): 240 words spanning 35000ms..83000ms (word #12 widened to 1500ms for deterministic E2E polling; #190 stays at 72800..73000ms)
                    const segs = Array.from({ length: 240 }, (__, wi) => {
                        if (wi < 11) return [wi + 1, 35000 + wi * 100, 35000 + (wi + 1) * 100];
                        if (wi === 11) return [12, 36100, 37600];
                        if (wi < 15) return [wi + 1, 37600 + (wi - 12) * 130, 37600 + (wi - 11) * 130];
                        return [wi + 1, 35000 + wi * 200, 35000 + (wi + 1) * 200];
                    });
                    return { verse_key: '2:3', timestamp_from: 35000, timestamp_to: 83000, segments: segs };
                }
                const fromMs = 83000 + (i - 3) * 1000;
                const toMs = fromMs + 1000;
                return {
                    verse_key: `${sNum}:${i + 1}`,
                    timestamp_from: fromMs,
                    timestamp_to: toMs,
                    segments: [
                        [1, fromMs, fromMs + 320],
                        [2, fromMs + 320, fromMs + 640],
                        [3, fromMs + 640, toMs - 20]
                    ]
                };
            });
            await route.fulfill({
                status: 200,
                headers: { 'Access-Control-Allow-Origin': '*' },
                contentType: 'application/json',
                body: JSON.stringify({ audio_file: { audio_url: `http://127.0.0.1:${audioPort}/surah/${sNum}.wav`, timestamps } })
            });
        });

        await page.goto('/#quran/2');
        await expect(page.locator('#quran-root h2', { hasText: 'Bakara' })).toBeVisible({ timeout: 15000 });
        await expect(page.locator('#ayah-8')).toBeVisible();

        const isMobile = page.viewportSize().width < 768;
        const headerLoc = page.locator('#quran-root > div > header');

        // 1. Manual scroll down -> collapses header ONLY on mobile (<768px); scroll up -> reveals header cleanly
        await page.evaluate(() => {
            const ms = document.getElementById('main-scroll');
            ms.scrollTop = 360;
            ms.dispatchEvent(new Event('scroll'));
        });
        if (isMobile) {
            await expect(headerLoc).toHaveClass(/quran-header-hidden/);
            await expect.poll(() => page.evaluate(() => {
                const h = document.querySelector('#quran-root > div > header').getBoundingClientRect();
                const m = document.getElementById('main-scroll').getBoundingClientRect();
                return { headerBottom: Math.round(h.bottom) || 0, mainTop: Math.round(m.top) || 0 };
            })).toEqual({ headerBottom: 0, mainTop: 0 });

            await page.evaluate(() => {
                const ms = document.getElementById('main-scroll');
                ms.scrollTop = 180;
                ms.dispatchEvent(new Event('scroll'));
            });
            await expect(headerLoc).not.toHaveClass(/quran-header-hidden/);
            await expect.poll(() => page.evaluate(() => Math.round(document.querySelector('#quran-root > div > header').getBoundingClientRect().top))).toBeGreaterThanOrEqual(0);
        } else {
            await page.waitForTimeout(150);
            await expect(headerLoc).not.toHaveClass(/quran-header-hidden/);
        }

        // Scroll back to top cleanly before starting playback
        await page.evaluate(() => {
            const ms = document.getElementById('main-scroll');
            ms.scrollTop = 0;
            ms.dispatchEvent(new Event('scroll'));
        });
        await expect(headerLoc).not.toHaveClass(/quran-header-hidden/);

        // 2. Start playback on Bakara 1 -> advance to Bakara 2 -> mobile header auto-hides & Arabic + Okunuş + 1st Meal visible above PlayerBar!
        await page.locator('#ayah-8').getByRole('button', { name: /Dinle/i }).click();
        const player = page.getByRole('region', { name: 'Ses çalar' });
        await expect(player).toBeVisible();
        await expect(player).toContainText('Bakara 1/286 Ayet');

        await player.getByRole('button', { name: 'Sonraki ayet' }).click();
        await expect(player).toContainText('Bakara 2/286 Ayet');
        if (isMobile) {
            await expect(headerLoc).toHaveClass(/quran-header-hidden/);
        } else {
            await expect(headerLoc).not.toHaveClass(/quran-header-hidden/);
        }

        // Wait for smooth scroll + header collapse to settle, then assert Bakara 2's core sections sit cleanly inside [mainTop, playerTop]
        await expect.poll(() => page.evaluate(() => {
            const mainRect = document.getElementById('main-scroll').getBoundingClientRect();
            const playerRect = document.querySelector('[role="region"][aria-label="Ses çalar"]').getBoundingClientRect();
            const card = document.getElementById('ayah-9');
            const arabic = card.querySelector('[data-ayah-section="arabic"]').getBoundingClientRect();
            const translit = card.querySelector('[data-ayah-section="transliteration"]').getBoundingClientRect();
            const firstMeal = card.querySelector('[data-ayah-section="first-meal"]').getBoundingClientRect();
            return {
                arabicTopOk: arabic.top >= mainRect.top - 2,
                arabicVisibleAbovePlayer: arabic.bottom <= playerRect.top + 2,
                translitTopOk: translit.top >= mainRect.top - 2,
                translitVisibleAbovePlayer: translit.bottom <= playerRect.top + 2,
                firstMealStartsAbovePlayer: firstMeal.top <= playerRect.top - 12,
                firstMealBottomOk: firstMeal.bottom <= playerRect.top + 2
            };
        }), { timeout: 5000 }).toEqual({
            arabicTopOk: true,
            arabicVisibleAbovePlayer: true,
            translitTopOk: true,
            translitVisibleAbovePlayer: true,
            firstMealStartsAbovePlayer: true,
            firstMealBottomOk: true
        });

        // 3. Advance to long Bakara 3 (240 Arabic words) -> settle top alignment -> verify visible early word does NOT scroll prematurely, then overflowing word #190 scrolls smoothly into upper reading band!
        await player.getByRole('button', { name: 'Sonraki ayet' }).click();
        await expect(player).toContainText('Bakara 3/286 Ayet');
        await expect.poll(() => page.evaluate(() => {
            const mainRect = document.getElementById('main-scroll').getBoundingClientRect();
            const cardTop = document.getElementById('ayah-10')?.getBoundingClientRect().top ?? 9999;
            return cardTop >= mainRect.top - 2 && cardTop <= mainRect.top + 60;
        }), { timeout: 5000 }).toBe(true);

        // Wait past scrollToAyahElement programmatic guard (~950-1200ms) so word #12 checks real geometry instead of guard lock
        await page.waitForTimeout(1250);
        const earlyWordBefore = await page.evaluate(() => {
            const ms = document.getElementById('main-scroll');
            const playerRect = document.querySelector('[role="region"][aria-label="Ses çalar"]').getBoundingClientRect();
            const w12 = document.querySelector('#ayah-10 [data-word-index="12"]').getBoundingClientRect();
            return {
                scrollTop: ms.scrollTop,
                wordBottom: w12.bottom,
                playerTop: playerRect.top
            };
        });
        expect(earlyWordBefore.wordBottom).toBeLessThan(earlyWordBefore.playerTop);

        // Seek to clearly visible word #12 (36100ms..37600ms -> 36.3s) -> must highlight WITHOUT premature scroll
        await page.evaluate(async () => {
            const audio = document.querySelector('body > audio');
            for (let i = 0; i < 60 && (audio.readyState < 1 || audio.seeking); i++) {
                await new Promise(r => setTimeout(r, 50));
            }
            audio.currentTime = 36.3;
            audio.dispatchEvent(new Event('timeupdate'));
        });
        await expect(page.locator('#ayah-10 [data-word-index="12"]')).toHaveAttribute('data-word-active', 'true', { timeout: 5000 });
        await page.waitForTimeout(250);
        const earlyScrollAfter = await page.evaluate(() => document.getElementById('main-scroll').scrollTop);
        expect(Math.abs(earlyScrollAfter - earlyWordBefore.scrollTop)).toBeLessThanOrEqual(2);

        const wordPosBefore = await page.evaluate(() => {
            const ms = document.getElementById('main-scroll');
            const playerRect = document.querySelector('[role="region"][aria-label="Ses çalar"]').getBoundingClientRect();
            const w190 = document.querySelector('#ayah-10 [data-word-index="190"]').getBoundingClientRect();
            return {
                scrollTop: ms.scrollTop,
                wordBottom: w190.bottom,
                playerTop: playerRect.top
            };
        });
        expect(wordPosBefore.wordBottom).toBeGreaterThan(wordPosBefore.playerTop);

        // Seek audio directly to overflowing word #190 (35000 + 189 * 200 = 72800ms -> 72.9s)
        await page.evaluate(async () => {
            const audio = document.querySelector('body > audio');
            for (let i = 0; i < 60 && (audio.readyState < 1 || audio.seeking); i++) {
                await new Promise(r => setTimeout(r, 50));
            }
            audio.currentTime = 72.9;
            audio.dispatchEvent(new Event('timeupdate'));
        });

        await expect(page.locator('#ayah-10 [data-word-index="190"]')).toHaveAttribute('data-word-active', 'true', { timeout: 5000 });
        await expect.poll(() => page.evaluate(() => document.getElementById('main-scroll').scrollTop), { timeout: 5000 })
            .toBeGreaterThan(wordPosBefore.scrollTop + 40);

        await expect.poll(() => page.evaluate(() => {
            const mainRect = document.getElementById('main-scroll').getBoundingClientRect();
            const playerRect = document.querySelector('[role="region"][aria-label="Ses çalar"]').getBoundingClientRect();
            const w190 = document.querySelector('#ayah-10 [data-word-index="190"]').getBoundingClientRect();
            return w190.top >= mainRect.top - 2 && w190.top <= mainRect.top + 180 && w190.bottom <= playerRect.top + 2;
        }), { timeout: 5000 }).toBe(true);

        await player.getByRole('button', { name: 'Çaları kapat' }).click();
        await assertNoHorizontalOverflow(page, 'After Smart Header & Word Follow');
        expect(errors).toEqual([]);
        } finally {
            await new Promise((resolve) => audioSrv.close(() => resolve()));
        }
    });
});
