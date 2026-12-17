// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadImage } from '@napi-rs/canvas';
import kartHandler, { drawPreview } from '../../api/kart.js';
import { mealName, readRequest } from '../../api/_ortak.js';
import { previewImage, verseLink } from '../../src/lib/site.js';
import { SHARE_CARD_THEMES } from '../../src/quran/shareCardGenerator.js';
import { TRANSLATIONS_META } from '../../src/quran/constants.js';

const ARABIC = 'قُلْ هُوَ اللَّهُ أَحَدٌ';
const MEAL = 'De ki: O, Allah birdir.';
const IHLAS = { surah: 112, ayah: 1, renk: 'emerald', meal: 'diyanet' };

const call = async (query) => {
    const res = { headers: {}, code: 0, body: null, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, end() { return this; }, send(b) { this.body = b; return this; } };
    await kartHandler({ query, headers: { host: 'kurantalebesi.org' } }, res);
    return res;
};
const serve = (texts) => vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ t: texts }), { headers: { 'content-type': 'application/json' } })));
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('address of a shared link', () => {
    it('stays short for the usual choices and carries the others', () => {
        expect(verseLink(2, 255, { renk: 'emerald', meal: 'diyanet' })).toBe('https://kurantalebesi.org/a/2/255');
        expect(verseLink(2, 255, { renk: 'ocean', meal: 'yazir' })).toBe('https://kurantalebesi.org/a/2/255?renk=ocean&meal=yazir');
        expect(previewImage(2, 255, { renk: 'ocean' })).toBe('https://kurantalebesi.org/api/kart?sure=2&ayet=255&renk=ocean');
    });

    it('every colour and translation of the app survives the way to the server', () => {
        for (const renk of Object.keys(SHARE_CARD_THEMES)) {
            for (const { key: meal } of TRANSLATIONS_META) {
                const query = Object.fromEntries(new URL(previewImage(2, 255, { renk, meal })).searchParams);
                expect(readRequest(query)).toEqual({ surah: 2, ayah: 255, renk, meal });
                expect(mealName(meal)).toMatch(/ Meali$/);
            }
        }
    });

    it('takes the usual choices for unknown ones and refuses verses that do not exist', () => {
        for (const bad of ['yok', '__proto__', 'constructor', ['ocean', 'night'], '']) {
            expect(readRequest({ sure: '2', ayet: '255', renk: bad, meal: bad })).toEqual({ surah: 2, ayah: 255, renk: 'emerald', meal: 'diyanet' });
        }
        for (const [sure, ayet] of [['0', '1'], ['115', '1'], ['2', '287'], ['1', '0'], ['1.5', '1'], ['x', '1'], [undefined, undefined]]) {
            expect(readRequest({ sure, ayet })).toBeNull();
        }
    });
});

describe('picture of a shared link', () => {
    const pixels = async (request, texts) => {
        const { canvas } = await drawPreview(request, texts);
        return canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    };
    const differ = (a, b) => { let n = 0; for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) > 60) n++; return n; };

    it('really draws the Arabic and the translation with the fonts in the folder', async () => {
        const both = await pixels(IHLAS, { arabic: ARABIC, meal: MEAL });
        // Letters no font had would all look the same (empty boxes) or not appear at all
        expect(differ(both, await pixels(IHLAS, { arabic: 'قُلْ هُوَ الرَّبُّ أَحَدٌ', meal: MEAL }))).toBeGreaterThan(500);
        expect(differ(both, await pixels(IHLAS, { arabic: ARABIC, meal: 'De ki: O, Allah tektir.' }))).toBeGreaterThan(500);
    });

    it('draws every colour', async () => {
        const seen = new Set();
        for (const renk of Object.keys(SHARE_CARD_THEMES)) {
            const data = await pixels({ ...IHLAS, renk }, { arabic: ARABIC, meal: MEAL });
            seen.add([...data.slice(0, 3)].join());
        }
        expect(seen.size).toBe(Object.keys(SHARE_CARD_THEMES).length);
    });

    it('never cuts the Arabic: leaves the translation out first, then shows the translation instead', async () => {
        const show = async (arabicTimes, mealTimes) => {
            const { showArabic, showMeal, shortened } = await drawPreview({ ...IHLAS, surah: 2, ayah: 282 }, { arabic: `${ARABIC} `.repeat(arabicTimes), meal: `${MEAL} `.repeat(mealTimes) });
            return { showArabic, showMeal, shortened };
        };
        expect(await show(1, 1)).toEqual({ showArabic: true, showMeal: true, shortened: false });
        expect(await show(10, 20)).toEqual({ showArabic: true, showMeal: false, shortened: false });
        expect(await show(60, 5)).toEqual({ showArabic: false, showMeal: true, shortened: false });
        expect(await show(60, 90)).toEqual({ showArabic: false, showMeal: true, shortened: true });
    });
});

describe('api/kart', () => {
    it('answers with a JPEG of the right size that may be kept', async () => {
        serve({ text: [ARABIC], diyanet: [MEAL] });
        const res = await call({ sure: '112', ayet: '1', renk: 'ocean' });
        expect(fetch.mock.calls[0][0]).toBe('https://kurantalebesi.org/data/kuran/112.json');
        expect([res.code, res.headers['Content-Type']]).toEqual([200, 'image/jpeg']);
        expect(res.headers['Cache-Control']).toContain('s-maxage=2592000');
        expect(res.body.length).toBeLessThan(300 * 1024); // WhatsApp does not show bigger ones
        const image = await loadImage(res.body);
        expect([image.width, image.height]).toEqual([1200, 630]);
    });

    it('sends the ready-made picture of the surah when the text cannot be read', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        const answers = [
            async () => { throw new Error('down'); },
            async () => new Response('<html>', { headers: { 'content-type': 'text/html' } }),
            async () => new Response(JSON.stringify({ t: { diyanet: [MEAL] } }), { headers: { 'content-type': 'application/json' } })
        ];
        for (const answer of answers) {
            vi.stubGlobal('fetch', vi.fn(answer));
            const res = await call({ sure: '112', ayet: '1' });
            expect([res.code, res.headers.Location]).toEqual([302, '/og/112.jpg']);
            expect(res.headers['Cache-Control']).toContain('s-maxage=300');
        }
    });

    it('has nothing for verses that do not exist', async () => {
        expect((await call({ sure: '2', ayet: '287' })).code).toBe(404);
    });
});
