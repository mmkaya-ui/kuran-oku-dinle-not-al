import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchJsonWithRetry, fetchWithRetry, withTimeout } from '../../src/lib/net.js';

const jsonResponse = (data, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => data });
const never = (signal) => new Promise((_, reject) => {
    signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
});

describe('net: requests can never hang and never return half data', () => {
    const realFetch = globalThis.fetch;
    beforeEach(() => { vi.useFakeTimers(); });
    afterEach(() => { vi.useRealTimers(); globalThis.fetch = realFetch; });

    it('gives up on a server that never answers, after retrying', async () => {
        globalThis.fetch = vi.fn((url, { signal }) => never(signal));
        const result = fetchJsonWithRetry('x', { retries: 2, delayMs: 10, timeoutMs: 1000 }).catch(e => e);
        await vi.advanceTimersByTimeAsync(5000);
        expect((await result).name).toBe('TimeoutError');
        expect(globalThis.fetch).toHaveBeenCalledTimes(2);
    });

    it('also times out when the headers arrive but the body never ends', async () => {
        globalThis.fetch = vi.fn(async () => ({ ok: true, status: 200, json: () => new Promise(() => {}) }));
        const result = fetchJsonWithRetry('x', { retries: 1, timeoutMs: 1000 }).catch(e => e);
        await vi.advanceTimersByTimeAsync(1500);
        expect((await result).name).toBe('TimeoutError');
    });

    it('retries a temporary server error and then succeeds', async () => {
        globalThis.fetch = vi.fn()
            .mockResolvedValueOnce(jsonResponse({}, 503))
            .mockRejectedValueOnce(new TypeError('Failed to fetch'))
            .mockResolvedValueOnce(jsonResponse({ ok: 1 }));
        const result = fetchJsonWithRetry('x', { delayMs: 10 });
        await vi.advanceTimersByTimeAsync(1000);
        expect(await result).toEqual({ ok: 1 });
    });

    it('does not repeat a request the server will never accept (404)', async () => {
        globalThis.fetch = vi.fn(async () => jsonResponse({}, 404));
        const err = await fetchWithRetry('x', {}, 3, 10).catch(e => e);
        expect(err.status).toBe(404);
        expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    });

    it('asks again when the answer is incomplete, and fails rather than returning it', async () => {
        globalThis.fetch = vi.fn()
            .mockResolvedValueOnce(jsonResponse({ ayahs: [1] }))
            .mockResolvedValueOnce(jsonResponse({ ayahs: [1, 2, 3] }));
        const validate = d => d.ayahs.length === 3;
        const good = fetchJsonWithRetry('x', { delayMs: 10, validate });
        await vi.advanceTimersByTimeAsync(1000);
        expect((await good).ayahs).toHaveLength(3);

        globalThis.fetch = vi.fn(async () => jsonResponse({ ayahs: [1] }));
        const bad = fetchJsonWithRetry('x', { retries: 2, delayMs: 10, validate }).catch(e => e);
        await vi.advanceTimersByTimeAsync(1000);
        expect((await bad).name).toBe('InvalidResponseError');
    });

    it('stops at once when the user cancels, without retrying', async () => {
        globalThis.fetch = vi.fn((url, { signal }) => never(signal));
        const controller = new AbortController();
        const result = fetchJsonWithRetry('x', { signal: controller.signal, timeoutMs: 60000 }).catch(e => e);
        controller.abort();
        expect((await result).name).toBe('AbortError');
        expect(globalThis.fetch).toHaveBeenCalledTimes(1);
    });

    it('withTimeout returns the fallback for a read that never finishes', async () => {
        const result = withTimeout(new Promise(() => {}), 500, null);
        await vi.advanceTimersByTimeAsync(600);
        expect(await result).toBeNull();
    });
});
