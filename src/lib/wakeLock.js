/**
 * Unified Screen Wake Lock Manager for both Schedule & Quran views (Site + PWA).
 * Default: ON ('keep_screen_awake' !== '0').
 * - Uses standard W3C Screen Wake Lock API (navigator.wakeLock.request('screen'))
 * - Automatically re-acquires when returning to foreground (visibilitychange)
 * - Gracefully handles browser gesture requirements (retries on pointerdown/keydown)
 * - Releases immediately when user disables the setting or when Sleep Timer expires
 */

export const KEEP_SCREEN_AWAKE_KEY = 'keep_screen_awake';

let sentinel = null;
let acquiring = false;
let initialized = false;
let enabled = true;
let suspendedBySleep = false;

export function isWakeLockSupported() {
    return typeof navigator !== 'undefined' && 'wakeLock' in navigator && typeof navigator.wakeLock?.request === 'function';
}

export function loadKeepScreenAwake() {
    try {
        return localStorage.getItem(KEEP_SCREEN_AWAKE_KEY) !== '0';
    } catch {
        return true;
    }
}

async function acquireLock() {
    if (!enabled || suspendedBySleep) return false;
    if (!isWakeLockSupported()) return false;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return false;
    if (sentinel && !sentinel.released) return true;
    if (acquiring) return false;

    acquiring = true;
    try {
        const lock = await navigator.wakeLock.request('screen');
        if (!enabled || suspendedBySleep) {
            lock.release().catch(() => {});
            return false;
        }
        sentinel = lock;
        lock.addEventListener('release', () => {
            if (sentinel === lock) sentinel = null;
        });
        return true;
    } catch {
        return false;
    } finally {
        acquiring = false;
    }
}

async function releaseLock() {
    const current = sentinel;
    sentinel = null;
    if (current && !current.released) {
        try { await current.release(); } catch {}
    }
}

function onVisibilityChange() {
    if (document.visibilityState === 'visible') {
        if (enabled && !suspendedBySleep) acquireLock();
    } else {
        // OS automatically releases screen wake locks in background; clear stale ref
        sentinel = null;
    }
}

function onUserGesture() {
    if (!enabled) return;
    if (suspendedBySleep) suspendedBySleep = false;
    if (!sentinel || sentinel.released) acquireLock();
}

export function initWakeLockManager() {
    if (initialized) return;
    initialized = true;
    enabled = loadKeepScreenAwake();

    if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', onVisibilityChange);
        document.addEventListener('pointerdown', onUserGesture, { passive: true, capture: true });
        document.addEventListener('keydown', onUserGesture, { passive: true, capture: true });
    }
    if (enabled) acquireLock();
}

export function setKeepScreenAwakeEnabled(nextEnabled, { persist = true, notifyReact = false } = {}) {
    enabled = !!nextEnabled;
    suspendedBySleep = false;
    if (persist) {
        try { localStorage.setItem(KEEP_SCREEN_AWAKE_KEY, enabled ? '1' : '0'); } catch {}
    }
    if (enabled) {
        acquireLock();
    } else {
        releaseLock();
    }
    if (notifyReact && typeof window !== 'undefined' && typeof window.syncReactKeepAwake === 'function') {
        window.syncReactKeepAwake(enabled);
    }
}

export function suspendWakeLockForSleep() {
    suspendedBySleep = true;
    releaseLock();
}
