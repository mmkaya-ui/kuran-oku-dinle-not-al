import React, { createContext, useContext } from 'react';
import { useQuranPrefs } from './QuranPrefsContext.jsx';
import { useQuranData } from './QuranDataContext.jsx';
import { useQuranAudio as useQuranAudioEngine } from './useQuranAudio.js';

const QuranAudioContext = createContext(null);

export const QuranAudioProvider = ({ children }) => {
    const prefs = useQuranPrefs();
    const data = useQuranData();
    const audioValue = useQuranAudioEngine({ prefs, data });
    return <QuranAudioContext.Provider value={audioValue}>{children}</QuranAudioContext.Provider>;
};

export const useQuranAudio = () => useContext(QuranAudioContext);
