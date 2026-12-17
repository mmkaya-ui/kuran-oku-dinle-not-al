/**
 * Keeps several open tabs / the installed app in step with each other.
 * - publish / subscribe: tells other tabs that something was saved (BroadcastChannel, where supported)
 * - withStorageLock: only one tab at a time may read-merge-write a shared record (Web Locks, where supported)
 */
const CHANNEL_NAME = 'kuran-talebesi-sync';
const listeners = new Map(); // Map<type, Set<fn>>
let channel;

function getChannel() {
    if (channel !== undefined) return channel;
    channel = null;
    try {
        if (typeof BroadcastChannel === 'function') {
            channel = new BroadcastChannel(CHANNEL_NAME);
            channel.onmessage = (event) => {
                const { type, payload } = event?.data || {};
                listeners.get(type)?.forEach((fn) => {
                    try { fn(payload); } catch (err) { console.warn('[tabSync]', err); }
                });
            };
        }
    } catch {}
    return channel;
}

export function publish(type, payload = null) {
    try { getChannel()?.postMessage({ type, payload }); } catch {}
}

export function subscribeTabSync(type, fn) {
    getChannel();
    if (!listeners.has(type)) listeners.set(type, new Set());
    listeners.get(type).add(fn);
    return () => { listeners.get(type)?.delete(fn); };
}

export async function withStorageLock(name, work) {
    const locks = typeof navigator !== 'undefined' ? navigator.locks : null;
    if (typeof locks?.request !== 'function') return work();
    let started = false;
    try {
        return await locks.request(`kuran-talebesi-${name}`, () => { started = true; return work(); });
    } catch (err) {
        // The lock itself may be unavailable (private mode, very old WebView): do the work without it
        if (!started) return work();
        throw err;
    }
}
