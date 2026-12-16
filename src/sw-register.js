// Service Worker Registration + User-Controlled PWA Update Bar + One-Time iOS Install Hint

export function shouldReloadOnControllerChange(hadController, userRequestedUpdate) {
    return !!(hadController || userRequestedUpdate);
}

function showUpdateBanner(waitingWorker, onConfirmUpdate) {
    if (!waitingWorker || document.getElementById('sw-update-banner')) return;
    const banner = document.createElement('div');
    banner.id = 'sw-update-banner';
    banner.setAttribute('role', 'status');
    banner.style.cssText = 'position:fixed;top:calc(env(safe-area-inset-top, 0px) + 12px);left:50%;transform:translateX(-50%);z-index:9999;background:#047857;color:#fff;padding:10px 14px 10px 18px;border-radius:99px;font-size:0.8125rem;font-family:Inter,system-ui,sans-serif;display:flex;align-items:center;gap:10px;box-shadow:0 8px 28px rgba(0,0,0,0.28);max-width:calc(100vw - 24px);';
    banner.innerHTML = '<span>Yeni sürüm hazır!</span><button id="sw-update-btn" type="button" style="background:#fff;color:#047857;border:none;border-radius:99px;padding:6px 14px;font-size:0.75rem;font-weight:700;cursor:pointer;white-space:nowrap;">Yenile</button><button id="sw-update-close" type="button" aria-label="Bildirimi kapat" style="background:rgba(255,255,255,0.18);color:#fff;border:none;border-radius:99px;width:28px;height:28px;font-size:0.75rem;font-weight:700;cursor:pointer;display:flex;align-items:center;justify-content:center;">✕</button>';
    document.body.appendChild(banner);

    document.getElementById('sw-update-btn')?.addEventListener('click', () => {
        onConfirmUpdate?.();
        waitingWorker.postMessage({ type: 'SKIP_WAITING' });
        banner.remove();
    });
    document.getElementById('sw-update-close')?.addEventListener('click', () => {
        banner.remove();
    });
}

function maybeShowIosInstallHint() {
    try {
        if (localStorage.getItem('ios_pwa_hint_dismissed') === '1') return;
        const ua = navigator.userAgent || '';
        const isIpadOs = /Macintosh/i.test(ua) && (navigator.maxTouchPoints || 0) > 1;
        const isIos = /iPhone|iPad|iPod/i.test(ua) || isIpadOs;
        const isStandalone = window.navigator.standalone === true || window.matchMedia?.('(display-mode: standalone)')?.matches;
        const isSafari = /Safari/i.test(ua) && !/CriOS|FxiOS|EdgiOS/i.test(ua);
        if (!isIos || !isSafari || isStandalone || navigator.webdriver) return;
        if (document.getElementById('ios-install-hint')) return;

        setTimeout(() => {
            try {
                if (document.getElementById('ios-install-hint') || localStorage.getItem('ios_pwa_hint_dismissed') === '1') return;
                if (document.querySelector('[role="region"][aria-label="Ses çalar"], [data-testid="bulk-selection-bar"]')) return;
                const bar = document.createElement('div');
                bar.id = 'ios-install-hint';
                bar.setAttribute('role', 'region');
                bar.setAttribute('aria-label', 'Ana ekrana ekle ipucu');
                bar.style.cssText = 'position:fixed;bottom:calc(env(safe-area-inset-bottom, 0px) + 14px);left:12px;right:12px;max-width:420px;margin:0 auto;z-index:9990;background:#0f172a;color:#f8fafc;padding:12px 14px;border-radius:16px;font-size:0.75rem;font-family:Inter,system-ui,sans-serif;display:flex;align-items:center;gap:10px;box-shadow:0 10px 30px rgba(0,0,0,0.35);border:1px solid rgba(52,211,153,0.35);';
                bar.innerHTML = '<div style="flex:1;line-height:1.45;"><strong style="color:#34d399;">Uygulama gibi kullan:</strong> Alt bardaki <strong>Paylaş</strong> simgesine dokunup <strong>“Ana Ekrana Ekle”</strong> seçeneğini seçin.</div><button id="ios-hint-dismiss" type="button" aria-label="İpucunu kapat" style="background:rgba(255,255,255,0.14);color:#fff;border:none;border-radius:99px;width:28px;height:28px;font-size:0.8125rem;font-weight:700;cursor:pointer;flex-shrink:0;">✕</button>';
                document.body.appendChild(bar);
                const removeHint = () => {
                    observer.disconnect();
                    bar.remove();
                };
                // Automatically hide the install hint if PlayerBar or BulkSelectionBar opens underneath
                const observer = new MutationObserver(() => {
                    if (document.querySelector('[role="region"][aria-label="Ses çalar"], [data-testid="bulk-selection-bar"]')) {
                        removeHint();
                    }
                });
                observer.observe(document.body, { childList: true, subtree: true });
                document.getElementById('ios-hint-dismiss')?.addEventListener('click', () => {
                    try { localStorage.setItem('ios_pwa_hint_dismissed', '1'); } catch {}
                    removeHint();
                });
            } catch {}
        }, 4000);
    } catch {}
}

export function registerServiceWorker() {
    maybeShowIosInstallHint();

    if (!('serviceWorker' in navigator)) return;
    if (import.meta.env.DEV) return;

    const doRegister = () => {
        const hadController = !!navigator.serviceWorker.controller;
        let userRequestedUpdate = false;
        let lastUpdateCheck = 0;
        const markUserUpdate = () => { userRequestedUpdate = true; };

        const watchInstalling = (worker) => {
            if (!worker) return;
            worker.addEventListener('statechange', () => {
                if (worker.state === 'installed' && navigator.serviceWorker.controller) {
                    showUpdateBanner(worker, markUserUpdate);
                }
            });
        };

        navigator.serviceWorker.register('./sw.js').then((reg) => {
            if (reg.waiting && navigator.serviceWorker.controller) {
                showUpdateBanner(reg.waiting, markUserUpdate);
            }
            if (reg.installing) {
                watchInstalling(reg.installing);
            }

            reg.addEventListener('updatefound', () => {
                watchInstalling(reg.installing);
            });

            document.addEventListener('visibilitychange', () => {
                if (document.visibilityState !== 'visible' || navigator.onLine === false) return;
                const now = Date.now();
                if (now - lastUpdateCheck < 5 * 60 * 1000) return;
                lastUpdateCheck = now;
                reg.update().catch(() => {});
            });
        }).catch(err => console.warn('[SW] Registration failed:', err));

        let refreshing = false;
        navigator.serviceWorker.addEventListener('controllerchange', () => {
            if (!shouldReloadOnControllerChange(hadController, userRequestedUpdate)) return;
            if (!refreshing) { refreshing = true; window.location.reload(); }
        });
    };

    if (document.readyState === 'complete') {
        doRegister();
    } else {
        window.addEventListener('load', doRegister, { once: true });
    }
}
