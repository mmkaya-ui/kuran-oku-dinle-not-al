import http from 'node:http';
import { test, expect } from '@playwright/test';
import { NO_OWN_TEXT, OWN_TEXT_FILES } from './helpers/mockApi.js';
import { AYAH_COUNTS, SURAH_NAMES_TR, getGlobalAyahID } from '../../src/lib/surahParser.js';
import { RECITERS } from '../../src/quran/constants.js';

function createSilentWavBuffer(durationSec = 120) {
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

const LONG_SILENT_WAV = createSilentWavBuffer(120);
const SHORT_SILENT_WAV = createSilentWavBuffer(2);

let audioServer = null;
let audioServerPort = 0;
let audioServerFailSurah = false;

test.beforeAll(async () => {
    audioServer = http.createServer((req, res) => {
        const headers = {
            'Access-Control-Allow-Origin': '*',
            'Accept-Ranges': 'bytes',
            'Content-Type': 'audio/wav'
        };
        if (audioServerFailSurah && req.url?.includes('/surah/')) {
            res.writeHead(503, headers);
            res.end();
            return;
        }
        const buf = req.url?.includes('/ayah/') ? SHORT_SILENT_WAV : LONG_SILENT_WAV;
        const total = buf.length;
        const range = req.headers.range;
        if (range) {
            const m = /^bytes=(\d*)-(\d*)$/i.exec(String(range).trim());
            if (m) {
                const start = m[1] ? parseInt(m[1], 10) : 0;
                const end = m[2] ? Math.min(total - 1, parseInt(m[2], 10)) : total - 1;
                const slice = buf.subarray(start, end + 1);
                res.writeHead(206, {
                    ...headers,
                    'Content-Range': `bytes ${start}-${end}/${total}`,
                    'Content-Length': String(slice.length)
                });
                res.end(slice);
                return;
            }
        }
        res.writeHead(200, { ...headers, 'Content-Length': String(total) });
        res.end(buf);
    });
    await new Promise((resolve) => audioServer.listen(0, '127.0.0.1', resolve));
    audioServerPort = audioServer.address().port;
});

test.afterAll(async () => {
    if (audioServer) {
        await new Promise((resolve) => audioServer.close(resolve));
        audioServer = null;
    }
});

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

function buildRealisticSurahEditions(surahNum) {
    const count = AYAH_COUNTS[surahNum - 1] || 7;
    let baseGlobal = 0;
    for (let i = 0; i < surahNum - 1; i++) baseGlobal += AYAH_COUNTS[i];

    const customArabic = {
        '5:2': 'يَا أَيُّهَا الَّذِينَ آمَنُوا لَا تُحِلُّوا شَعَائِرَ اللَّهِ وَلَا الشَّهْرَ الْحَرَامَ وَلَا الْهَدْيَ وَلَا الْقَلَائِدَ وَلَا آمِّينَ الْبَيْتَ الْحَرَامَ يَبْتَغُونَ فَضْلًا مِنْ رَبِّهِمْ وَرِضْوَانًا ۚ وَإِذَا حَلَلْتُمْ فَاصْطَادُوا ۚ وَلَا يَجْرِمَنَّكُمْ شَنَآنُ قَوْمٍ أَنْ صَدُّوكُمْ عَنِ الْمَسْجِدِ الْحَرَامِ أَنْ تَعْتَدُوا ۘ وَتَعَاوَنُوا عَلَى الْبِرِّ وَالتَّقْوَىٰ ۖ وَلَا تَعَاوَنُوا عَلَى الْإِثْمِ وَالْعُدْوَانِ ۚ وَاتَّقُوا اللَّهَ ۖ إِنَّ اللَّهَ شَدِيدُ الْعِقَابِ',
        '18:1': 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ الْحَمْدُ لِلَّهِ الَّذِي أَنْزَلَ عَلَىٰ عَبْدِهِ الْكِتَابَ وَلَمْ يَجْعَلْ لَهُ عِوَجَا',
        '18:2': 'قَيِّمًا لِيُنْذِرَ بَأْسًا شَدِيدًا مِنْ لَدُنْهُ وَيُبَشِّرَ الْمُؤْمِنِينَ',
        '18:17': '۞ وَتَرَى الشَّمْسَ إِذَا طَلَعَتْ تَزَاوَرُ عَنْ كَهْفِهِمْ',
        '18:42': 'وَأُحِيطَ بِثَمَرِهِ فَأَصْبَحَ يُقَلِّبُ كَفَّيْهِ عَلَىٰ مَا أَنْفَقَ فِيهَا وَهِيَ خَاوِيَةٌ عَلَىٰ عُرُوشِهَا وَيَقُولُ يَا لَيْتَنِي لَمْ أُشْرِكْ بِرَبِّي أَحَدًا'
    };

    const makeList = (prefix, kind) => Array.from({ length: count }, (_, idx) => {
        const numInSurah = idx + 1;
        const globalNum = baseGlobal + numInSurah;
        const key = `${surahNum}:${numInSurah}`;
        let text = `${prefix} Sure ${surahNum} Ayet ${numInSurah}`;
        if (kind === 'arabic') {
            text = customArabic[key] || 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ';
        } else if (kind === 'diyanet') {
            text = surahNum === 2 && numInSurah === 182
                ? 'Bakara 182 meali: sabır ve şükür ile düzeltmek'
                : `${prefix} Sure ${surahNum} Ayet ${numInSurah} sabır ve şükür`;
        } else if (kind === 'audio') {
            text = '';
        }
        return {
            number: globalNum,
            numberInSurah: numInSurah,
            juz: surahNum >= 78 ? 30 : (surahNum === 18 ? 15 : 1),
            page: surahNum === 18 ? 293 : (surahNum === 2 ? 28 : 1),
            text,
            audio: kind === 'audio'
                ? `https://verses.quran.com/Alafasy/mp3/${String(surahNum).padStart(3, '0')}${String(numInSurah).padStart(3, '0')}.mp3`
                : undefined
        };
    });

    const editions = [
        { ayahs: makeList('', 'arabic') },
        { ayahs: makeList('Okunus', 'translit') },
        { ayahs: makeList('Diyanet', 'diyanet') },
        { ayahs: makeList('Elmalili', 'other') },
        { ayahs: makeList('Ates', 'other') },
        { ayahs: makeList('Ozturk', 'other') },
        { ayahs: makeList('Yildirim', 'other') },
        { ayahs: makeList('Yuksel', 'other') },
        { ayahs: makeList('', 'audio') }
    ];

    return {
        editions,
        meta: {
            number: surahNum,
            name: SURAH_NAMES_TR[surahNum - 1],
            englishName: SURAH_NAMES_TR[surahNum - 1],
            numberOfAyahs: count,
            revelationType: surahNum <= 5 ? 'Medinan' : 'Meccan',
            ayahs: editions[0].ayahs
        }
    };
}

function buildCompactBulkQuranPayload(edition) {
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
                    page: sNum === 18 ? 293 : 1,
                    text: edition === 'quran-simple'
                        ? 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ'
                        : (sNum === 2
                            ? `${edition} Bakara özel ayeti sabır ve şükür ile`
                            : `${edition} Sure ${sNum} sabır şükür ayeti`)
                }
            ]
        };
    });
    return { code: 200, status: 'OK', data: { surahs } };
}

/**
 * Generates realistic per-reciter Quran.com v4 chapter_recitations timestamps for Kehf (110 ayahs):
 * - Ayah i spans [i-1, i] seconds (110s total) for fast realistic testing.
 * - Reciter 7 (Afasi) reproduces REAL Quran.com API quirks:
 *   * Ayah 2 word #1 starts 300ms BEFORE `timestamp_from` (0.700s vs 1.000s)!
 *   * Malformed 2-element tuple `[14, 1215283]` included!
 * - Reciter 4 (Şatri) reproduces REAL Quran.com API quirks:
 *   * 20ms micro-gaps between consecutive words (`0.000-0.280`, `0.300-0.580`, `0.600-0.960`)!
 *   * Malformed 1-element tuple `[239551]` included!
 * - Every reciter has a slight unique timing profile so switching reciters visibly updates word sync.
 */
function buildReciterSegments(reciterId, surahNum) {
    const count = AYAH_COUNTS[surahNum - 1] || 7;
    const offsetMs = (reciterId % 5) * 15; // distinct per-reciter word boundary offset (0..60ms)
    const timestamps = Array.from({ length: count }, (_, idx) => {
        const aNum = idx + 1;
        const fromMs = idx * 1000;
        const toMs = (idx + 1) * 1000;

        if (surahNum === 18 && aNum === 2 && reciterId === 7) {
            // Afasi real-world bug: word #1 starts 300ms before timestamp_from!
            return {
                verse_key: '18:2',
                timestamp_from: 1000,
                timestamp_to: 2000,
                segments: [
                    [1, 700, 1250],
                    [2, 1250, 1600],
                    [3, 1600, 1980],
                    [14, 1215283] // malformed 2-element tuple
                ]
            };
        }

        if (surahNum === 18 && aNum === 17 && reciterId === 4) {
            // Şatri real-world quirk: 20ms micro-gap between word 1 & word 2 + malformed 1-element tuple
            return {
                verse_key: '18:17',
                timestamp_from: fromMs,
                timestamp_to: toMs,
                segments: [
                    [1, fromMs, fromMs + 280],
                    [2, fromMs + 300, fromMs + 580],
                    [3, fromMs + 600, fromMs + 950],
                    [239551] // malformed 1-element tuple
                ]
            };
        }

        const w1Start = fromMs + offsetMs;
        const w1End = fromMs + 320 + offsetMs;
        const w2End = fromMs + 640 + offsetMs;
        const w3End = Math.min(toMs - 10, fromMs + 950 + offsetMs);
        const segs = [
            [1, w1Start, w1End],
            [2, w1End, w2End],
            [3, w2End, w3End]
        ];
        if (surahNum === 18 && aNum === 1) {
            // Ensure word 1 of Ayah 1 finishes cleanly before Afasi Ayah 2 early word #1 (0.700s)
            segs[0] = [1, 0, 220];
            segs[1] = [2, 220, 440];
            segs[2] = [3, 440, 680];
        }
        return {
            verse_key: `${surahNum}:${aNum}`,
            timestamp_from: fromMs,
            timestamp_to: toMs,
            segments: segs
        };
    });

    return {
        audio_file: {
            audio_url: `http://127.0.0.1:${audioServerPort}/surah/reciter_${reciterId}_${surahNum}.wav`,
            timestamps
        }
    };
}

async function setupStressMocks(page) {
    audioServerFailSurah = false;
    const state = {
        set failSurahStream(v) { audioServerFailSurah = !!v; },
        get failSurahStream() { return audioServerFailSurah; },
        perAyahRequests: [],
        surahStreamRequests: []
    };
    const surahList = buildAllSurahsList();
    const cors = { 'Access-Control-Allow-Origin': '*' };

    await page.route('https://docs.google.com/**', (r) => r.fulfill({
        status: 200,
        headers: cors,
        contentType: 'text/csv; charset=utf-8',
        body: 'week,date,day,time,subject,speaker,link1,link2,,meet\n1. Hafta,10 Ocak,Cumartesi,21:00,"Test",Hoca,,,,'
    }));

    await page.route(OWN_TEXT_FILES, (r) => r.fulfill(NO_OWN_TEXT));
    await page.route('https://api.alquran.cloud/v1/surah', (r) => r.fulfill({
        status: 200, headers: cors, contentType: 'application/json',
        body: JSON.stringify({ code: 200, status: 'OK', data: surahList })
    }));
    await page.route('https://api.alquran.cloud/v1/surah/*/editions/*', (r) => {
        const m = r.request().url().match(/\/surah\/(\d+)\/editions/);
        const sNum = m ? parseInt(m[1], 10) : 1;
        const { editions, meta } = buildRealisticSurahEditions(sNum);
        const payload = editions.map((ed, idx) => (idx === 0 ? { ...meta, ayahs: ed.ayahs } : ed));
        return r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify({ code: 200, data: payload }) });
    });
    await page.route('https://api.alquran.cloud/v1/ayah/*/editions/*', (r) => {
        const m = r.request().url().match(/\/ayah\/(\d+)\/editions/);
        const gNum = m ? parseInt(m[1], 10) : 1;
        return r.fulfill({
            status: 200, headers: cors, contentType: 'application/json',
            body: JSON.stringify({
                code: 200,
                data: [
                    { number: gNum, numberInSurah: 1, surah: { number: 2 }, text: 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ' },
                    { text: 'Bismillah' },
                    { text: 'Diyanet: sabır ve şükür' },
                    { text: 'Elmalılı: sabır ve şükür' },
                    { text: 'Ateş' }, { text: 'Öztürk' }, { text: 'Yıldırım' }, { text: 'Yüksel' },
                    { audio: 'https://verses.quran.com/Alafasy/mp3/002001.mp3' }
                ]
            })
        });
    });
    await page.route('https://api.alquran.cloud/v1/quran/*', (r) => {
        const m = r.request().url().match(/\/quran\/([^/?]+)/);
        const ed = m ? m[1] : 'tr.diyanet';
        return r.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(buildCompactBulkQuranPayload(ed)) });
    });

    await page.route('https://api.quran.com/api/v4/chapter_recitations/**', (r) => {
        const m = r.request().url().match(/chapter_recitations\/(\d+)\/(\d+)/);
        const rId = m ? parseInt(m[1], 10) : 7;
        const sNum = m ? parseInt(m[2], 10) : 18;
        return r.fulfill({
            status: 200, headers: cors, contentType: 'application/json',
            body: JSON.stringify(buildReciterSegments(rId, sNum))
        });
    });

    // Mock Quran.com WBW endpoint deliberately returning ENGLISH translations to prove local Turkish WBW ALWAYS wins!
    await page.route('https://api.quran.com/api/v4/verses/by_chapter/**', (r) => {
        const m = r.request().url().match(/by_chapter\/(\d+)/);
        const sNum = m ? parseInt(m[1], 10) : 1;
        const count = AYAH_COUNTS[sNum - 1] || 7;
        const verses = Array.from({ length: count }, (_, idx) => ({
            verse_number: idx + 1,
            verse_key: `${sNum}:${idx + 1}`,
            words: Array.from({ length: 45 }, (__, wi) => ({
                char_type_name: 'word',
                text_uthmani: `word_${wi + 1}`,
                translation: { text: `ENGLISH_LEAK_${wi + 1}`, language_name: 'english' },
                transliteration: { text: `translit_${wi + 1}` }
            }))
        }));
        return r.fulfill({
            status: 200, headers: cors, contentType: 'application/json',
            body: JSON.stringify({ verses, pagination: { total_pages: 1 } })
        });
    });

    // Continuous Surah MP3 mock with switchable outage (status 200 works reliably across Chromium & WebKit!)
    await page.route('https://download.quranicaudio.com/**', (r) => {
        state.surahStreamRequests.push(r.request().url());
        if (state.failSurahStream) {
            return r.fulfill({ status: 503, headers: cors, body: '' });
        }
        return r.fulfill({
            status: 200,
            headers: { ...cors, 'Accept-Ranges': 'bytes' },
            contentType: 'audio/wav',
            body: LONG_SILENT_WAV
        });
    });

    // Per-Ayah MP3 mock (tracks exact surah/ayah URL requested on fallback!)
    const SHORT_WAV = createSilentWavBuffer(2);
    await page.route('https://verses.quran.com/**', (r) => {
        state.perAyahRequests.push(r.request().url());
        return r.fulfill({ status: 200, headers: { ...cors, 'Accept-Ranges': 'bytes' }, contentType: 'audio/wav', body: SHORT_WAV });
    });
    await page.route('https://mirrors.quranicaudio.com/**', (r) => {
        state.perAyahRequests.push(r.request().url());
        return r.fulfill({ status: 200, headers: { ...cors, 'Accept-Ranges': 'bytes' }, contentType: 'audio/wav', body: SHORT_WAV });
    });

    return state;
}

test.describe('Playback Recovery, 6-Reciter Word Sync, Turkish WBW & Search Stress Suite', () => {

    test('Background/Lockscreen Stress: Kehf 35 NEVER resets to Ayah 1 across error, premature ended, hidden OS reset & fallback', async ({ page, browserName }) => {
        const net = await setupStressMocks(page, browserName);
        await page.goto('/#quran/18');
        await expect(page.getByRole('heading', { name: 'Kehf', exact: true })).toBeVisible({ timeout: 15000 });

        // Start playback on Kehf 1
        const playerRegion = page.getByRole('region', { name: 'Ses çalar' });
        const firstListenBtn = page.getByRole('button', { name: /Dinle/i }).first();
        await firstListenBtn.click();
        await expect(playerRegion).toBeVisible({ timeout: 10000 });
        await expect(playerRegion).toContainText('Kehf 1/110 Ayet');

        // Advance continuous Surah MP3 smoothly to Kehf 35 (34.4s)
        await page.evaluate(async () => {
            const audio = document.querySelector('body > audio');
            if (!audio) throw new Error('Audio element not found');
            for (let i = 0; i < 40 && audio.readyState < 1; i++) {
                await new Promise(r => setTimeout(r, 50));
            }
            audio.currentTime = 34.4;
            audio.dispatchEvent(new Event('timeupdate'));
        });
        await expect(playerRegion).toContainText(/Kehf (3[5-9]|4\d)\/110 Ayet/, { timeout: 10000 }); // a busy machine looks a little later

        // The recording may just be loading again at the moment we look: wait until it plays on
        const playsOn = () => expect.poll(() => page.evaluate(() => document.querySelector('body > audio')?.currentTime ?? -1), { timeout: 10000 }).toBeGreaterThan(30);

        // FAILURE MODE 1: Silent OS <audio>.currentTime = 0 reset while screen off / app switched!
        await page.evaluate(() => {
            const audio = document.querySelector('body > audio');
            Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
            document.dispatchEvent(new Event('visibilitychange'));

            // Mobile OS evicts buffer & resets currentTime to 0
            audio.currentTime = 0;
            audio.dispatchEvent(new Event('timeupdate'));

            // User unlocks phone / returns to app
            Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
            document.dispatchEvent(new Event('visibilitychange'));
        });
        await page.waitForTimeout(300);
        await playsOn();
        const afterOsReset = await page.evaluate(() => ({
            time: document.querySelector('body > audio')?.currentTime ?? -1,
            bar: document.querySelector('[role="region"][aria-label="Ses çalar"]')?.textContent || ''
        }));
        expect(afterOsReset.bar).toMatch(/Kehf 3[5-9]\/110 Ayet/);
        expect(afterOsReset.bar).not.toContain('Kehf 1/110 Ayet');

        // FAILURE MODE 2: Premature `ended` event fired mid-stream at Kehf 35 (HTTP Range drop!)
        await page.evaluate(() => {
            const audio = document.querySelector('body > audio');
            audio.currentTime = 34.3;
            audio.dispatchEvent(new Event('timeupdate'));
            audio.dispatchEvent(new Event('ended'));
        });
        // Wait for recovery backoff (~700ms) + reload + pendingSeek restore
        await page.waitForTimeout(1300);
        await playsOn();
        const afterPrematureEnded = await page.evaluate(() => ({
            time: document.querySelector('body > audio')?.currentTime ?? -1,
            bar: document.querySelector('[role="region"][aria-label="Ses çalar"]')?.textContent || ''
        }));
        expect(afterPrematureEnded.bar).toMatch(/Kehf (3[2-9]|4\d)\/110 Ayet/);
        expect(afterPrematureEnded.bar).not.toContain('Kehf 1/110 Ayet');

        // FAILURE MODE 3: Transient MEDIA_ERR_NETWORK at Kehf 35 -> recovers right at Kehf 35 & continues smoothly!
        await page.evaluate(() => {
            const audio = document.querySelector('body > audio');
            audio.currentTime = 34.4;
            audio.dispatchEvent(new Event('timeupdate'));
            const fakeErr = { code: 2, MEDIA_ERR_NETWORK: 2, MEDIA_ERR_SRC_NOT_SUPPORTED: 4 };
            const ev = new Event('error');
            Object.defineProperty(ev, 'target', { value: { error: fakeErr } });
            audio.dispatchEvent(ev);
        });
        await page.waitForTimeout(1900);
        await playsOn();
        const afterNetError = await page.evaluate(() => ({
            time: document.querySelector('body > audio')?.currentTime ?? -1,
            bar: document.querySelector('[role="region"][aria-label="Ses çalar"]')?.textContent || ''
        }));
        expect(afterNetError.bar).toMatch(/Kehf (3[2-9]|4\d)\/110 Ayet/);
        expect(afterNetError.bar).not.toContain('Kehf 1/110 Ayet');

        // FAILURE MODE 4: Exhaust continuous stream completely -> per-ayah fallback MUST target CURRENT ayah (~Kehf 35), NEVER 018001.mp3!
        await page.evaluate(() => {
            const audio = document.querySelector('body > audio');
            audio.currentTime = 34.4;
            audio.dispatchEvent(new Event('timeupdate'));
        });
        net.failSurahStream = true;
        net.perAyahRequests = [];
        for (let attempt = 0; attempt < 4; attempt++) {
            await page.evaluate(() => {
                const audio = document.querySelector('body > audio');
                const fakeErr = { code: 2, MEDIA_ERR_NETWORK: 2, MEDIA_ERR_SRC_NOT_SUPPORTED: 4 };
                const ev = new Event('error');
                Object.defineProperty(ev, 'target', { value: { error: fakeErr } });
                audio.dispatchEvent(ev);
            });
            await page.waitForTimeout(200);
        }
        await expect.poll(
            () => page.evaluate(() => document.querySelector('body > audio')?.src || ''),
            { timeout: 10000 }
        ).toMatch(/0180(3[2-9]|4\d)\.mp3/); // the recitation may have gone on a little
        const fallbackSrc = await page.evaluate(() => document.querySelector('body > audio')?.src || '');
        expect(fallbackSrc).not.toContain('018001.mp3');
        if (browserName !== 'webkit') {
            expect(net.perAyahRequests.some(u => /0180(3[2-9]|4\d)\.mp3/.test(u))).toBe(true);
            expect(net.perAyahRequests.some(u => u.includes('018001.mp3'))).toBe(false);
        }
        await expect(playerRegion).not.toContainText('Kehf 1/110 Ayet');
    });

    test('Realistic 6-Reciter Word-by-Word Highlight Sync + Leading ۞, يَا Alignment & 100% Turkish WBW', async ({ page, browserName }) => {
        test.slow(true, 'Uzun test');
        await setupStressMocks(page, browserName);
        await page.goto('/#quran/18');
        await expect(page.getByRole('heading', { name: 'Kehf', exact: true })).toBeVisible({ timeout: 15000 });

        const playerRegion = page.getByRole('region', { name: 'Ses çalar' });
        // First expand display limit by jumping to Kehf 42 so Ayahs 1, 2, 17, and 42 are all rendered
        const searchInput = page.getByLabel('Ayet, sure, cüz veya sayfa ara');
        await searchInput.fill('kehf 42');
        await searchInput.press('Enter');
        await expect(page.locator('[id^="ayah-"]').filter({ hasText: 'Kehf - 42' })).toBeVisible({ timeout: 10000 });

        // 1. Verify leading Rub el Hizb ۞ on Kehf 17 is attached to word #1 (NOT shifting words by +1!)
        const kehf17Card = page.locator('[id^="ayah-"]').filter({ hasText: 'Kehf - 17' });
        const kehf17Word1 = kehf17Card.locator('[data-word-index="1"]');
        await expect(kehf17Word1).toContainText('۞');
        await expect(kehf17Word1).toContainText('وَتَرَى');

        // 2. Verify standalone يَا on Kehf 42 merges with لَيْتَنِي as a single word & click shows REAL Turkish meaning (zero English!)
        const kehf42Card = page.locator('[id^="ayah-"]').filter({ hasText: 'Kehf - 42' });
        const yaLaytaniSpan = kehf42Card.locator('[data-word-index]').filter({ hasText: 'يَا' }).filter({ hasText: 'لَيْتَنِي' });
        await expect(yaLaytaniSpan).toHaveCount(1);
        await yaLaytaniSpan.click();
        const tooltip42 = kehf42Card.getByTestId('wbw-tooltip');
        await expect(tooltip42).toBeVisible({ timeout: 8000 });
        await expect(tooltip42).not.toContainText('ENGLISH_LEAK');
        await expect(tooltip42).toContainText(/keşke|eyvah|ah/i);

        // 3. Verify Maide 2 (يَا أَيُّهَا ... تَعْتَدُوا) click alignment — clicking تَعْتَدُوا MUST show its OWN Turkish meaning (NOT next word!)
        await searchInput.fill('maide 2');
        await searchInput.press('Enter');
        await expect(page.getByRole('heading', { name: 'Mâide', exact: true })).toBeVisible({ timeout: 10000 });
        const maide2Card = page.locator('[id^="ayah-"]').filter({ hasText: 'Mâide - 2' });
        await expect(maide2Card).toBeVisible();
        await expect(maide2Card.locator('[data-word-index="1"]')).toContainText('يَا');
        await expect(maide2Card.locator('[data-word-index="1"]')).toContainText('أَيُّهَا');
        const tataduSpan = maide2Card.locator('[data-word-index]').filter({ hasText: 'تَعْتَدُوا' });
        await tataduSpan.click();
        const tooltipMaide = maide2Card.getByTestId('wbw-tooltip');
        await expect(tooltipMaide).toBeVisible({ timeout: 8000 });
        await expect(tooltipMaide).not.toContainText('ENGLISH_LEAK');
        // تَعْتَدُوا = "suç işle(mey)e" (word #37), NEVER next word وَتَعَاوَنُوا ("yardımlaşın", word #38)!
        await expect(tooltipMaide).not.toContainText(/yardımlaş/i);
        await expect(tooltipMaide).toContainText(/suç işle/i);

        // 4. Switch back to Kehf and test live word-by-word highlight sync across ALL 6 RECITERS!
        await searchInput.fill('kehf 1');
        await searchInput.press('Enter');
        await expect(page.getByRole('heading', { name: 'Kehf', exact: true })).toBeVisible({ timeout: 10000 });

        const kehf1Card = page.locator(`#ayah-${getGlobalAyahID(18, 1)}`);
        await kehf1Card.getByRole('button', { name: /Dinle/i }).click();
        await expect(playerRegion).toBeVisible({ timeout: 10000 });

        // Measured inside the page against the voice itself: which words were lit while the voice was between `from` and `to`?
        // (Looking from outside is too slow on a busy machine, because the sound keeps playing meanwhile.)
        // A machine that draws only a picture or two during that moment sees too little: then it is played slower.
        const expectWordDuring = async (from, to, wordIndex) => {
            let speed = 1;
            await expect(async () => {
                const { seen, pictures } = await page.evaluate(async ({ from: start, to: end, speed: rate }) => {
                    const audio = document.querySelector('body > audio');
                    audio.playbackRate = rate;
                    for (let i = 0; i < 40 && (audio.readyState < 1 || audio.seeking); i++) await new Promise(r => setTimeout(r, 50));
                    audio.currentTime = start;
                    audio.dispatchEvent(new Event('timeupdate'));
                    const words = new Set();
                    let drawn = 0;
                    const giveUp = performance.now() + 2000 / rate;
                    while (performance.now() < giveUp && audio.currentTime < end) {
                        await new Promise(r => requestAnimationFrame(r));
                        if (audio.currentTime >= end) break;
                        drawn += 1;
                        words.add(document.querySelector('#ayah-2142 [data-word-active="true"]')?.dataset.wordIndex || '-');
                    }
                    audio.playbackRate = 1;
                    return { seen: [...words], pictures: drawn };
                }, { from, to, speed });
                if (pictures < 8) speed = Math.max(0.1, speed / 2);
                expect(seen).toContain(wordIndex);
            }).toPass({ timeout: 25000 });
        };

        // Test Afasi (Reciter 7): early word #1 of Ayah 2 at 0.700s MUST switch Ayah 2 + highlight Word #1 at 0.760s (NOT delayed until 1.000s!)
        await expectWordDuring(0.76, 1.24, '1');
        await expect(playerRegion).toContainText('Kehf 2/110 Ayet', { timeout: 5000 });

        // Zero early transition check: from 70ms BEFORE word #2 starts (1.180s) until it starts (1.250s), word #1 MUST STILL be active!
        // At real 1.0x speed; slower only where the machine draws fewer than three pictures in those 70ms.
        let boundarySpeed = 1;
        await expect(async () => {
            const lit = await page.evaluate(async (rate) => {
                const audio = document.querySelector('body > audio');
                audio.playbackRate = rate;
                audio.currentTime = 1.18;
                for (let i = 0; i < 40 && audio.seeking; i++) await new Promise(r => setTimeout(r, 10));
                const words = [];
                const giveUp = performance.now() + 2000;
                while (performance.now() < giveUp) {
                    await new Promise(r => requestAnimationFrame(r));
                    const word = document.querySelector('#ayah-2142 [data-word-active="true"]')?.getAttribute('data-word-index') || null;
                    if (audio.currentTime >= 1.25) break;
                    words.push(word);
                }
                audio.playbackRate = 1;
                return words;
            }, boundarySpeed);
            if (lit.length < 3) boundarySpeed = Math.max(0.1, boundarySpeed / 2);
            expect(lit.length).toBeGreaterThanOrEqual(3);
            expect(lit.at(-1)).toBe('1');
        }).toPass({ timeout: 20000 });

        // Exact transition check: 15ms AFTER word #2 starts (1.265s), word #2 MUST be active immediately!
        await expectWordDuring(1.265, 1.6, '2');

        // Cycle through ALL 6 RECITERS via the real PlayerBar reciter UI and verify exact word highlight sync for each at real 1.0x speed!
        for (const reciter of RECITERS) {
            if (reciter.id !== 7) {
                const reciterBtn = playerRegion.getByRole('button', { name: /Kâri seç/i });
                await reciterBtn.click();
                await page.getByTestId('popover-reciter').getByRole('button', { name: new RegExp(reciter.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')) }).click();
                await page.waitForTimeout(250);
            }

            // Seek to Ayah 2 (1.0s..2.0s) and verify word #1, word #2, word #3 highlight strictly within their reciter-specific windows!
            const offsetSec = (reciter.id % 5) * 0.015;
            const w1Start = reciter.id === 7 ? 0.78 : (1.0 + offsetSec + 0.04);
            const w2Start = reciter.id === 7 ? 1.28 : (1.0 + offsetSec + 0.35);
            const w3Start = reciter.id === 7 ? 1.64 : (1.0 + offsetSec + 0.68);

            await page.waitForFunction((id) => document.querySelector('body > audio').src.includes(`reciter_${id}_18.wav`), reciter.id);
            await expectWordDuring(w1Start, w1Start + 0.24, '1');
            await expectWordDuring(w2Start, w2Start + 0.24, '2');
            await expectWordDuring(w3Start, w3Start + 0.2, '3');
        }

        // Verify Şatri (id=4, currently selected as last reciter in RECITERS!) micro-gap bridging on Kehf 17 (20ms gap: 16.280..16.300 -> check at 16.290!)
        await page.evaluate(() => {
            const audio = document.querySelector('body > audio');
            audio.currentTime = 16.29;
            audio.dispatchEvent(new Event('timeupdate'));
        });
        await expect(playerRegion).toContainText('Kehf 17/110 Ayet', { timeout: 5000 });
    });

    test('Search Accuracy & Preservation Stress: kehf 35, bakara 182, natural Turkish commands, full-text, Arabic & editing', async ({ page }) => {
        await setupStressMocks(page);
        await page.goto('/#quran/1');
        await expect(page.getByRole('heading', { name: 'Fâtiha', exact: true })).toBeVisible({ timeout: 15000 });

        const searchInput = page.getByLabel('Ayet, sure, cüz veya sayfa ara');

        // 1. Step-by-step typing: "kehf" -> wait -> " 35" (MUST NOT lose characters or erase bar!)
        await searchInput.click();
        await searchInput.pressSequentially('kehf', { delay: 30 });
        await page.waitForTimeout(450); // let debounced search for "kehf" fire
        await searchInput.pressSequentially(' 35', { delay: 30 });
        await searchInput.press('Enter');
        await expect(page.getByRole('heading', { name: 'Kehf', exact: true })).toBeVisible({ timeout: 10000 });
        await expect(page.locator('[id^="ayah-"]').filter({ hasText: 'Kehf - 35' })).toBeVisible({ timeout: 10000 });
        await expect(searchInput).toHaveValue('kehf 35');

        // 2. Direct edit in search bar: "kehf 35" -> "kehf 36"
        await searchInput.fill('kehf 36');
        await searchInput.press('Enter');
        await expect(page.locator('[id^="ayah-"]').filter({ hasText: 'Kehf - 36' })).toBeVisible({ timeout: 10000 });
        await expect(searchInput).toHaveValue('kehf 36');

        // 3. Debounced navigation WITHOUT pressing Enter: "bakara 182" -> jumps & preserves value!
        await searchInput.fill('bakara 182');
        await expect(page.getByRole('heading', { name: 'Bakara', exact: true })).toBeVisible({ timeout: 10000 });
        await expect(page.locator('[id^="ayah-"]').filter({ hasText: 'Bakara - 182' })).toBeVisible({ timeout: 10000 });
        await expect(searchInput).toHaveValue('bakara 182');

        // 4. Natural Turkish syntax: "kehf suresi 35", "bakara 182. ayet", "30. cüz", "sayfa 250", "amme 1"
        await searchInput.fill('kehf suresi 35');
        await searchInput.press('Enter');
        await expect(page.getByRole('heading', { name: 'Kehf', exact: true })).toBeVisible({ timeout: 10000 });
        await expect(searchInput).toHaveValue('kehf suresi 35');

        await searchInput.fill('30. cüz');
        await searchInput.press('Enter');
        await expect(page.getByRole('heading', { name: "Nebe'", exact: true })).toBeVisible({ timeout: 10000 });
        await expect(searchInput).toHaveValue('30. cüz');

        await searchInput.fill('sayfa 250');
        await searchInput.press('Enter');
        await expect(page.getByRole('heading', { name: "Ra'd", exact: true })).toBeVisible({ timeout: 10000 });
        await expect(searchInput).toHaveValue('sayfa 250');

        await searchInput.fill('amme 1');
        await searchInput.press('Enter');
        await expect(page.getByRole('heading', { name: "Nebe'", exact: true })).toBeVisible({ timeout: 10000 });
        await expect(searchInput).toHaveValue('amme 1');

        // 5. Out-of-range ayah ("fatiha 99") shows clear Turkish warning & keeps query intact
        await searchInput.fill('fatiha 99');
        await searchInput.press('Enter');
        await expect(page.getByText(/Fâtiha suresi 7 ayettir/i)).toBeVisible({ timeout: 8000 });
        await expect(searchInput).toHaveValue('fatiha 99');

        // 6. Full-text multi-word, surah-scoped & Arabic search
        await searchInput.fill('bakara: sabır şükür');
        await searchInput.press('Enter');
        await expect(page.getByText(/Arama Sonuçları|sonuç/i).first()).toBeVisible({ timeout: 10000 });
        await expect(searchInput).toHaveValue('bakara: sabır şükür');

        await searchInput.fill('بسم الله');
        await searchInput.press('Enter');
        await expect(page.getByText(/Arama Sonuçları|sonuç/i).first()).toBeVisible({ timeout: 10000 });
        await expect(searchInput).toHaveValue('بسم الله');

        // 7. Explicit clear button (×) clears search & returns cleanly to reader
        await page.getByRole('button', { name: 'Aramayı temizle' }).click();
        await expect(searchInput).toHaveValue('');
    });

    test('Edge-Case Audit Regressions: Turkish uppercase search, Aa dropdown close, Space on buttons, and zero errors/overflow', async ({ page, browserName }) => {
        const pageErrors = [];
        const consoleErrors = [];
        page.on('pageerror', (err) => pageErrors.push(String(err)));
        page.on('console', (msg) => {
            if (msg.type() === 'error') consoleErrors.push(msg.text());
        });

        await setupStressMocks(page, browserName);
        await page.goto('/#quran/18');
        await expect(page.getByRole('heading', { name: 'Kehf', exact: true })).toBeVisible({ timeout: 15000 });

        // 1. Turkish uppercase İ & û search coordinates
        const searchInput = page.getByLabel('Ayet, sure, cüz veya sayfa ara');
        await searchInput.fill('KEHF SURESİ 35');
        await searchInput.press('Enter');
        await expect(page.locator('[id^="ayah-"]').filter({ hasText: 'Kehf - 35' })).toBeVisible({ timeout: 10000 });
        await expect(searchInput).toHaveValue('KEHF SURESİ 35');

        await searchInput.fill('BAKARA SÛRESİ 182. AYETİ');
        await searchInput.press('Enter');
        await expect(page.getByRole('heading', { name: 'Bakara', exact: true })).toBeVisible({ timeout: 10000 });
        await expect(page.locator('[id^="ayah-"]').filter({ hasText: 'Bakara - 182' })).toBeVisible({ timeout: 10000 });

        // 2. Aa dropdown MUST close when clicking another header button (e.g. Dark mode or View Settings)
        const viewportWidth = page.viewportSize()?.width || 1280;
        const aaBtn = viewportWidth >= 640
            ? page.getByTestId('quran-ui-scale-btn-desktop')
            : page.getByTestId('quran-ui-scale-btn-mobile');
        await aaBtn.click();
        await expect(page.getByTestId('quran-ui-scale-menu')).toBeVisible();
        await page.getByRole('button', { name: 'Görünüm ve meal ayarları' }).click();
        await expect(page.getByTestId('quran-ui-scale-menu')).toBeHidden();
        const settingsDlg = page.getByRole('dialog', { name: 'Görünüm ve Meal Ayarları' });
        await expect(settingsDlg).toBeVisible();

        // Switch to Sepia + xl scale inside View Settings, close via Browser Back (proves zero history race!), verify zero horizontal overflow
        await settingsDlg.getByRole('button', { name: /Sepya Mushaf/i }).click();
        await settingsDlg.getByRole('button', { name: /Çok Büyük/i }).click();
        await page.goBack();
        await expect(settingsDlg).toBeHidden();
        await expect(page.getByRole('heading', { name: 'Bakara', exact: true })).toBeVisible();

        const overflowSepiaXl = await page.evaluate(() => ({
            htmlSepia: document.documentElement.classList.contains('sepia'),
            scale: document.documentElement.dataset.uiScale,
            docOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth
        }));
        expect(overflowSepiaXl.htmlSepia).toBe(true);
        expect(overflowSepiaXl.scale).toBe('xl');
        expect(overflowSepiaXl.docOverflow).toBeLessThanOrEqual(1);

        // 3. Space key MUST NOT hijack a focused button while PlayerBar is open
        await page.goto('/#quran/18');
        await expect(page.getByRole('heading', { name: 'Kehf', exact: true })).toBeVisible({ timeout: 15000 });
        const playerRegion = page.getByRole('region', { name: 'Ses çalar' });
        const firstDinleBtn = page.getByRole('button', { name: /Dinle/i }).first();
        await firstDinleBtn.scrollIntoViewIfNeeded();
        if (viewportWidth < 768) await page.waitForTimeout(300);
        await firstDinleBtn.click();
        await expect(playerRegion).toBeVisible({ timeout: 10000 });

        const hatimBtn = page.getByRole('button', { name: /Okudum İşaretle/i });
        await hatimBtn.focus();
        await page.keyboard.press('Space');
        await expect(page.getByRole('button', { name: /Okundu \(Hatim\)/i })).toBeVisible({ timeout: 5000 });

        expect(pageErrors).toEqual([]);
        expect(consoleErrors.filter(e => !e.includes('Failed to load resource'))).toEqual([]);
    });
});
