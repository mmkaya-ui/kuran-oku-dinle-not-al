/**
 * Where the Qur'an text and the translations come from.
 *   1. our own site: ./data/kuran, ./data/yazi (made and verified by scripts/veri-indir.mjs)
 *   2. api.alquran.cloud, only when our own copy is missing or cannot be reached
 * Both ways give exactly the same verse objects, so the rest of the app never notices the difference.
 * (Recitations and word timings stay at Quran.com: its terms do not allow copies on other servers.)
 */
import {
    API_BASE,
    ARABIC_SCRIPTS,
    AYAH_COUNTS,
    BULK_TIMEOUT_MS,
    EDITIONS,
    EDITIONS_PARAM,
    JUZ_DATA,
    TEXT_FIELDS,
    buildAyahFromEditions,
    buildSurahCatalog,
    combineAyahEditions,
    fetchJsonWithRetry,
    getSurahNameTR,
    isCompleteBulkEdition,
    isCompleteSurah
} from './constants.js';
import { reportError } from '../lib/errorReport.js';
import { pageOfGlobalAyah } from './mushafPages.js';

const DATA_VERSION = 1; // raise when scripts/veri-indir.mjs changes the files, so browsers fetch them again
const SURAH_TIMEOUT_MS = 45000;

const FIRST_GLOBAL = AYAH_COUNTS.reduce((list, count) => { list.push(list[list.length - 1] + count); return list; }, [0]);
const JUZ_STARTS = JUZ_DATA.map(j => FIRST_GLOBAL[j.surah - 1] + j.ayah);
const juzOfGlobalAyah = (n) => JUZ_STARTS.filter(start => start <= n).length;

// Kinds of files that are not on this server: after the first "not found" we stop asking for them
const notOnServer = new Set();
export const resetLocalTextState = () => notOnServer.clear();

async function loadOwnFile(kind, path, { signal, timeoutMs, validate }) {
    if (notOnServer.has(kind)) return null;
    try {
        return await fetchJsonWithRetry(`./data/${path}?v=${DATA_VERSION}`, { signal, timeoutMs, validate, retries: 2, delayMs: 300 });
    } catch (err) {
        if (err?.name === 'AbortError') throw err;
        if (err?.status === 404 || err?.name === 'NotJsonError') {
            if (!notOnServer.has(kind)) reportError('veri', `Kendi metin dosyamız sitede yok: ${path}`);
            notOnServer.add(kind);
        }
        return null;
    }
}

const hasAllTexts = (file, surahNumber) => Number(file?.s) === Number(surahNumber)
    && TEXT_FIELDS.every(field => Array.isArray(file.t?.[field])
        && file.t[field].length === AYAH_COUNTS[surahNumber - 1]
        && file.t[field].every(text => typeof text === 'string' && text.length > 0));

/** Our compact file -> the same verse objects that the API answer gives. */
export function expandSurahFile(file) {
    const surahNumber = Number(file.s);
    const surahName = getSurahNameTR(surahNumber);
    return Array.from({ length: AYAH_COUNTS[surahNumber - 1] }, (_, i) => {
        const number = FIRST_GLOBAL[surahNumber - 1] + i + 1;
        const ayah = {
            number,
            numberInSurah: i + 1,
            juz: juzOfGlobalAyah(number),
            page: pageOfGlobalAyah(number),
            surahName,
            surahNumber
        };
        TEXT_FIELDS.forEach((field) => { ayah[field] = file.t[field][i]; });
        ayah.audio = `https://cdn.islamic.network/quran/audio/128/ar.alafasy/${number}.mp3`;
        return ayah;
    });
}

const surahMeta = (surahNumber) => {
    const { number, name, englishName, numberOfAyahs, revelationType } = buildSurahCatalog()[surahNumber - 1];
    return { number, name, englishName, numberOfAyahs, revelationType };
};

/** One whole surah: Arabic, Latin reading and six translations. */
export async function fetchSurahText(surahNumber, { signal, timeoutMs = SURAH_TIMEOUT_MS } = {}) {
    const sNum = Number(surahNumber);
    const own = await loadOwnFile('kuran', `kuran/${sNum}.json`, { signal, timeoutMs, validate: f => hasAllTexts(f, sNum) });
    if (own) return { meta: surahMeta(sNum), ayahs: expandSurahFile(own) };

    const data = await fetchJsonWithRetry(`${API_BASE}/surah/${sNum}/editions/${EDITIONS_PARAM}`, {
        signal,
        timeoutMs,
        validate: (d) => isCompleteSurah(d?.data?.[0]?.ayahs, sNum)
    });
    const { ayahs: firstAyahs, edition: _edition, ...meta } = data.data[0];
    return { meta, ayahs: combineAyahEditions(firstAyahs, data.data, sNum) };
}

// Ten search results from one surah ask for its file once, not ten times
const surahFilesOnTheWay = new Map();
function loadOwnSurahShared(sNum) {
    if (!surahFilesOnTheWay.has(sNum)) {
        surahFilesOnTheWay.set(sNum, loadOwnFile('kuran', `kuran/${sNum}.json`, { timeoutMs: 20000, validate: f => hasAllTexts(f, sNum) })
            .then(own => (own ? { meta: surahMeta(sNum), ayahs: expandSurahFile(own) } : null))
            .finally(() => surahFilesOnTheWay.delete(sNum)));
    }
    return surahFilesOnTheWay.get(sNum);
}

/** One verse (search results, lists, the next verse to play). `onSurah` gets the whole surah when it came along. */
export async function fetchVerseText(surahNumber, ayahNumber, { signal, onSurah } = {}) {
    const sNum = Number(surahNumber);
    const aNum = Number(ayahNumber);
    const own = await loadOwnSurahShared(sNum);
    if (own) {
        onSurah?.(own);
        return own.ayahs[aNum - 1] || null;
    }
    const data = await fetchJsonWithRetry(`${API_BASE}/ayah/${sNum}:${aNum}/editions/${EDITIONS_PARAM}`, {
        signal,
        validate: (d) => !!buildAyahFromEditions(d?.data, sNum)
    });
    return buildAyahFromEditions(data.data, sNum);
}

/** The whole Qur'an in one file of our own: [{ meta, ayahs }] for the 114 surahs, or null when we do not have it. */
export async function fetchOwnFullText({ signal } = {}) {
    const own = await loadOwnFile('tam', 'kuran/tam.json', {
        signal,
        timeoutMs: BULK_TIMEOUT_MS,
        validate: (f) => Array.isArray(f?.sureler) && f.sureler.length === 114 && f.sureler.every((s, i) => hasAllTexts(s, i + 1))
    });
    return own ? own.sureler.map(file => ({ meta: surahMeta(file.s), ayahs: expandSurahFile(file) })) : null;
}

const mapOfTexts = (texts) => Object.fromEntries(texts.map((text, i) => [i + 1, text]));

async function fetchOwnScript(sNum, scriptId, signal) {
    const own = await loadOwnFile('yazi', `yazi/${scriptId}/${sNum}.json`, {
        signal,
        timeoutMs: SURAH_TIMEOUT_MS,
        validate: (f) => Array.isArray(f?.a) && f.a.length === AYAH_COUNTS[sNum - 1] && f.a.every(Boolean)
    });
    return own ? mapOfTexts(own.a) : null;
}

/** Uthmani or coloured Tajweed text of one surah: { 1: "...", 2: "..." }. */
export async function fetchScriptText(surahNumber, scriptId, { signal } = {}) {
    const sNum = Number(surahNumber);
    const script = ARABIC_SCRIPTS.find(s => s.id === scriptId);
    if (!script?.edition) throw new Error(`Bilinmeyen hat: ${scriptId}`);
    const own = await fetchOwnScript(sNum, scriptId, signal);
    if (own) return own;
    const data = await fetchJsonWithRetry(`${API_BASE}/surah/${sNum}/${script.edition}`, {
        signal,
        validate: (d) => isCompleteSurah(d?.data?.ayahs, sNum)
    });
    return mapOfTexts(data.data.ayahs.map(a => a.text));
}

/** Hands all 114 surahs of one script to `store(surahNumber, map)`: own files one by one, else one API answer. */
export async function forEachScriptSurah(scriptId, store, { signal } = {}) {
    const first = await fetchOwnScript(1, scriptId, signal);
    if (first) {
        await store(1, first);
        for (let s = 2; s <= 114; s++) await store(s, await fetchScriptText(s, scriptId, { signal }));
        return;
    }
    const { edition } = ARABIC_SCRIPTS.find(s => s.id === scriptId);
    const json = await fetchJsonWithRetry(`${API_BASE}/quran/${edition}`, {
        signal,
        timeoutMs: BULK_TIMEOUT_MS,
        validate: (d) => isCompleteBulkEdition(d?.data?.surahs)
    });
    for (const s of json.data.surahs) await store(Number(s.number), mapOfTexts(s.ayahs.map(a => a.text)));
}

const BULK_FIELDS = [
    { key: 'arabic', ed: EDITIONS.arabic, label: 'Arapça metin' },
    { key: 'transliteration', ed: EDITIONS.transliteration, label: 'Türkçe okunuş' },
    { key: 'diyanet', ed: EDITIONS.tr_diyanet, label: 'Diyanet meali' },
    { key: 'yazir', ed: EDITIONS.tr_yazir, label: 'Elmalılı meali' },
    { key: 'ates', ed: EDITIONS.tr_ates, label: 'Süleyman Ateş meali' },
    { key: 'ozturk', ed: EDITIONS.tr_ozturk, label: 'Yaşar Nuri meali' },
    { key: 'yildirim', ed: EDITIONS.tr_yildirim, label: 'Suat Yıldırım meali' },
    { key: 'yuksel', ed: EDITIONS.tr_yuksel, label: 'Edip Yüksel meali' }
];
export const BULK_TEXT_COUNT = BULK_FIELDS.length;

/** Fallback for the offline package: every text from the API, refused when even one verse is missing. */
export async function fetchFullTextFromApi({ signal, onEdition } = {}) {
    const texts = {};
    for (let i = 0; i < BULK_FIELDS.length; i++) {
        const { key, ed, label } = BULK_FIELDS[i];
        onEdition?.(i, BULK_FIELDS.length, label);
        const json = await fetchJsonWithRetry(`${API_BASE}/quran/${ed}`, {
            signal,
            retries: 3,
            timeoutMs: BULK_TIMEOUT_MS,
            validate: (d) => isCompleteBulkEdition(d?.data?.surahs)
        });
        texts[key] = json.data.surahs;
    }
    return texts.arabic.map((arSurah, sIdx) => {
        const sNum = Number(arSurah.number);
        const { ayahs: _ayahs, ...meta } = arSurah;
        return {
            meta: { ...meta, numberOfAyahs: arSurah.ayahs.length },
            ayahs: arSurah.ayahs.map((arAyah, aIdx) => {
                const ayah = { ...arAyah, surahName: getSurahNameTR(sNum), surahNumber: sNum };
                BULK_FIELDS.slice(1).forEach(({ key }) => { ayah[key] = texts[key][sIdx]?.ayahs?.[aIdx]?.text || ''; });
                ayah.audio = `https://cdn.islamic.network/quran/audio/128/ar.alafasy/${arAyah.number}.mp3`;
                return ayah;
            })
        };
    });
}

/** Fallback for the search: editions in parallel, missing ones are tolerated and reported. */
export async function fetchSearchTextsFromApi({ onProgress } = {}) {
    let done = 0;
    onProgress?.(0, BULK_FIELDS.length);
    const settled = await Promise.allSettled(BULK_FIELDS.map(async ({ key, ed }) => {
        const data = await fetchJsonWithRetry(`${API_BASE}/quran/${ed}`, {
            timeoutMs: BULK_TIMEOUT_MS,
            validate: (d) => Array.isArray(d?.data?.surahs) && d.data.surahs.length === 114
        });
        onProgress?.(++done, BULK_FIELDS.length);
        return { key, surahs: data.data.surahs };
    }));
    return settled.filter(r => r.status === 'fulfilled').map(r => r.value);
}
