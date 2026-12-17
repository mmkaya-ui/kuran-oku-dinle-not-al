/**
 * Network helpers that can never hang forever.
 * - Every attempt has a hard timeout that also covers reading the response body.
 * - Temporary errors (timeout, dropped connection, 408/429/5xx, broken JSON) are retried with backoff.
 * - Permanent 4xx errors and user cancellations (AbortError) are never retried.
 */
export const DEFAULT_TIMEOUT_MS = 20000;
export const BULK_TIMEOUT_MS = 120000;

const abortError = () => {
    const err = new Error('Aborted');
    err.name = 'AbortError';
    return err;
};

const timeoutError = (ms) => {
    const err = new Error(`Zaman aşımı (${Math.round(ms / 1000)} sn)`);
    err.name = 'TimeoutError';
    return err;
};

const httpError = (status) => {
    const err = new Error(`HTTP ${status}`);
    err.status = status;
    if (status >= 400 && status < 500 && status !== 408 && status !== 429) err.nonRetryable = true;
    return err;
};

export const sleepAbortable = (ms, signal) => new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(abortError()); return; }
    const onAbort = () => { clearTimeout(timer); reject(abortError()); };
    const timer = setTimeout(() => {
        signal?.removeEventListener?.('abort', onAbort);
        resolve();
    }, ms);
    signal?.addEventListener?.('abort', onAbort, { once: true });
});

/** Rejects (or resolves to `fallback` when given) if `promise` does not settle within `ms`. */
export function withTimeout(promise, ms, ...fallback) {
    let timer = null;
    const guard = new Promise((resolve, reject) => {
        timer = setTimeout(() => (fallback.length ? resolve(fallback[0]) : reject(timeoutError(ms))), ms);
    });
    return Promise.race([promise, guard]).finally(() => clearTimeout(timer));
}

/** Runs `work(signal)` with a hard timeout linked to the caller's own AbortSignal. */
async function runAttempt(work, outerSignal, timeoutMs) {
    if (outerSignal?.aborted) throw abortError();
    const controller = new AbortController();
    let timer = null;
    let onOuterAbort = null;
    const guard = new Promise((_, reject) => {
        timer = setTimeout(() => {
            reject(timeoutError(timeoutMs));
            controller.abort();
        }, timeoutMs);
        onOuterAbort = () => {
            reject(abortError());
            controller.abort();
        };
        outerSignal?.addEventListener?.('abort', onOuterAbort, { once: true });
    });
    const task = work(controller.signal);
    task.catch(() => {}); // the loser of the race must never surface as an unhandled rejection
    try {
        return await Promise.race([task, guard]);
    } finally {
        clearTimeout(timer);
        outerSignal?.removeEventListener?.('abort', onOuterAbort);
    }
}

async function retryLoop(work, { signal, retries, delayMs, timeoutMs }) {
    for (let attempt = 0; ; attempt++) {
        try {
            return await runAttempt(work, signal, timeoutMs);
        } catch (err) {
            if (signal?.aborted) throw abortError();
            if (err?.name === 'AbortError' || err?.nonRetryable || attempt >= retries - 1) throw err;
            const backoff = delayMs * Math.pow(2, attempt) * (err?.status === 429 ? 3 : 1);
            await sleepAbortable(backoff, signal);
        }
    }
}

/** fetch() with retries and a timeout until the response headers arrive. */
export const fetchWithRetry = (url, options = {}, retries = 3, delayMs = 500, timeoutMs = DEFAULT_TIMEOUT_MS) => {
    const { signal, ...init } = options || {};
    return retryLoop(async (attemptSignal) => {
        const res = await fetch(url, { ...init, signal: attemptSignal });
        if (!res.ok) throw httpError(res.status);
        return res;
    }, { signal, retries, delayMs, timeoutMs });
};

/**
 * Fetches and parses JSON. The timeout covers the body too, and `validate(data)` can reject an
 * incomplete answer so that it is retried instead of being shown or cached.
 */
export const fetchJsonWithRetry = (url, {
    signal,
    retries = 3,
    delayMs = 500,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    validate = null,
    ...init
} = {}) => retryLoop(async (attemptSignal) => {
    const res = await fetch(url, { ...init, signal: attemptSignal });
    if (!res.ok) throw httpError(res.status);
    // Some servers answer "not found" with a web page and status 200: that is not a broken answer to retry
    if (/text\/html/i.test(res.headers?.get?.('content-type') || '')) {
        const err = new Error('Veri yerine web sayfası geldi');
        err.name = 'NotJsonError';
        err.nonRetryable = true;
        throw err;
    }
    const data = await res.json();
    if (validate && !validate(data)) {
        const err = new Error('Sunucudan eksik veya bozuk veri geldi');
        err.name = 'InvalidResponseError';
        throw err;
    }
    return data;
}, { signal, retries, delayMs, timeoutMs });
