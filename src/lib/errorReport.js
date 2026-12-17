/**
 * Quiet error reports to our own site (api/hata.js), so a broken screen on someone's phone does not stay unknown.
 * Sent: the error text, where in our code it happened, app version and browser type. Never sent: notes, searches,
 * lists, which verse is open, or anything that tells who it is. Can be switched off under Yardım > Gizlilik.
 */
import { isKnownAddress } from './site.js';

const OFF_KEY = 'quran_error_reports';
const QUEUE_KEY = 'quran_error_queue_v1';
const MAX_PER_VISIT = 5;

const NOISE = /ResizeObserver loop|^Script error\.?$|AbortError|The play\(\) request was interrupted|NotAllowedError|extension:\/\/|QuotaExceeded/i;
const CONNECTION = /Failed to fetch|NetworkError|Load failed|network connection|dynamically imported module|importing a module script|Zaman aşımı|HTTP 5\d\d/i;

const sentThisVisit = new Set();

const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };
const write = (key, value) => { try { if (value === null) localStorage.removeItem(key); else localStorage.setItem(key, value); } catch {} };

export const errorReportsEnabled = () => read(OFF_KEY) !== 'off';
export const setErrorReportsEnabled = (enabled) => {
    write(OFF_KEY, enabled ? null : 'off');
    if (!enabled) write(QUEUE_KEY, null);
};

/** Keeps only file names and line numbers; addresses lose everything after ? and #. */
const withoutDetails = (text) => String(text || '')
    .replace(/(https?:\/\/[^\s?#)]+)[?#][^\s:)]*/g, '$1')
    .replace(/https?:\/\/[^/\s)]+\//g, '');

export function buildReport(kind, error, extra = {}) {
    const message = withoutDetails(error?.message || error).slice(0, 300);
    const stack = withoutDetails(error?.stack).split('\n').filter(line => /:\d+/.test(line)).slice(0, 6).join('\n').slice(0, 900);
    return {
        kind: String(kind).slice(0, 20),
        message: error?.name && error.name !== 'Error' ? `${error.name}: ${message}` : message,
        stack,
        version: typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'test',
        browser: String(navigator.userAgent || '').slice(0, 200),
        installed: !!(navigator.standalone || window.matchMedia?.('(display-mode: standalone)')?.matches),
        ...extra
    };
}

export const isNoise = (report) => !report.message || NOISE.test(report.message) || CONNECTION.test(report.message);

const post = (report) => fetch('./api/hata', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(report),
    keepalive: true
}).catch(() => {});

export function reportError(kind, error, extra) {
    try {
        if (!isKnownAddress(window.location.origin) || !errorReportsEnabled()) return;
        const report = buildReport(kind, error, extra);
        const id = `${report.kind}|${report.message}`;
        if (isNoise(report) || sentThisVisit.has(id) || sentThisVisit.size >= MAX_PER_VISIT) return;
        sentThisVisit.add(id);
        if (navigator.onLine) {
            post(report);
            return;
        }
        const queue = JSON.parse(read(QUEUE_KEY) || '[]');
        write(QUEUE_KEY, JSON.stringify([...queue, report].slice(-MAX_PER_VISIT)));
    } catch {} // reporting a problem must never cause one
}

function sendQueue() {
    try {
        if (!navigator.onLine || !errorReportsEnabled()) return;
        const queue = JSON.parse(read(QUEUE_KEY) || '[]');
        write(QUEUE_KEY, null);
        if (Array.isArray(queue)) queue.slice(0, MAX_PER_VISIT).forEach(post);
    } catch {}
}

export function initErrorReports() {
    window.addEventListener('error', (event) => {
        if (event.error || event.message) reportError('hata', event.error || event.message);
    });
    window.addEventListener('unhandledrejection', (event) => reportError('söz', event.reason));
    window.addEventListener('online', sendQueue);
    setTimeout(sendQueue, 15000);
}
