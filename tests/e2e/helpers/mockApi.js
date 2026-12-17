/**
 * Fake servers for the regression tests. The returned `net` object can be changed while a test runs:
 *   net.delay.surah = 2000      -> answers arrive late
 *   net.fail.timestamps = true  -> requests fail
 *   net.ownText = (path) => {} -> our own site has the texts (public/data/kuran, public/data/yazi)
 *   net.requests                -> every external address (and own text file) that was asked for
 */
import { AYAH_COUNTS, SURAH_NAMES_TR } from '../../../src/lib/surahParser.js';

const CORS = { 'Access-Control-Allow-Origin': '*', 'Accept-Ranges': 'bytes' };
const FIELDS = ['Arapça', 'Okunuş', 'Diyanet sabır', 'Elmalı', 'Ateş', 'Öztürk', 'Yıldırım', 'Yüksel'];
export const OWN_TEXT_FILES = /\/data\/(kuran|yazi)\//;
// What `vite preview` answers for a file that does not exist
export const NO_OWN_TEXT = { status: 200, contentType: 'text/html', body: '<!DOCTYPE html>' };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
export const globalAyah = (surah, ayah) => AYAH_COUNTS.slice(0, surah - 1).reduce((a, b) => a + b, 0) + ayah;

function silentWav(seconds) {
    const rate = 8000;
    const samples = rate * seconds;
    const b = Buffer.alloc(44 + samples, 128);
    b.write('RIFF', 0); b.writeUInt32LE(36 + samples, 4); b.write('WAVEfmt ', 8);
    b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
    b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate, 28); b.writeUInt16LE(1, 32); b.writeUInt16LE(8, 34);
    b.write('data', 36); b.writeUInt32LE(samples, 40);
    return b;
}

function editionsOf(surah) {
    const list = (make) => Array.from({ length: AYAH_COUNTS[surah - 1] }, (_, i) => ({
        number: globalAyah(surah, i + 1), numberInSurah: i + 1, juz: 1, page: Math.min(604, surah * 5), ...make(i + 1)
    }));
    const texts = FIELDS.map(name => ({
        number: surah, name: SURAH_NAMES_TR[surah - 1], ayahs: list(a => ({ text: `${name} S${surah}A${a}` }))
    }));
    return [...texts, { number: surah, ayahs: list(() => ({ text: '', audio: 'x' })) }];
}

export async function mockApi(context, { surahSeconds = 60, ayahSeconds = 3 } = {}) {
    const net = { delay: {}, fail: {}, requests: [], tajweedText: null, ownText: null };
    const json = (route, body, status = 200) => route.fulfill({
        status, headers: CORS, contentType: 'application/json', body: JSON.stringify(body)
    }).catch(() => {}); // the page may have cancelled the request meanwhile
    const pause = async (kind) => { if (net.delay[kind]) await sleep(net.delay[kind]); };

    await context.route(/^https:\/\//, async (route) => {
        const url = route.request().url();
        net.requests.push(url);
        let m;
        if (url.includes('api.alquran.cloud')) {
            if (url.endsWith('/v1/surah')) {
                await pause('surahList');
                return json(route, { data: [] });
            }
            if ((m = url.match(/\/surah\/(\d+)\/editions\//))) {
                await pause('surah');
                if (net.fail.surah) return json(route, {}, 500);
                return json(route, { data: editionsOf(Number(m[1])) });
            }
            if ((m = url.match(/\/surah\/(\d+)\/quran-tajweed/))) {
                const ayahs = editionsOf(Number(m[1]))[0].ayahs.map(a => ({ ...a, text: net.tajweedText || a.text }));
                return json(route, { data: { ayahs } });
            }
            if ((m = url.match(/\/ayah\/(\d+)(?::(\d+))?\/editions\//))) {
                let surah = Number(m[1]);
                let ayah = Number(m[2]);
                if (!m[2]) { // global verse number
                    ayah = surah;
                    surah = 1;
                    while (ayah > AYAH_COUNTS[surah - 1]) { ayah -= AYAH_COUNTS[surah - 1]; surah++; }
                }
                return json(route, { data: editionsOf(surah).map(e => ({ ...e.ayahs[ayah - 1], surah: { number: surah } })) });
            }
            if (/\/v1\/quran\//.test(url)) {
                await pause('bulk');
                return json(route, { data: { surahs: SURAH_NAMES_TR.map((name, i) => ({ number: i + 1, name, ayahs: editionsOf(i + 1)[2].ayahs })) } });
            }
            return json(route, { data: {} });
        }
        if ((m = url.match(/chapter_recitations\/\d+\/(\d+)/))) {
            await pause('timestamps');
            if (net.fail.timestamps) return json(route, {}, 404);
            const surah = Number(m[1]);
            const count = AYAH_COUNTS[surah - 1];
            const step = Math.floor((surahSeconds * 1000) / count);
            return json(route, { audio_file: {
                audio_url: `https://download.quranicaudio.com/qdc/mock/${surah}.mp3`,
                timestamps: Array.from({ length: count }, (_, i) => ({
                    verse_key: `${surah}:${i + 1}`, timestamp_from: i * step, timestamp_to: (i + 1) * step, segments: [[1, i * step, (i + 1) * step]]
                }))
            } });
        }
        if (url.includes('/verses/by_chapter/')) return json(route, { verses: [], pagination: {} });
        if (/\.mp3/.test(url)) {
            return route.fulfill({
                status: 200, headers: CORS, contentType: 'audio/wav',
                body: silentWav(/download\./.test(url) ? surahSeconds : ayahSeconds)
            }).catch(() => {});
        }
        return route.abort().catch(() => {});
    });

    // Our own copy of the texts: "not on this server", unless a test fills net.ownText
    await context.route(OWN_TEXT_FILES, async (route) => {
        const path = new URL(route.request().url()).pathname;
        net.requests.push(path);
        await pause('ownText');
        const body = net.ownText?.(path);
        return body ? json(route, body) : route.fulfill(NO_OWN_TEXT).catch(() => {});
    });

    // Verse commentary files are served by the app itself
    await context.route(/\/data\/tafsir\/diyanet\/\d+\.json/, (route) => {
        const surah = Number(route.request().url().match(/(\d+)\.json/)[1]);
        const body = Object.fromEntries(Array.from({ length: AYAH_COUNTS[surah - 1] }, (_, i) => [i + 1, `<p>Tefsir ${surah}:${i + 1}</p>`]));
        if (surah === 2) body[123] = '\\N'; // like the real file
        return json(route, body);
    });
    return net;
}
