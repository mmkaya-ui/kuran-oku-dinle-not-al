/**
 * Composed Quran Provider — separates Preferences, Data, and Audio into
 * independent memoized contexts so high-frequency playback/timer updates
 * never force unnecessary re-renders on unrelated components.
 */
import React from 'react';
import { QuranPrefsProvider, useQuranPrefs, useQuranDownload, useQuranToast } from './QuranPrefsContext.jsx';
import { QuranDataProvider, useQuranData } from './QuranDataContext.jsx';
import { QuranAudioProvider, useQuranAudio } from './QuranAudioContext.jsx';

export const QuranProvider = ({ children }) => (
    <QuranPrefsProvider>
        <QuranDataProvider>
            <QuranAudioProvider>
                {children}
            </QuranAudioProvider>
        </QuranDataProvider>
    </QuranPrefsProvider>
);

export { useQuranPrefs, useQuranDownload, useQuranToast, useQuranData, useQuranAudio };
