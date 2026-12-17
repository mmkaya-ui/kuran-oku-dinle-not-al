/**
 * App entry point — Standalone Kuran Talebesi PWA.
 * Note: ./lib/quranRouter.js initializes on import before QuranApp.jsx mounts React.
 */
import './styles.css';
import { initErrorReports } from './lib/errorReport.js';
import { initQuranRouter } from './lib/quranRouter.js';
import { migrateFromLocalStorage } from './lib/storage.js';
import { initWakeLockManager } from './lib/wakeLock.js';
import { registerServiceWorker } from './sw-register.js';
import './quran/QuranApp.jsx';

initErrorReports();
initQuranRouter();

// Opened by the old web address to take over its notes and lists
if (/[?&]tasi\b/.test(window.location.search)) {
    import('./quran/addressTransfer.js').then(m => m.receiveFromOldAddress());
}

// Run one-time storage migration in the background
migrateFromLocalStorage().catch(err => console.warn('[main] migration failed', err));

initWakeLockManager();
registerServiceWorker();
