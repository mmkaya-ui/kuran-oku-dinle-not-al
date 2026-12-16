/**
 * App entry point — Standalone Kuran Talebesi PWA.
 * Note: ./lib/quranRouter.js initializes on import before QuranApp.jsx mounts React.
 */
import './styles.css';
import { initQuranRouter } from './lib/quranRouter.js';
import { migrateFromLocalStorage } from './lib/storage.js';
import { initWakeLockManager } from './lib/wakeLock.js';
import { registerServiceWorker } from './sw-register.js';
import './quran/QuranApp.jsx';

initQuranRouter();

// Run one-time storage migration in the background
migrateFromLocalStorage().catch(err => console.warn('[main] migration failed', err));

initWakeLockManager();
registerServiceWorker();
