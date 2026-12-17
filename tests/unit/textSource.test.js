import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AYAH_COUNTS } from '../../src/lib/surahParser.js';
import { EDITIONS, TEXT_FIELDS, combineAyahEditions } from '../../src/quran/constants.js';
import { MUSHAF_PAGE_COUNT, firstAyahOfPage, pageOfGlobalAyah } from '../../src/quran/mushafPages.js';
import { expandSurahFile, fetchFullTextFromApi, fetchOwnFullText, fetchScriptText, fetchSurahText, fetchVerseText, resetLocalTextState } from '../../src/quran/textSource.js';

const FIELD_OF = Object.fromEntries(Object.entries(EDITIONS).map(([key, id]) => [id, key === 'arabic' ? 'text' : key.replace('tr_', '')]));
const ownFile = (s) => ({
    v: 1,
    s,
    t: Object.fromEntries(TEXT_FIELDS.map(f => [f, Array.from({ length: AYAH_COUNTS[s - 1] }, (_, i) => `${f} ${s}:${i + 1}`)]))
});
const firstGlobal = (s) => AYAH_COUNTS.slice(0, s - 1).reduce((a, b) => a + b, 0) + 1;
const apiAnswer = (s) => ({
    data: Object.entries(FIELD_OF).map(([id, field]) => ({
        number: s,
        numberOfAyahs: AYAH_COUNTS[s - 1],
        edition: { identifier: id },
        ayahs: Array.from({ length: AYAH_COUNTS[s - 1] }, (_, i) => ({
            number: firstGlobal(s) + i,
            numberInSurah: i + 1,
            juz: 30,
            page: pageOfGlobalAyah(firstGlobal(s) + i),
            text: `${field} ${s}:${i + 1}`
        }))
    }))
});
const json = (body) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });
const webPage = () => new Response('<!DOCTYPE html>', { headers: { 'content-type': 'text/html' } });

describe('built-in page map', () => {
    it('knows all 604 pages and only those', () => {
        expect(MUSHAF_PAGE_COUNT).toBe(604);
        expect(firstAyahOfPage(1)).toEqual({ surah: 1, ayah: 1 });
        expect(firstAyahOfPage(2)).toEqual({ surah: 2, ayah: 1 });
        expect(firstAyahOfPage(50)).toEqual({ surah: 3, ayah: 1 });
        expect(firstAyahOfPage(604)).toEqual({ surah: 112, ayah: 1 });
        for (const wrong of [0, 605, -1, 'x', null, undefined, 1.5]) expect(firstAyahOfPage(wrong)).toBeNull();
        expect(pageOfGlobalAyah(1)).toBe(1);
        expect(pageOfGlobalAyah(8)).toBe(2);
        expect(pageOfGlobalAyah(6236)).toBe(604);
    });
});

describe('texts from our own site, the API only as fallback', () => {
    let asked;
    let answer;
    beforeEach(() => {
        resetLocalTextState();
        asked = [];
        vi.stubGlobal('fetch', vi.fn(async (url) => { asked.push(String(url)); return answer(String(url)); }));
    });
    afterEach(() => vi.unstubAllGlobals());

    it('gives the same verses from both sources', async () => {
        answer = (url) => (url.includes('/data/kuran/114.json') ? json(ownFile(114)) : webPage());
        const own = await fetchSurahText(114);
        expect(asked).toHaveLength(1);

        resetLocalTextState();
        answer = (url) => (url.includes('alquran.cloud') ? json(apiAnswer(114)) : webPage());
        const api = await fetchSurahText(114);
        expect(api.ayahs).toHaveLength(6);
        own.ayahs.forEach((ayah, i) => {
            const { audio: _a, ...ours } = ayah;
            const { audio: _b, ...theirs } = api.ayahs[i];
            expect(ours).toEqual(theirs);
        });
        expect(own.meta.numberOfAyahs).toBe(api.meta.numberOfAyahs);
    });

    it('asks for a missing own file only once, then goes straight to the API', async () => {
        answer = (url) => (url.includes('alquran.cloud') ? json(apiAnswer(114)) : new Response('', { status: 404 }));
        await fetchSurahText(114);
        await fetchSurahText(114);
        expect(asked.filter(u => u.includes('/data/kuran/'))).toHaveLength(1);
        expect(asked.filter(u => u.includes('alquran.cloud'))).toHaveLength(2);
    });

    it('refuses an own file with a missing or empty verse', async () => {
        const broken = ownFile(114);
        broken.t.diyanet[3] = '';
        answer = (url) => (url.includes('alquran.cloud') ? json(apiAnswer(114)) : json(broken));
        const { ayahs } = await fetchSurahText(114);
        expect(ayahs[3].diyanet).toBe('diyanet 114:4');
        expect(asked.some(u => u.includes('alquran.cloud'))).toBe(true);
    });

    it('loads one surah file for many verses of that surah', async () => {
        answer = () => json(ownFile(2));
        const found = await Promise.all([1, 100, 255, 286].map(a => fetchVerseText(2, a)));
        expect(found.map(v => v.text)).toEqual(['text 2:1', 'text 2:100', 'text 2:255', 'text 2:286']);
        expect(found[2]).toMatchObject({ number: 262, juz: 3, page: 42, surahNumber: 2 });
        expect(asked).toHaveLength(1);
    });

    it('numbers juz and pages of every verse without gaps', () => {
        let number = 0;
        let juz = 1;
        let page = 1;
        for (let s = 1; s <= 114; s++) {
            for (const ayah of expandSurahFile(ownFile(s))) {
                expect(ayah.number).toBe(++number);
                expect([juz, juz + 1]).toContain(ayah.juz);
                expect([page, page + 1]).toContain(ayah.page);
                juz = ayah.juz;
                page = ayah.page;
            }
        }
        expect([number, juz, page]).toEqual([6236, 30, 604]);
    });

    it('reads a script from our own site', async () => {
        answer = (url) => (url.includes('/data/yazi/uthmani/112.json') ? json({ v: 1, s: 112, a: ['a', 'b', 'c', 'd'] }) : webPage());
        expect(await fetchScriptText(112, 'uthmani')).toEqual({ 1: 'a', 2: 'b', 3: 'c', 4: 'd' });
    });

    it('takes the one-file copy only when all 114 surahs are complete', async () => {
        const all = { v: 1, sureler: AYAH_COUNTS.map((_, i) => ownFile(i + 1)) };
        answer = () => json(all);
        const list = await fetchOwnFullText();
        expect(list).toHaveLength(114);
        expect(list[113].ayahs[5].yuksel).toBe('yuksel 114:6');
        resetLocalTextState();
        all.sureler[50].t.ates.pop();
        expect(await fetchOwnFullText()).toBeNull();
    });

    it('stops when cancelled instead of trying the next source', async () => {
        const stop = new AbortController();
        stop.abort();
        answer = () => { throw new DOMException('x', 'AbortError'); };
        await expect(fetchSurahText(114, { signal: stop.signal })).rejects.toMatchObject({ name: 'AbortError' });
        expect(asked.some(u => u.includes('alquran.cloud'))).toBe(false);
    });

    it('keeps combineAyahEditions and the API package in step', async () => {
        answer = (url) => {
            const field = FIELD_OF[url.split('/').pop()];
            return json({ data: { surahs: AYAH_COUNTS.map((n, i) => ({ number: i + 1, ayahs: Array.from({ length: n }, (_, j) => ({ number: firstGlobal(i + 1) + j, numberInSurah: j + 1, text: `${field} ${i + 1}:${j + 1}` })) })) } });
        };
        const list = await fetchFullTextFromApi();
        const single = combineAyahEditions(apiAnswer(114).data[0].ayahs, apiAnswer(114).data, 114);
        TEXT_FIELDS.forEach(f => expect(list[113].ayahs[2][f]).toBe(single[2][f]));
    });
});
