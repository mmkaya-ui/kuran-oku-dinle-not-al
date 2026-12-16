/**
 * Viewport-aware Quran Scroll & Mobile Header Coordination Utilities
 * - Keeps Arabic, Türkçe Okunuş, and 1st Meal visible above PlayerBar
 * - Handles mobile (<768px) collapsible header gain and avoids scroll feedback loops
 * - Scrolls `#main-scroll` smoothly to keep active highlighted words visible in long ayahs
 */

let programmaticScrollUntil = 0;
let userManualScrollUntil = 0;
let mobileHeaderHandler = null;
let lastWordScrollAt = 0;

export function isMobileViewport() {
    return typeof window !== 'undefined' && window.innerWidth < 768;
}

export function markProgrammaticScroll(ms = 650) {
    programmaticScrollUntil = Math.max(programmaticScrollUntil, Date.now() + ms);
}

export function clearProgrammaticScroll() {
    programmaticScrollUntil = 0;
}

export function isProgrammaticScrollActive() {
    return Date.now() < programmaticScrollUntil;
}

export function markUserManualScroll(ms = 1500) {
    userManualScrollUntil = Math.max(userManualScrollUntil, Date.now() + ms);
}

export function isUserManualScrollRecent() {
    return Date.now() < userManualScrollUntil;
}

export function registerMobileHeaderHandler(fn) {
    mobileHeaderHandler = typeof fn === 'function' ? fn : null;
    return () => {
        if (mobileHeaderHandler === fn) mobileHeaderHandler = null;
    };
}

export function requestMobileHeaderHidden(hidden, opts = {}) {
    if (typeof mobileHeaderHandler === 'function') {
        mobileHeaderHandler(hidden, opts);
    }
}

export function computeAyahScrollTarget({
    containerHeight,
    scrollHeight,
    elTop,
    elHeight,
    coreHeight = 0,
    topInset = 12,
    bottomInset = 16,
    preferTop = true
}) {
    const safeContainerHeight = Math.max(120, Number(containerHeight) || 0);
    const maxScroll = Math.max(0, (Number(scrollHeight) || 0) - safeContainerHeight);
    const visibleHeight = Math.max(100, safeContainerHeight - topInset - bottomInset);

    let desired;
    if (elHeight <= visibleHeight) {
        if (!preferTop) {
            desired = elTop - (topInset + (visibleHeight - elHeight) / 2);
        } else {
            const comfortMargin = Math.min(28, Math.max(0, Math.round((visibleHeight - elHeight) * 0.18)));
            desired = elTop - (topInset + comfortMargin);
        }
    } else if (coreHeight > 0 && coreHeight <= visibleHeight) {
        // Card with optional extra meals/notes is taller than viewport, while Arabic + Okunuş + 1st Meal fit:
        // anchor near topInset so core reading sections stay cleanly unobstructed above PlayerBar
        const coreComfort = Math.min(12, Math.max(0, Math.round((visibleHeight - coreHeight) * 0.1)));
        desired = elTop - (topInset + coreComfort);
    } else {
        // Very tall verse (e.g. Bakara 282): anchor strictly at topInset so Arabic opens right at the top
        desired = elTop - topInset;
    }

    return Math.round(Math.max(0, Math.min(maxScroll, desired)));
}

export function computeWordFollowScrollTarget({
    containerScrollTop,
    containerHeight,
    scrollHeight,
    wordTopInViewport,
    wordBottomInViewport,
    containerTopInViewport,
    topInset = 16,
    bottomInset = 24
}) {
    const safeTop = containerTopInViewport + topInset;
    const safeBottom = containerTopInViewport + containerHeight - bottomInset;

    if (wordTopInViewport >= safeTop && wordBottomInViewport <= safeBottom) {
        return null;
    }

    const visibleHeight = Math.max(80, safeBottom - safeTop);
    const targetOffsetFromContainerTop = topInset + Math.min(84, Math.round(visibleHeight * 0.22));
    const wordAbsTop = containerScrollTop + (wordTopInViewport - containerTopInViewport);
    const desired = wordAbsTop - targetOffsetFromContainerTop;
    const maxScroll = Math.max(0, scrollHeight - containerHeight);

    return Math.round(Math.max(0, Math.min(maxScroll, desired)));
}

export function measurePlayerBottomInset(containerRect, containerHeight = containerRect?.height || 0) {
    if (typeof document === 'undefined' || !containerRect) return 14;
    const playerEl = document.querySelector('#quran-root [role="region"][aria-label="Ses çalar"]');
    if (!playerEl) return 14;
    const pRect = playerEl.getBoundingClientRect();
    if (pRect.height <= 0 || pRect.top >= containerRect.bottom) return 14;
    const overlap = Math.max(0, containerRect.bottom - pRect.top) + 14;
    const maxAllowed = containerHeight > 0 ? Math.round(containerHeight * 0.5) : overlap;
    return Math.min(overlap, maxAllowed);
}

export function measureMobileTopBarInset(containerRect, assumingHidden = false) {
    if (assumingHidden || typeof document === 'undefined' || !containerRect) return 10;
    const surahBar = document.querySelector('#main-scroll [data-testid="mobile-surah-bar"]');
    if (!surahBar) return 10;
    const rect = surahBar.getBoundingClientRect();
    if (rect.height <= 0 || rect.bottom <= containerRect.top + 4) return 10;
    return Math.min(80, Math.max(10, Math.round(rect.bottom - containerRect.top) + 8));
}

function getMobileHeaderGain() {
    if (!isMobileViewport() || typeof document === 'undefined') return 0;
    const headerEl = document.querySelector('#quran-root > div > header');
    if (!headerEl || headerEl.classList.contains('quran-header-hidden')) return 0;
    const h = headerEl.offsetHeight || 0;
    // Wait: if header is pinned (e.g. search focused / Aa menu open), don't claim gain unless it actually hides
    return h;
}

export function scrollMainTo(top, { behavior = 'auto', guardMs } = {}) {
    if (typeof document === 'undefined') return false;
    const mainScroll = document.getElementById('main-scroll');
    if (!mainScroll) return false;
    const clampedTarget = Math.max(0, Number(top) || 0);
    if (Math.abs((mainScroll.scrollTop || 0) - clampedTarget) <= 2) {
        return false;
    }
    markProgrammaticScroll(guardMs ?? (behavior === 'smooth' ? 500 : 120));
    mainScroll.scrollTo({ top: clampedTarget, behavior });
    return true;
}

export function scrollToAyahElement(el, { behavior = 'smooth', isAutoFollow = false, preferTop } = {}) {
    if (!el || typeof document === 'undefined') return null;
    const container = document.getElementById('main-scroll');
    if (!container) {
        el.scrollIntoView({ behavior, block: 'start' });
        return null;
    }

    const isInlineFlow = el.tagName === 'SPAN';
    const resolvedPreferTop = preferTop !== undefined ? preferTop : !isInlineFlow;

    const containerRect = container.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    const elTop = container.scrollTop + (elRect.top - containerRect.top);

    let expectedHeaderGain = 0;
    const shouldHideMobileHeader = !!(isAutoFollow && isMobileViewport());
    if (shouldHideMobileHeader) {
        expectedHeaderGain = getMobileHeaderGain();
        requestMobileHeaderHidden(true, { forceForAutoFollow: true, graceMs: 650 });
        // Verify if header actually hid (might be pinned by search focus / modal)
        const headerEl = document.querySelector('#quran-root > div > header');
        if (headerEl && !headerEl.classList.contains('quran-header-hidden')) {
            // React state update is async; compute target if header will hide (unless pinned by active search)
            const activeTag = document.activeElement?.tagName;
            if (activeTag === 'INPUT' && headerEl.contains(document.activeElement)) {
                expectedHeaderGain = 0;
            }
        }
    }

    const effectiveContainerHeight = container.clientHeight + expectedHeaderGain;
    const topInset = measureMobileTopBarInset(containerRect, shouldHideMobileHeader && expectedHeaderGain > 0);
    const bottomInset = measurePlayerBottomInset(containerRect, effectiveContainerHeight);

    let coreHeight = 0;
    if (!isInlineFlow) {
        const coreEndEl =
            el.querySelector('[data-ayah-section="first-meal"]')
            || el.querySelector('[data-ayah-section="transliteration"]')
            || el.querySelector('[data-ayah-section="arabic"]');
        if (coreEndEl) {
            coreHeight = Math.max(0, coreEndEl.getBoundingClientRect().bottom - elRect.top);
        }
    }

    const targetTop = computeAyahScrollTarget({
        containerHeight: effectiveContainerHeight,
        scrollHeight: container.scrollHeight,
        elTop,
        elHeight: elRect.height,
        coreHeight,
        topInset,
        bottomInset,
        preferTop: resolvedPreferTop
    });

    if (Math.abs(targetTop - container.scrollTop) <= 2) {
        return targetTop;
    }

    markProgrammaticScroll(950);
    container.scrollTo({ top: targetTop, behavior });
    return targetTop;
}

export function scrollActiveWordIntoView(wordEl, { behavior = 'smooth' } = {}) {
    if (!wordEl || typeof document === 'undefined') return false;
    if (isProgrammaticScrollActive() || isUserManualScrollRecent()) return false;
    const now = Date.now();
    if (now - lastWordScrollAt < 420) return false;

    const container = document.getElementById('main-scroll');
    if (!container) return false;

    const containerRect = container.getBoundingClientRect();
    const wordRect = wordEl.getBoundingClientRect();
    if (wordRect.height <= 0 && wordRect.width <= 0) return false;

    const expectedHeaderGain = isMobileViewport() ? getMobileHeaderGain() : 0;
    const effectiveContainerHeight = container.clientHeight + expectedHeaderGain;
    const topInset = measureMobileTopBarInset(containerRect, isMobileViewport() && expectedHeaderGain > 0) + 6;
    const bottomInset = measurePlayerBottomInset(containerRect, effectiveContainerHeight) + 12;

    const targetTop = computeWordFollowScrollTarget({
        containerScrollTop: container.scrollTop,
        containerHeight: effectiveContainerHeight,
        scrollHeight: container.scrollHeight,
        wordTopInViewport: wordRect.top,
        wordBottomInViewport: wordRect.bottom,
        containerTopInViewport: containerRect.top,
        topInset,
        bottomInset
    });

    if (targetTop === null || Math.abs(targetTop - container.scrollTop) < 8) {
        return false;
    }

    if (isMobileViewport()) {
        requestMobileHeaderHidden(true, { forceForAutoFollow: true, graceMs: 550 });
    }

    lastWordScrollAt = now;
    markProgrammaticScroll(750);
    container.scrollTo({ top: targetTop, behavior });
    return true;
}
