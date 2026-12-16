import { describe, it, expect } from 'vitest';
import {
    computeSleepEndsAt,
    getRemainingSleepSeconds,
    isSleepTimerExpired
} from '../../src/quran/sleepTimerUtils.js';

describe('sleepTimerUtils — wall-clock drift-free lockscreen behavior', () => {
    it('computes exact target epoch ms and rejects invalid durations', () => {
        const base = 1_700_000_000_000;
        expect(computeSleepEndsAt(15, base)).toBe(base + 15 * 60 * 1000);
        expect(computeSleepEndsAt(0, base)).toBeNull();
        expect(computeSleepEndsAt(-5, base)).toBeNull();
        expect(computeSleepEndsAt('abc', base)).toBeNull();
    });

    it('stays accurate even if mobile OS freezes timers for 14+ minutes while screen is locked', () => {
        const start = 1_700_000_000_000;
        const endsAt = computeSleepEndsAt(15, start);

        // Screen locked: no intervals ran for 14m 55s -> remaining must immediately reflect 5s
        const at14m55s = start + (14 * 60 + 55) * 1000;
        expect(getRemainingSleepSeconds(endsAt, at14m55s)).toBe(5);
        expect(isSleepTimerExpired(endsAt, at14m55s)).toBe(false);

        // At exact 15m00s or after -> expired = true, remaining = 0
        const at15m = start + 15 * 60 * 1000;
        expect(getRemainingSleepSeconds(endsAt, at15m)).toBe(0);
        expect(isSleepTimerExpired(endsAt, at15m)).toBe(true);
        expect(isSleepTimerExpired(endsAt, at15m + 120_000)).toBe(true);
        expect(isSleepTimerExpired(null, at15m)).toBe(false);
    });
});
