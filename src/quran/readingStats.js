/**
 * Pure daily reading/listening habit tracker & 30-day Hatim pace calculator.
 * Privacy-first: stored exclusively in device localStorage.
 */
import { safeStorage } from './constants.js';

const STATS_STORAGE_KEY = 'quran_reading_stats_v1';
const TOTAL_QURAN_AYAHS = 6236;
const TOTAL_MUSHAF_PAGES = 604;

export function getTodayDateKey(now = Date.now()) {
    const d = new Date(now);
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

export function createDefaultStats() {
    return {
        dailyGoalAyahs: 20,
        dailyLog: {} // { 'YYYY-MM-DD': { ayahs: number, minutes: number } }
    };
}

const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

export function loadReadingStats() {
    try {
        const raw = safeStorage.getItem(STATS_STORAGE_KEY);
        if (!raw) return createDefaultStats();
        const parsed = JSON.parse(raw);
        const cleanLog = {};
        if (parsed?.dailyLog && typeof parsed.dailyLog === 'object' && !Array.isArray(parsed.dailyLog)) {
            for (const [k, v] of Object.entries(parsed.dailyLog)) {
                if (!DATE_KEY_RE.test(k) || !v || typeof v !== 'object') continue;
                cleanLog[k] = {
                    ayahs: Math.max(0, Number(v.ayahs) || 0),
                    minutes: Math.max(0, Number(v.minutes) || 0)
                };
            }
        }
        return {
            dailyGoalAyahs: (Number(parsed?.dailyGoalAyahs) >= 5 && Number(parsed?.dailyGoalAyahs) <= 500)
                ? Math.round(Number(parsed.dailyGoalAyahs))
                : 20,
            dailyLog: cleanLog
        };
    } catch {
        return createDefaultStats();
    }
}

export function saveReadingStats(stats) {
    safeStorage.setItem(STATS_STORAGE_KEY, JSON.stringify(stats || createDefaultStats()));
}

export function recordActivity(stats, { ayahsDelta = 0, minutesDelta = 0 } = {}, now = Date.now()) {
    const base = stats || createDefaultStats();
    const key = getTodayDateKey(now);
    const prev = base.dailyLog?.[key] || { ayahs: 0, minutes: 0 };
    const aDelta = Number(ayahsDelta) || 0;
    const mDelta = Number(minutesDelta) || 0;
    const nextLog = {
        ...base.dailyLog,
        [key]: {
            ayahs: Math.max(0, (Number(prev.ayahs) || 0) + aDelta),
            minutes: Math.max(0, Math.round(((Number(prev.minutes) || 0) + mDelta) * 10) / 10)
        }
    };
    // Keep up to 366 days so full-year streaks stay accurate while localStorage stays tiny (~15 KB)
    const keys = Object.keys(nextLog).filter(k => DATE_KEY_RE.test(k)).sort();
    if (keys.length > 366) {
        keys.slice(0, keys.length - 366).forEach(k => delete nextLog[k]);
    }
    return { ...base, dailyLog: nextLog };
}

export function computeStreak(dailyLog, now = Date.now()) {
    if (!dailyLog || typeof dailyLog !== 'object') return 0;
    const hasActivity = (key) => {
        const e = dailyLog[key];
        return !!e && ((Number(e.ayahs) || 0) > 0 || (Number(e.minutes) || 0) > 0);
    };

    // Step backward by local calendar date anchored at noon (DST-proof across 23h/25h days)
    const cursor = new Date(now);
    cursor.setHours(12, 0, 0, 0);
    if (!hasActivity(getTodayDateKey(cursor.getTime()))) {
        cursor.setDate(cursor.getDate() - 1);
    }
    let streak = 0;

    for (let i = 0; i < 365; i++) {
        const k = getTodayDateKey(cursor.getTime());
        if (hasActivity(k)) {
            streak++;
            cursor.setDate(cursor.getDate() - 1);
        } else {
            break;
        }
    }
    return streak;
}

export function computeHatimPlan(readAyahs = 0, dailyGoalAyahs = 20) {
    const clampedRead = Math.max(0, Math.min(TOTAL_QURAN_AYAHS, Number(readAyahs) || 0));
    const remainingAyahs = TOTAL_QURAN_AYAHS - clampedRead;
    const goal = Math.max(5, Number(dailyGoalAyahs) || 20);
    const estimatedDays = remainingAyahs === 0 ? 0 : Math.ceil(remainingAyahs / goal);
    const remainingPages = Math.ceil((remainingAyahs / TOTAL_QURAN_AYAHS) * TOTAL_MUSHAF_PAGES);
    const pagesPerDayFor30Days = remainingPages === 0 ? 0 : Math.max(1, Math.ceil(remainingPages / 30));

    return {
        remainingAyahs,
        remainingPages,
        estimatedDays,
        pagesPerDayFor30Days
    };
}
