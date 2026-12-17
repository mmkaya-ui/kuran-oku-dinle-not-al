/**
 * Moves notes, lists and settings from the old web address to the main one.
 * A browser keeps the two addresses strictly apart, so the old page opens the main address in a new window and the
 * two windows hand the data over directly (postMessage). It never goes through a server or into an address bar.
 */
import { SITE_URL, isKnownAddress } from '../lib/site.js';
import { exportFullBackup, importFullBackup } from './fullBackup.js';

const READY = 'kuran-tasi-hazir';
const DATA = 'kuran-tasi-veri';
const DONE = 'kuran-tasi-tamam';
const FAILED = 'kuran-tasi-olmadi';
const DONE_KEY = 'quran_address_moved_v1';
const WAIT_MS = 45000;

export const wasMoved = () => { try { return localStorage.getItem(DONE_KEY) === '1'; } catch { return false; } };

/** Old address: must be called directly from a click, otherwise the browser blocks the new window. */
export function sendToMainAddress() {
    const target = window.open(`${SITE_URL}/?tasi=1`, '_blank');
    return new Promise((resolve, reject) => {
        if (!target) { reject(new Error('Yeni pencere açılamadı')); return; }
        const finish = (settle, value) => {
            clearTimeout(timer);
            window.removeEventListener('message', onMessage);
            settle(value);
        };
        const onMessage = async (event) => {
            if (event.origin !== SITE_URL || event.source !== target) return;
            if (event.data?.type === READY) {
                try {
                    target.postMessage({ type: DATA, payload: await exportFullBackup() }, SITE_URL);
                } catch (err) {
                    finish(reject, err);
                }
            } else if (event.data?.type === DONE) {
                try { localStorage.setItem(DONE_KEY, '1'); } catch {}
                finish(resolve, event.data.summary);
            } else if (event.data?.type === FAILED) {
                finish(reject, new Error('Veriler yeni adrese yazılamadı'));
            }
        };
        const timer = setTimeout(() => finish(reject, new Error('Yeni pencere cevap vermedi')), WAIT_MS);
        window.addEventListener('message', onMessage);
    });
}

function showPanel() {
    const panel = document.createElement('div');
    panel.setAttribute('role', 'status');
    panel.dataset.testid = 'transfer-panel';
    panel.style.cssText = 'position:fixed;inset:0;z-index:10000;background:#064e3b;color:#fff;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:20px;padding:24px;text-align:center;font:600 17px/1.5 Inter,system-ui,sans-serif';
    const text = document.createElement('p');
    text.style.maxWidth = '30rem';
    panel.append(text);
    document.body.append(panel);
    return {
        say(message) { text.textContent = message; },
        offerToOpen() {
            const button = document.createElement('button');
            button.type = 'button';
            button.textContent = 'Uygulamayı aç';
            button.style.cssText = 'background:#fff;color:#047857;border:0;border-radius:99px;padding:12px 26px;font:700 15px Inter,system-ui,sans-serif;cursor:pointer';
            button.onclick = () => window.location.replace('./');
            panel.append(button);
        }
    };
}

/** Main address: opened by the old one with ?tasi=1. Takes the data over, only from our own addresses. */
export function receiveFromOldAddress() {
    if (!new URLSearchParams(window.location.search).has('tasi')) return;
    const opener = window.opener;
    const panel = showPanel();
    const explain = () => {
        panel.say('Eski adresle bağlantı kurulamadı. Eski adreste “Dosya olarak indir” deyin, sonra burada Ayarlar > Yedekten Geri Yükle ile o dosyayı seçin.');
        panel.offerToOpen();
    };
    if (!opener) { explain(); return; }

    panel.say('Notlarınız ve listeleriniz taşınıyor...');
    const timer = setTimeout(() => { window.removeEventListener('message', onMessage); explain(); }, WAIT_MS);
    async function onMessage(event) {
        if (event.source !== opener || !isKnownAddress(event.origin) || event.data?.type !== DATA) return;
        clearTimeout(timer);
        window.removeEventListener('message', onMessage);
        try {
            const result = await importFullBackup(event.data.payload, { keepExisting: true });
            const summary = { notes: result.restoredNotes, playlists: result.restoredPlaylists };
            opener.postMessage({ type: DONE, summary }, event.origin);
            panel.say(`Taşındı ✓ ${summary.notes} not ve ${summary.playlists} liste artık burada. Bundan sonra bu adresi kullanın: ${window.location.host}`);
        } catch (err) {
            console.error('[Transfer]', err);
            opener.postMessage({ type: FAILED }, event.origin);
            panel.say('Veriler yazılamadı. Cihazda yer açıp yeniden deneyin. Eski adresteki notlarınız yerinde duruyor.');
        }
        panel.offerToOpen();
    }
    window.addEventListener('message', onMessage);
    opener.postMessage({ type: READY }, '*'); // carries nothing; the data is accepted from our own addresses only
}
