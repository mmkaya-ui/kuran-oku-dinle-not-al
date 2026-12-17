/**
 * Verse and word timings of a recitation, from Quran.com (this is what makes the word highlight follow the voice).
 * They are not copied to our own site: Quran Foundation allows devices to keep them, refreshed at least weekly.
 */
import { bigCache } from '../lib/storage.js';
import { SURAH_AUDIO_META_CACHE_PREFIX, parseSurahAudioSegments } from './audioRecoveryUtils.js';
import { fetchJsonWithRetry } from './constants.js';

export const QURAN_COM_REFRESH_MS = 7 * 24 * 60 * 60 * 1000;

export const surahAudioMetaKey = (reciterId, surahNumber) => `${SURAH_AUDIO_META_CACHE_PREFIX}${reciterId}_${surahNumber}`;

/** Downloads and stores the timings; null when Quran.com has none for this recitation. */
export async function downloadSurahAudioMeta(reciterId, surahNumber, { signal, retries = 2, timeoutMs = 12000 } = {}) {
    const answer = await fetchJsonWithRetry(
        `https://api.quran.com/api/v4/chapter_recitations/${reciterId}/${surahNumber}?segments=true`,
        { signal, retries, timeoutMs }
    );
    const file = answer?.audio_file;
    if (!file?.audio_url || !Array.isArray(file.timestamps) || file.timestamps.length === 0) return null;
    const meta = {
        reciterId: Number(reciterId),
        surahNumber: Number(surahNumber),
        audioUrl: file.audio_url,
        segments: parseSurahAudioSegments(file.timestamps),
        fetchedAt: Date.now()
    };
    bigCache.set(surahAudioMetaKey(reciterId, surahNumber), meta).catch(() => {});
    ['v3', 'v4'].forEach(old => bigCache.remove(`surah_audio_meta_${old}_${reciterId}_${surahNumber}`).catch(() => {}));
    return meta;
}
