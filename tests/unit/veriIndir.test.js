// @vitest-environment node
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EDITIONS, buildFiles, run, sha256 } from '../../scripts/veri-indir.mjs';
import { AYAH_COUNTS } from '../../src/lib/surahParser.js';
import { EDITIONS as APP_EDITIONS, TEXT_FIELDS } from '../../src/quran/constants.js';

const surahsOf = (id) => AYAH_COUNTS.map((n, i) => ({ number: i + 1, ayahs: Array.from({ length: n }, (_, j) => ({ numberInSurah: j + 1, text: `${id} ${i + 1}:${j + 1}` })) }));

describe('scripts/veri-indir.mjs', () => {
    const realCodes = EDITIONS.map(e => e.sha);
    let dir;
    let served;
    beforeEach(() => {
        dir = mkdtempSync(join(tmpdir(), 'veri-'));
        served = Object.fromEntries(EDITIONS.map(e => [e.id, surahsOf(e.id)]));
        EDITIONS.forEach((e) => { e.sha = sha256(served[e.id].flatMap(s => s.ayahs.map(a => a.text)).join('\n')); });
        vi.stubGlobal('fetch', vi.fn(async (url) => new Response(JSON.stringify({ data: { surahs: served[String(url).split('/').pop()] } }))));
    });
    afterEach(() => {
        EDITIONS.forEach((e, i) => { e.sha = realCodes[i]; });
        rmSync(dir, { recursive: true, force: true });
        vi.unstubAllGlobals();
    });
    const go = (options) => run({ dataDir: dir, log: () => {}, ...options });

    it('covers exactly the texts the app uses', () => {
        expect(EDITIONS.filter(e => e.field).map(e => e.field).sort()).toEqual([...TEXT_FIELDS].sort());
        expect(EDITIONS.filter(e => e.field).map(e => e.id).sort()).toEqual(Object.values(APP_EDITIONS).filter(id => id !== APP_EDITIONS.audio).sort());
        realCodes.forEach(code => expect(code).toMatch(/^[0-9a-f]{64}$/));
    });

    it('writes verified files, then has nothing left to do', async () => {
        const result = await go();
        expect(result.files).toBe(114 + 1 + 1 + 2 * 114);
        const bakara = JSON.parse(readFileSync(join(dir, 'kuran/2.json'), 'utf8'));
        expect(bakara.t.diyanet[254]).toBe('tr.vakfi 2:255');
        expect(bakara.kaynak).toContain('tanzil.net');
        expect(JSON.parse(readFileSync(join(dir, 'yazi/tajweed/114.json'), 'utf8')).a).toHaveLength(6);
        fetch.mockClear();
        expect(await go({ onlyIfMissing: true })).toEqual({ skipped: true });
        expect(fetch).not.toHaveBeenCalled();

        writeFileSync(join(dir, 'kuran/36.json'), '{}'); // damaged by hand: made again
        await go({ onlyIfMissing: true });
        expect(JSON.parse(readFileSync(join(dir, 'kuran/36.json'), 'utf8')).t.text).toHaveLength(83);
    });

    it('never writes an Arabic text that differs, not even when changes are accepted', async () => {
        served['quran-simple'][0].ayahs[0].text += ' ';
        await expect(go({ acceptChanged: true })).rejects.toThrow(/Arapça metin/);
        expect(existsSync(join(dir, 'kuran'))).toBe(false);
    });

    it('takes a changed translation only when asked to', async () => {
        served['tr.ates'][1].ayahs[4].text = 'düzeltilmiş cümle';
        await expect(go()).rejects.toThrow(/--kabul/);
        expect(existsSync(join(dir, 'kuran'))).toBe(false);
        await go({ acceptChanged: true });
        expect(JSON.parse(readFileSync(join(dir, 'kuran/2.json'), 'utf8')).t.ates[4]).toBe('düzeltilmiş cümle');
    });

    it('refuses an answer with a missing verse', async () => {
        served['tr.yazir'][8].ayahs.pop();
        await expect(go()).rejects.toThrow(/9\. sure eksik/);
    });

    it('puts the same texts into the single files and the one big file', () => {
        const files = buildFiles(Object.fromEntries(EDITIONS.map(e => [e.id, served[e.id].map(s => s.ayahs.map(a => a.text))])));
        const big = JSON.parse(files.get('kuran/tam.json'));
        for (const s of [1, 2, 114]) expect(big.sureler[s - 1].t).toEqual(JSON.parse(files.get(`kuran/${s}.json`)).t);
    });
});
