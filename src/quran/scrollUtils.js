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
let jumpLanding = null;
let glide = null; // the smooth scroll of the app itself that is under way: { top, distance, until }

export function isMobileViewport() {
    return typeof window !== 'undefined' && window.innerWidth < 768;
}

export function markProgrammaticScroll(ms = 650) {
    programmaticScrollUntil = Math.max(programmaticScrollUntil, Date.now() + ms);
}

export function clearProgrammaticScroll() {
    programmaticScrollUntil = 0;
    glide = null;
}

export function isProgrammaticScrollActive() {
    return Date.now() < programmaticScrollUntil;
}

export function markUserManualScroll(ms = 2500) {
    userManualScrollUntil = Math.max(userManualScrollUntil, Date.now() + ms);
}

export function isUserManualScrollRecent() {
    return Date.now() < userManualScrollUntil;
}

export function clearUserManualScroll() {
    userManualScrollUntil = 0;
}

/**
 * The place an instant jump of the app itself ended at, told once. An iPhone busy drawing a long surah reports such a
 * jump only after more than half a second, when the time guard is over; the place still shows that nobody scrolled.
 */
export function takeJumpLanding() {
    const landing = jumpLanding;
    jumpLanding = null;
    return landing && Date.now() < landing.until ? landing.top : null;
}

/**
 * Is the page on its way to where the app itself is smoothly scrolling it? On a slow phone that takes far longer than
 * the time guard allows for. Over once it is there, or moves away from there (somebody else scrolls).
 */
export function isGliding(y) {
    if (!glide) return false;
    const distance = Math.abs(y - glide.top);
    if (Date.now() > glide.until || distance > glide.distance + 4) {
        glide = null;
        return false;
    }
    glide.distance = distance;
    if (distance <= 2) glide = null;
    return true;
}

export function isGlideUnderWay() {
    const main = document.getElementById('main-scroll');
    return !!(glide && main && Date.now() <= glide.until && Math.abs(main.scrollTop - glide.top) > 2);
}

export function registerMobileHeaderHandler(fn) {
    mobileHeaderHandler = typeof fn === 'function' ? fn : null;
    return () => {
        if (mobileHeaderHandler === fn) mobileHeaderHandler = null;
    };
}

export function requestMobileHeaderHidden(hidden, opts = {}) {
    if (typeof mobileHeaderHandler === 'function') {
        return Boolean(mobileHeaderHandler(hidden, opts));
    }
    return false;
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
    bottomInset = 24,
    allowScrollUp = false
}) {
    const safeTop = containerTopInViewport + topInset;
    const safeBottom = containerTopInViewport + containerHeight - bottomInset;

    if (!allowScrollUp) {
        if (wordBottomInViewport <= safeBottom) return null;
    } else if (wordTopInViewport >= safeTop && wordBottomInViewport <= safeBottom) {
        return null;
    }

    const visibleHeight = Math.max(80, safeBottom - safeTop);
    const targetOffsetFromContainerTop = topInset + Math.min(48, Math.round(visibleHeight * 0.15));
    const wordAbsTop = containerScrollTop + (wordTopInViewport - containerTopInViewport);
    const desired = wordAbsTop - targetOffsetFromContainerTop;
    const maxScroll = Math.max(0, scrollHeight - containerHeight);
    const clamped = Math.round(Math.max(0, Math.min(maxScroll, desired)));

    if (!allowScrollUp && clamped <= containerScrollTop) {
        return null;
    }
    return clamped;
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

function measureTopOcclusion(baseTop, { assumingHeaderHidden = false } = {}) {
    if (typeof document === 'undefined' || typeof window === 'undefined') {
        return baseTop + 8;
    }

    let headerSafeTop = 0;
    const headerEl = document.querySelector('#quran-root > div > header');
    if (headerEl) {
        const computedPadTop = parseFloat(window.getComputedStyle?.(headerEl)?.paddingTop);
        if (Number.isFinite(computedPadTop) && computedPadTop > 0) {
            headerSafeTop = computedPadTop;
        }
    }

    let visibleTop = baseTop + (isMobileViewport() ? Math.round(headerSafeTop) : 0) + 8;

    if (!assumingHeaderHidden) {
        if (isMobileViewport() && headerEl && !headerEl.classList.contains('quran-header-hidden')) {
            const hRect = headerEl.getBoundingClientRect();
            if (hRect.height > 0 && hRect.bottom > baseTop + 4) {
                visibleTop = Math.max(visibleTop, Math.round(hRect.bottom) + 8);
            }
        }
        const surahBar = document.querySelector('#main-scroll [data-testid="mobile-surah-bar"]');
        if (surahBar && !surahBar.classList.contains('pointer-events-none')) {
            const sRect = surahBar.getBoundingClientRect();
            if (sRect.height > 0 && sRect.bottom > baseTop + 4) {
                visibleTop = Math.max(visibleTop, Math.round(sRect.bottom) + 6);
            }
        }
    }

    return visibleTop;
}

export function measureMobileTopBarInset(containerRect, assumingHidden = false) {
    if (typeof document === 'undefined' || !containerRect) return 10;
    const occludedTop = measureTopOcclusion(containerRect.top, { assumingHeaderHidden: assumingHidden });
    return Math.min(280, Math.max(10, Math.round(occludedTop - containerRect.top)));
}

export function measureUnobstructedBand(container, { assumingHeaderHidden = false } = {}) {
    const fallbackHeight = container?.clientHeight || (typeof window !== 'undefined' ? window.innerHeight : 0) || 0;
    const containerRect = container?.getBoundingClientRect?.() || {
        top: 0,
        bottom: fallbackHeight,
        height: fallbackHeight
    };
    const containerHeight = container?.clientHeight || containerRect.height || fallbackHeight;

    if (typeof document === 'undefined' || typeof window === 'undefined') {
        return {
            containerRect,
            visibleTop: containerRect.top + 8,
            visibleBottom: containerRect.top + containerHeight - 8
        };
    }

    const vv = window.visualViewport;
    const viewportTop = vv ? vv.offsetTop : 0;
    const viewportBottom = vv ? (vv.offsetTop + vv.height) : window.innerHeight;

    const baseTop = Math.max(containerRect.top, viewportTop);
    const baseBottom = Math.min(containerRect.top + containerHeight, viewportBottom);

    const visibleTop = measureTopOcclusion(baseTop, { assumingHeaderHidden });

    let visibleBottom = baseBottom - 4;
    const playerEl = document.querySelector('#quran-root [role="region"][aria-label="Ses çalar"]');
    if (playerEl) {
        const pRect = playerEl.getBoundingClientRect();
        if (pRect.height > 0 && pRect.top < baseBottom) {
            visibleBottom = Math.min(visibleBottom, Math.round(pRect.top) - 4);
        }
    }

    const minSafeBottom = Math.min(baseBottom - 4, visibleTop + 40);
    if (visibleBottom < minSafeBottom) {
        visibleBottom = minSafeBottom;
    }

    return { containerRect, visibleTop, visibleBottom };
}

export function scrollMainTo(top, { behavior = 'auto', guardMs } = {}) {
    if (typeof document === 'undefined') return false;
    const mainScroll = document.getElementById('main-scroll');
    if (!mainScroll) return false;
    const clampedTarget = Math.max(0, Number(top) || 0);
    if (Math.abs((mainScroll.scrollTop || 0) - clampedTarget) <= 2) {
        if (behavior === 'smooth' || !isGlideUnderWay()) return false;
        // Already there, but only because a smooth scroll has not drawn its first picture yet: a small step ends it
        mainScroll.scrollTo({ top: clampedTarget > 0 ? clampedTarget - 1 : 1, behavior: 'auto' });
    }
    markProgrammaticScroll(guardMs ?? (behavior === 'smooth' ? 500 : 350));
    scrollContainer(mainScroll, clampedTarget, behavior);
    return true;
}

/** To the top at once, ending a smooth scroll that is still on its way to a verse of what was shown before. */
export function resetMainScroll() {
    const mainScroll = document.getElementById('main-scroll');
    if (mainScroll) scrollContainer(mainScroll, 0, 'auto');
}

/** Scrolls and notes where to, so that the scroll events that follow are not taken for the reader's own scrolling. */
function scrollContainer(container, top, behavior) {
    const goal = Math.max(0, Math.min(top, container.scrollHeight - container.clientHeight));
    const smooth = behavior === 'smooth';
    glide = smooth ? { top: goal, distance: Math.abs(container.scrollTop - goal), until: Date.now() + 5000 } : null;
    container.scrollTo({ top, behavior });
    jumpLanding = smooth ? null : { top: container.scrollTop || 0, until: Date.now() + 5000 };
}

let openedAyahTimer = null;

/** Frames the verse that was just opened for two seconds. An attribute, because React puts its own class list back. */
export function markOpenedAyah(el) {
    if (!el) return;
    clearTimeout(openedAyahTimer);
    document.querySelectorAll('[data-just-opened]').forEach(old => old.removeAttribute('data-just-opened'));
    el.setAttribute('data-just-opened', '');
    openedAyahTimer = setTimeout(() => el.removeAttribute('data-just-opened'), 2200);
}

export function scrollToAyahElement(el, { behavior = 'smooth', isAutoFollow = false, preferTop } = {}) {
    if (!el || typeof document === 'undefined') return null;
    const container = document.getElementById('main-scroll');
    if (!container) {
        el.scrollIntoView({ behavior, block: 'start' });
        return null;
    }

    clearUserManualScroll();

    const isInlineFlow = el.tagName === 'SPAN';
    const resolvedPreferTop = preferTop !== undefined ? preferTop : !isInlineFlow;

    const containerRect = container.getBoundingClientRect();
    const elRect = el.getBoundingClientRect();
    const elTop = container.scrollTop + (elRect.top - containerRect.top);

    const shouldHideMobileHeader = !!(isAutoFollow && isMobileViewport());
    const headerNowHidden = shouldHideMobileHeader
        ? requestMobileHeaderHidden(true, { forceForAutoFollow: true, graceMs: 650 })
        : false;

    const containerHeight = container.clientHeight;
    const topInset = measureMobileTopBarInset(containerRect, headerNowHidden);
    const bottomInset = measurePlayerBottomInset(containerRect, containerHeight);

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
        containerHeight,
        scrollHeight: container.scrollHeight,
        elTop,
        elHeight: elRect.height,
        coreHeight,
        topInset,
        bottomInset,
        preferTop: resolvedPreferTop
    });

    const scrollDelta = Math.abs(targetTop - container.scrollTop);
    if (scrollDelta <= 2) {
        return targetTop;
    }

    const guardMs = Math.min(1800, Math.max(950, 700 + Math.round(scrollDelta * 0.4)));
    markProgrammaticScroll(guardMs);
    scrollContainer(container, targetTop, behavior);
    return targetTop;
}

export function isAnomalousWordJump({
    prevWordIdx,
    nextWordIdx,
    deltaTimeSec = 0,
    isExplicitSeek = false,
    maxStepWords = 12,
    seekTimeThresholdSec = 2.5
} = {}) {
    if (isExplicitSeek) return false;
    if (!Number.isFinite(prevWordIdx) || !Number.isFinite(nextWordIdx)) return false;
    if (Math.abs(deltaTimeSec) >= seekTimeThresholdSec) return false;
    return Math.abs(nextWordIdx - prevWordIdx) > maxStepWords;
}

export function scrollActiveWordIntoView(wordEl, { behavior = 'smooth' } = {}) {
    if (!wordEl || typeof document === 'undefined') return false;
    if (isProgrammaticScrollActive() || isUserManualScrollRecent()) return false;
    const now = Date.now();
    if (now - lastWordScrollAt < 900) return false;

    const container = document.getElementById('main-scroll');
    if (!container) return false;

    const rects = typeof wordEl.getClientRects === 'function'
        ? Array.from(wordEl.getClientRects()).filter(r => r.width > 0 || r.height > 0)
        : [];
    const wordRect = rects.length > 0
        ? {
            top: rects[0].top,
            bottom: rects[rects.length - 1].bottom,
            width: rects[0].width,
            height: rects[rects.length - 1].height
        }
        : wordEl.getBoundingClientRect();
    if (wordRect.height <= 0 && wordRect.width <= 0) return false;

    const currentBand = measureUnobstructedBand(container, { assumingHeaderHidden: false });

    // Only follow along when the verse & Arabic block remain on screen (if user scrolled down to read meal, never pull back up)
    const ayahCard = wordEl.closest('[id^="ayah-"]');
    const arabicSection = wordEl.closest('[data-ayah-section="arabic"]') || wordEl.parentElement;
    const cardRect = ayahCard?.getBoundingClientRect();
    const arabicRect = arabicSection?.getBoundingClientRect();
    if (cardRect && (cardRect.bottom <= currentBand.containerRect.top + 12 || cardRect.top >= currentBand.visibleBottom - 16)) {
        return false;
    }
    if (arabicRect && (arabicRect.bottom <= currentBand.containerRect.top + 12 || arabicRect.top >= currentBand.visibleBottom - 16)) {
        return false;
    }

    // Amiri spans include generous descender padding below the actual Arabic ink; strip it so we trigger only on real overflow
    const descenderPad = Math.min(8, Math.round(wordRect.height * 0.14));
    const effectiveWordBottom = wordRect.bottom - descenderPad;
    if (effectiveWordBottom <= currentBand.visibleBottom) {
        return false;
    }

    const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
    if (maxScroll - container.scrollTop < 12) {
        return false;
    }

    const headerNowHidden = isMobileViewport()
        ? requestMobileHeaderHidden(true, { forceForAutoFollow: true, graceMs: 650 })
        : false;
    const targetBand = measureUnobstructedBand(container, { assumingHeaderHidden: headerNowHidden });

    const topInset = Math.max(8, targetBand.visibleTop - targetBand.containerRect.top);
    const bottomInset = Math.max(8, (targetBand.containerRect.top + container.clientHeight) - targetBand.visibleBottom);

    const targetTop = computeWordFollowScrollTarget({
        containerScrollTop: container.scrollTop,
        containerHeight: container.clientHeight,
        scrollHeight: container.scrollHeight,
        wordTopInViewport: wordRect.top,
        wordBottomInViewport: effectiveWordBottom,
        containerTopInViewport: targetBand.containerRect.top,
        topInset,
        bottomInset,
        allowScrollUp: false
    });

    const scrollDelta = targetTop !== null ? (targetTop - container.scrollTop) : 0;
    if (targetTop === null || scrollDelta < 12) {
        return false;
    }

    lastWordScrollAt = now;
    const guardMs = Math.min(2000, Math.max(900, 700 + Math.round(scrollDelta * 0.4)));
    markProgrammaticScroll(guardMs);
    scrollContainer(container, targetTop, behavior);
    return true;
}
