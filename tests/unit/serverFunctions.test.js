import { afterEach, describe, expect, it, vi } from 'vitest';
import ayetHandler, { buildPage } from '../../api/ayet.js';
import hataHandler, { cleanReport } from '../../api/hata.js';

const call = async (handler, req) => {
    const res = { headers: {}, code: 0, body: '', setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, end() { return this; }, send(b) { this.body = b; return this; } };
    await handler(req, res);
    return res;
};
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('api/ayet: preview card of a shared verse', () => {
    it('shows verse, translation and picture, and opens the verse in the app', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ t: Object.fromEntries(['text', 'diyanet', 'yazir'].map(key => [key, Array.from({ length: 286 }, (_, i) => `${key} "${i + 1}" <b>`)])) }), { headers: { 'content-type': 'application/json' } })));
        const res = await call(ayetHandler, { query: { sure: '2', ayet: '255' }, headers: { host: 'kurantalebesi.org' } });
        expect(res.code).toBe(200);
        expect(fetch.mock.calls[0][0]).toBe('https://kurantalebesi.org/data/kuran/2.json');
        expect(res.body).toContain('<meta property="og:title" content="Bakara Suresi, 255. Ayet">');
        expect(res.body).toContain('“diyanet &quot;255&quot; &lt;b&gt;” (Diyanet Vakfı Meali)');
        expect(res.body).not.toContain('<b>');
        expect(res.body).toContain('<meta property="og:image" content="https://kurantalebesi.org/api/kart?sure=2&amp;ayet=255">');
        expect(res.body).toContain("location.replace('/#quran/2/255')");
        expect(res.headers['Cache-Control']).toContain('s-maxage=86400');

        const chosen = await call(ayetHandler, { query: { sure: '2', ayet: '255', renk: 'ocean', meal: 'yazir' }, headers: { host: 'kurantalebesi.org' } });
        expect(chosen.body).toContain('“yazir &quot;255&quot; &lt;b&gt;” (Elmalılı Hamdi Yazır Meali)');
        expect(chosen.body).toContain('/api/kart?sure=2&amp;ayet=255&amp;renk=ocean&amp;meal=yazir">');
        expect(chosen.body).toContain('<link rel="canonical" href="https://kurantalebesi.org/a/2/255">');
    });

    it('still works when the translation cannot be read', async () => {
        vi.stubGlobal('fetch', vi.fn(async () => { throw new Error('down'); }));
        const res = await call(ayetHandler, { query: { sure: '112', ayet: '1' }, headers: { host: 'kurantalebesi.org' } });
        expect(res.code).toBe(200);
        expect(res.body).toContain("location.replace('/#quran/112/1')");
        expect(res.headers['Cache-Control']).toContain('s-maxage=300');
    });

    it('sends addresses that do not exist to the start page', async () => {
        for (const [sure, ayet] of [['0', '1'], ['115', '1'], ['2', '287'], ['1', '0'], ['x', '1'], [undefined, undefined], [['1', '2'], '1']]) {
            const res = await call(ayetHandler, { query: { sure, ayet }, headers: { host: 'kurantalebesi.org' } });
            expect([res.code, res.headers.Location]).toEqual([302, '/']);
        }
    });

    it('shortens long translations at a word', () => {
        const page = buildPage({ surah: 2, ayah: 282, renk: 'emerald', meal: 'diyanet' }, 'kelime '.repeat(200));
        expect(/og:description" content="“([^”]*)” \(/.exec(page)[1]).toMatch(/^(kelime ?){10,28}…$/);
    });
});

describe('api/hata: quiet error reports', () => {
    const request = (body, over = {}) => ({ method: 'POST', headers: { origin: 'https://kurantalebesi.org', host: 'kurantalebesi.org', 'content-length': '200', ...over.headers }, body, ...(over.method ? { method: over.method } : {}) });

    it('writes a clean report to the log', async () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => {});
        const res = await call(hataHandler, request({ kind: 'ekran', message: 'x is undefined', stack: 'a.js:1:2', secret: 'not değeri', installed: true }));
        expect(res.code).toBe(204);
        expect(log.mock.calls[0][1]).toContain('x is undefined');
        expect(log.mock.calls[0][1]).not.toContain('not değeri');
    });

    it('refuses other sites, other methods, big and empty messages', async () => {
        vi.spyOn(console, 'error').mockImplementation(() => {});
        expect((await call(hataHandler, request({ message: 'x' }, { headers: { origin: 'https://baska.example' } }))).code).toBe(403);
        expect((await call(hataHandler, request({ message: 'x' }, { headers: { origin: undefined } }))).code).toBe(403);
        expect((await call(hataHandler, request(null, { method: 'GET' }))).code).toBe(405);
        expect((await call(hataHandler, request({ message: 'x' }, { headers: { 'content-length': '99999' } }))).code).toBe(413);
        expect((await call(hataHandler, request('{bozuk'))).code).toBe(400);
        expect((await call(hataHandler, request({}))).code).toBe(400);
        expect(console.error).not.toHaveBeenCalled();
    });

    it('cuts every field to its length', () => {
        const report = cleanReport({ message: 'm'.repeat(5000), stack: 's'.repeat(5000), browser: 7 });
        expect(report.message).toHaveLength(400);
        expect(report.stack).toHaveLength(900);
        expect(report.browser).toBeUndefined();
    });
});
