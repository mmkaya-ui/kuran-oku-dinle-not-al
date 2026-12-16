import { describe, it, expect } from 'vitest';
import {
    computeAyahScrollTarget,
    computeWordFollowScrollTarget,
    markUserManualScroll,
    isUserManualScrollRecent,
    clearUserManualScroll,
    isAnomalousWordJump
} from '../../src/quran/scrollUtils.js';

describe('scrollUtils — viewport-aware ayah & word scroll math', () => {
    it('positions a normal AyahCard cleanly between topInset and PlayerBar bottomInset', () => {
        // Viewport main-scroll height = 650, PlayerBar reserves 145px bottomInset, topInset = 10px
        // Visible band = [10, 505] -> 495px tall. Card height = 340px starts at elTop = 1200.
        const target = computeAyahScrollTarget({
            containerHeight: 650,
            scrollHeight: 4000,
            elTop: 1200,
            elHeight: 340,
            coreHeight: 310,
            topInset: 10,
            bottomInset: 145,
            preferTop: true
        });
        // Visual card top = 1200 - target; visual card bottom = (1200 - target) + 340 <= 650 - 145 (505)
        const visualTop = 1200 - target;
        const visualBottom = visualTop + 340;
        expect(visualTop).toBeGreaterThanOrEqual(10);
        expect(visualBottom).toBeLessThanOrEqual(505);
    });

    it('anchors tall AyahCard strictly to topInset when taller than visible band so Arabic + Okunuş are never cut off', () => {
        // Card height = 780px (> visibleHeight 480px); elTop = 900
        const target = computeAyahScrollTarget({
            containerHeight: 640,
            scrollHeight: 5000,
            elTop: 900,
            elHeight: 780,
            coreHeight: 360,
            topInset: 12,
            bottomInset: 148,
            preferTop: true
        });
        const visualTop = 900 - target;
        // Core height (360) <= visibleHeight (480), so Arabic+Okunuş+1st meal stay completely unobstructed!
        expect(visualTop).toBeGreaterThanOrEqual(12);
        expect(visualTop + 360).toBeLessThanOrEqual(640 - 148);
    });

    it('anchors giant AyahCard (even coreHeight > visibleHeight) right at elTop - topInset', () => {
        const target = computeAyahScrollTarget({
            containerHeight: 600,
            scrollHeight: 5000,
            elTop: 1500,
            elHeight: 1100,
            coreHeight: 750,
            topInset: 10,
            bottomInset: 140,
            preferTop: true
        });
        expect(target).toBe(1490);
    });

    it('centers compact inline Flow spans cleanly inside the unobstructed band', () => {
        const target = computeAyahScrollTarget({
            containerHeight: 650,
            scrollHeight: 3000,
            elTop: 1200,
            elHeight: 40,
            topInset: 10,
            bottomInset: 140,
            preferTop: false
        });
        // Visible band [10, 510], center = 260, span center = 20 -> desired = 1200 - (10 + (500 - 40)/2) = 960
        expect(target).toBe(960);
    });

    it('clamps computeAyahScrollTarget safely within [0, scrollHeight - containerHeight]', () => {
        expect(computeAyahScrollTarget({
            containerHeight: 700,
            scrollHeight: 3000,
            elTop: 20,
            elHeight: 200,
            topInset: 10,
            bottomInset: 140
        })).toBe(0);

        expect(computeAyahScrollTarget({
            containerHeight: 700,
            scrollHeight: 1500,
            elTop: 1200,
            elHeight: 200,
            topInset: 10,
            bottomInset: 140
        })).toBe(800);
    });

    it('skips word-follow scrolling when active word is already inside [safeTop, safeBottom]', () => {
        const result = computeWordFollowScrollTarget({
            containerScrollTop: 300,
            containerHeight: 650,
            scrollHeight: 4000,
            wordTopInViewport: 180,
            wordBottomInViewport: 220,
            containerTopInViewport: 0,
            topInset: 16,
            bottomInset: 160
        });
        expect(result).toBeNull();
    });

    it('does not scroll prematurely when active word stays above unobstructed bottom', () => {
        // Container [0, 650], bottomInset 160 -> safeBottom = 490; word bottom = 488 stays visible
        const target = computeWordFollowScrollTarget({
            containerScrollTop: 400,
            containerHeight: 650,
            scrollHeight: 4000,
            wordTopInViewport: 445,
            wordBottomInViewport: 488,
            containerTopInViewport: 0,
            topInset: 16,
            bottomInset: 160
        });
        expect(target).toBeNull();
    });

    it('scrolls long ayah forward into upper ~15% of visible band when highlighted word overflows bottom', () => {
        // Container viewport [0, 650], bottomInset 160 -> safeBottom = 490; word sits at [510, 550] behind PlayerBar!
        const target = computeWordFollowScrollTarget({
            containerScrollTop: 400,
            containerHeight: 650,
            scrollHeight: 4000,
            wordTopInViewport: 510,
            wordBottomInViewport: 550,
            containerTopInViewport: 0,
            topInset: 16,
            bottomInset: 160
        });
        expect(target).not.toBeNull();
        expect(target).toBeGreaterThan(400);
        // After scrolling to `target`, new word viewport top = 510 - (target - 400)
        const newWordTop = 510 - (target - 400);
        expect(newWordTop).toBeGreaterThanOrEqual(16);
        expect(newWordTop).toBeLessThanOrEqual(105);
    });

    it('does not pull user back upward by default when user scrolled down to read meal', () => {
        const target = computeWordFollowScrollTarget({
            containerScrollTop: 900,
            containerHeight: 650,
            scrollHeight: 4000,
            wordTopInViewport: -40,
            wordBottomInViewport: 0,
            containerTopInViewport: 0,
            topInset: 16,
            bottomInset: 160
        });
        expect(target).toBeNull();
    });

    it('scrolls back up smoothly only when allowScrollUp is explicitly enabled', () => {
        const target = computeWordFollowScrollTarget({
            containerScrollTop: 900,
            containerHeight: 650,
            scrollHeight: 4000,
            wordTopInViewport: -40,
            wordBottomInViewport: 0,
            containerTopInViewport: 0,
            topInset: 16,
            bottomInset: 160,
            allowScrollUp: true
        });
        expect(target).not.toBeNull();
        expect(target).toBeLessThan(900);
        const newWordTop = -40 + (900 - target);
        expect(newWordTop).toBeGreaterThanOrEqual(16);
        expect(newWordTop).toBeLessThanOrEqual(105);
    });

    it('clears recent manual-scroll suppression immediately when clearUserManualScroll runs', () => {
        markUserManualScroll(2500);
        expect(isUserManualScrollRecent()).toBe(true);
        clearUserManualScroll();
        expect(isUserManualScrollRecent()).toBe(false);
    });

    it('detects anomalous continuous-playback word jumps while allowing intentional seeks and breath repeats', () => {
        // Sudden glitch from word 34 -> 118 within 0.8s continuous playback must be suppressed
        expect(isAnomalousWordJump({ prevWordIdx: 34, nextWordIdx: 118, deltaTimeSec: 0.8 })).toBe(true);
        // Large time seek (e.g. audio scrubbing 36.6s forward from word 12 to 190) must be allowed immediately
        expect(isAnomalousWordJump({ prevWordIdx: 12, nextWordIdx: 190, deltaTimeSec: 36.6 })).toBe(false);
        // Explicit click/tap seek to a word must be allowed immediately regardless of deltaTimeSec
        expect(isAnomalousWordJump({ prevWordIdx: 120, nextWordIdx: 12, deltaTimeSec: 0.2, isExplicitSeek: true })).toBe(false);
        // Genuine reciter breath-pause repetition (48 -> 43) stays well below maxStepWords
        expect(isAnomalousWordJump({ prevWordIdx: 48, nextWordIdx: 43, deltaTimeSec: 0.9 })).toBe(false);
    });
});
