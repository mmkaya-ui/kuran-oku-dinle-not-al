/**
 * Pure recovery & integrity helpers for continuous Surah MP3 playback on mobile
 * background / lockscreen / PWA transitions.
 *
 * Guards against 3 real-world mobile OS / HTTP Range failure modes that otherwise
 * snap playback from mid-surah (e.g. Kehf 35) back to Ayah 1:
 *   1. Premature `ended` fired when a long HTTP Range stream drops mid-file.
 *   2. Silent `<audio>.currentTime` reset to ~0s after OS audio-focus loss,
 *      media-pipeline eviction, or truncated buffer wrap.
 *   3. Stale fallback URL / recovery seeking back to Ayah 1 instead of the
 *      exact current timestamp / ayah.
 */

export const SURAH_AUDIO_META_CACHE_PREFIX = 'surah_audio_meta_v5_';

/**
 * Repairs isolated 1-word and 2-word forced-alignment glitches in Quran.com segment tuples
 * (e.g. Bakara 282 `34 -> 118 -> 36`) while preserving genuine breath-pause repetitions.
 */
export function sanitizeWordSegments(words) {
    if (!Array.isArray(words)) return [];
    const out = words.map(seg => (Array.isArray(seg) ? [...seg] : seg));
    const n = out.length;
    if (n < 3) return out;

    // Pass 1: single-segment spike (e.g. 34 -> 118 -> 36, 7 -> 58 -> 9, 27 -> 8 -> 29)
    for (let i = 1; i <= n - 2; i++) {
        const prev = out[i - 1][0];
        const cur = out[i][0];
        const next = out[i + 1][0];
        if (Math.abs(next - prev) <= 4 && Math.min(Math.abs(cur - prev), Math.abs(cur - next)) >= 4) {
            out[i][0] = next > prev + 1 ? Math.round((prev + next) / 2) : (next >= prev ? next : prev);
        }
    }

    // Pass 2: double-segment spike (e.g. 45 -> 22 -> 23 -> 48, 12 -> 52 -> 53 -> 13)
    for (let i = 1; i <= n - 3; i++) {
        const prev = out[i - 1][0];
        const cur1 = out[i][0];
        const cur2 = out[i + 1][0];
        const next = out[i + 2][0];
        if (
            Math.abs(next - prev) <= 5
            && Math.min(Math.abs(cur1 - prev), Math.abs(cur1 - next)) >= 4
            && Math.min(Math.abs(cur2 - prev), Math.abs(cur2 - next)) >= 4
        ) {
            out[i][0] = Math.round(prev + (next - prev) / 3);
            out[i + 1][0] = Math.round(prev + (2 * (next - prev)) / 3);
        }
    }

    // Pass 3: boundary outlier
    if (out[1][0] <= 3 && out[2][0] <= 4 && out[0][0] >= out[1][0] + 6) {
        out[0][0] = 1;
    }
    if (Math.abs(out[n - 2][0] - out[n - 3][0]) <= 3 && Math.abs(out[n - 1][0] - out[n - 2][0]) >= 6) {
        out[n - 1][0] = out[n - 2][0] + 1;
    }

    return out;
}

export function sanitizeSurahSegments(segments) {
    if (!Array.isArray(segments)) return [];
    return segments.map(seg => (seg && Array.isArray(seg.words) ? { ...seg, words: sanitizeWordSegments(seg.words) } : seg));
}

/**
 * Normalizes Quran.com v4 chapter_recitations timestamps into clean 1-based ayah segments
 * with validated `[wordIndex, startSec, endSec]` word tuples and Afasi-safe ayah boundaries.
 */
export function parseSurahAudioSegments(rawTimestamps) {
    if (!Array.isArray(rawTimestamps) || rawTimestamps.length === 0) return [];
    const segments = rawTimestamps
        .map((t, idx) => {
            const parsedAyahNum = t.verse_key ? parseInt(String(t.verse_key).split(':')[1], 10) : (idx + 1);
            const rawWords = Array.isArray(t.segments)
                ? t.segments
                    .filter(seg => Array.isArray(seg) && seg.length >= 3)
                    .map(([wIdx, sMs, eMs]) => [Number(wIdx), Number(sMs) / 1000, Number(eMs) / 1000])
                    .filter(([wIdx, sSec, eSec]) => wIdx >= 1 && Number.isFinite(sSec) && Number.isFinite(eSec) && eSec >= sSec)
                    .sort((a, b) => a[1] - b[1])
                : [];
            return {
                ayahNum: parsedAyahNum || (idx + 1),
                from: (t.timestamp_from || 0) / 1000,
                to: (t.timestamp_to || 0) / 1000,
                words: sanitizeWordSegments(rawWords)
            };
        })
        .sort((a, b) => a.ayahNum - b.ayahNum);

    // Align ayah start/end boundaries with actual first-word timestamps.
    // Fixes Afasi (reciter 7) where word #1 frequently begins 65ms..615ms BEFORE `timestamp_from`.
    for (let i = 1; i < segments.length; i++) {
        const prev = segments[i - 1];
        const cur = segments[i];
        const firstWordStart = cur.words.length > 0 ? cur.words[0][1] : null;
        const prevLastWordEnd = prev.words.length > 0 ? prev.words[prev.words.length - 1][2] : prev.from;
        if (
            firstWordStart != null
            && firstWordStart < cur.from
            && (cur.from - firstWordStart) <= 1.25
            && firstWordStart >= prevLastWordEnd - 0.05
        ) {
            cur.from = firstWordStart;
            if (prev.to > firstWordStart) prev.to = firstWordStart;
        }
    }

    return segments;
}

export function getExpectedSurahEndSec(segments, audioDuration) {
    if (Array.isArray(segments) && segments.length > 0) {
        const lastSeg = segments[segments.length - 1];
        if (Number.isFinite(lastSeg?.to) && lastSeg.to > 0) return lastSeg.to;
    }
    if (Number.isFinite(audioDuration) && audioDuration > 0) return audioDuration;
    return 0;
}

export function isPrematureSurahEnded({
    currentTime = 0,
    lastKnownTime = 0,
    currentAyahNum = 1,
    segments = null,
    audioDuration = NaN
} = {}) {
    if (!Array.isArray(segments) || segments.length < 3) return false;
    const lastSeg = segments[segments.length - 1];
    const expectedEnd = getExpectedSurahEndSec(segments, audioDuration);
    if (!(expectedEnd > 20)) return false;

    const furthestTime = Math.max(Number(currentTime) || 0, Number(lastKnownTime) || 0);
    if (!Number.isFinite(furthestTime) || furthestTime < 0) return false;

    // Ended well before the final ayah & more than 8 seconds before expected surah end
    return furthestTime < expectedEnd - 8 && Number(currentAyahNum) < Number(lastSeg.ayahNum) - 1;
}

export function isUnexpectedResetToStart({
    currentTime = 0,
    lastKnownTime = 0,
    currentAyahNum = 1,
    segments = null,
    audioDuration = NaN,
    intentionalSeekUntil = 0,
    now = Date.now()
} = {}) {
    if (intentionalSeekUntil && now <= intentionalSeekUntil) return false;
    if (!(Number(lastKnownTime) > 12 && Number(currentAyahNum) > 2)) return false;
    if (!(Number(currentTime) >= 0 && Number(currentTime) < 2.5)) return false;

    const expectedEnd = getExpectedSurahEndSec(segments, audioDuration);
    // If we really reached the very end of the surah, wrapping back to 0 is legitimate
    if (expectedEnd > 0 && Number(lastKnownTime) >= expectedEnd - 10) return false;

    return true;
}

export function computeSurahResumeSec({ lastKnownTime = 0, currentAyahNum = 1, segments = null } = {}) {
    if (Number.isFinite(lastKnownTime) && lastKnownTime > 1.5) {
        return Math.max(0, lastKnownTime - 0.5);
    }
    if (Array.isArray(segments) && currentAyahNum > 1) {
        const seg = segments[currentAyahNum - 1]?.ayahNum === currentAyahNum
            ? segments[currentAyahNum - 1]
            : segments.find(s => Number(s.ayahNum) === Number(currentAyahNum));
        if (seg && Number.isFinite(seg.from) && seg.from > 0) return seg.from;
    }
    return 0;
}
