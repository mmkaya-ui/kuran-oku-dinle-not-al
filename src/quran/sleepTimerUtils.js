/**
 * Wall-clock Sleep Timer helpers (drift-free even when mobile browsers throttle timers while screen-locked).
 */

export function computeSleepEndsAt(minutes, nowMs = Date.now()) {
    const mins = parseInt(minutes, 10);
    if (!(mins > 0)) return null;
    return nowMs + mins * 60 * 1000;
}

export function getRemainingSleepSeconds(sleepEndsAt, nowMs = Date.now()) {
    if (typeof sleepEndsAt !== 'number' || sleepEndsAt <= 0) return 0;
    return Math.max(0, Math.ceil((sleepEndsAt - nowMs) / 1000));
}

export function isSleepTimerExpired(sleepEndsAt, nowMs = Date.now()) {
    return typeof sleepEndsAt === 'number' && sleepEndsAt > 0 && nowMs >= sleepEndsAt;
}
