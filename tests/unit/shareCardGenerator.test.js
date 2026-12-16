import { describe, it, expect } from 'vitest';
import {
    SHARE_CARD_THEMES,
    SHARE_CARD_FORMATS,
    wrapTextLines,
    renderAyahShareCanvas
} from '../../src/quran/shareCardGenerator.js';

describe('shareCardGenerator', () => {
    it('defines emerald, parchment, and night themes plus square & story formats', () => {
        expect(Object.keys(SHARE_CARD_THEMES)).toEqual(['emerald', 'parchment', 'night']);
        expect(SHARE_CARD_FORMATS.square).toMatchObject({ width: 1080, height: 1080 });
        expect(SHARE_CARD_FORMATS.story).toMatchObject({ width: 1080, height: 1920 });
    });

    it('wraps text cleanly according to measured pixel width', () => {
        const measure = (s) => s.length * 10;
        const lines = wrapTextLines('Hamd alemlerin Rabbi Allah a mahsustur', 150, measure, 10);
        expect(lines.length).toBeGreaterThan(1);
        lines.forEach(line => {
            expect(measure(line)).toBeLessThanOrEqual(150);
        });
    });

    it('truncates with ellipsis when exceeding maxLines and handles empty input', () => {
        const measure = (s) => s.length * 10;
        const longText = 'kelime '.repeat(40).trim();
        const lines = wrapTextLines(longText, 120, measure, 3);
        expect(lines).toHaveLength(3);
        expect(lines[2].endsWith('…')).toBe(true);
        expect(wrapTextLines('   ', 120, measure, 3)).toEqual([]);
        // Never collapses to a lone ellipsis even on a single very long token
        const singleLong = wrapTextLines('cokuzunkelime1234567890 baska', 80, measure, 1);
        expect(singleLong[0]).not.toBe('…');
        expect(singleLong[0].length).toBeGreaterThan(1);
    });

    it('fits extremely long ayahs (e.g. Bakara 282) strictly inside frame without header/footer overlap', () => {
        const drawnTexts = [];
        let currentFontSize = 30;
        const mockCtx = {
            createLinearGradient: () => ({ addColorStop: () => {} }),
            fillRect: () => {},
            beginPath: () => {},
            moveTo: () => {},
            lineTo: () => {},
            quadraticCurveTo: () => {},
            closePath: () => {},
            fill: () => {},
            stroke: () => {},
            set font(val) {
                const m = String(val).match(/(\d+)px/);
                if (m) currentFontSize = parseInt(m[1], 10);
            },
            get font() { return `${currentFontSize}px sans-serif`; },
            measureText: (t) => ({ width: String(t || '').length * currentFontSize * 0.52 }),
            fillText: (text, x, y) => { drawnTexts.push({ text, x, y, fontSize: currentFontSize }); }
        };
        const mockCanvas = { width: 0, height: 0, getContext: () => mockCtx };

        const longArabic = 'يَا أَيُّهَا الَّذِينَ آمَنُوا إِذَا تَدَايَنتُم بِدَيْنٍ إِلَىٰ أَجَلٍ مُّسَمًّى فَاكْتُبُوهُ '.repeat(14).trim();
        const longMeal = 'Ey iman edenler! Belirli bir süre için birbirinize borçlandığınız zaman bunu yazın. Aranızda bir yazıcı adaletle yazsın. '.repeat(14).trim();

        for (const formatId of ['square', 'story']) {
            drawnTexts.length = 0;
            renderAyahShareCanvas(mockCanvas, {
                arabic: longArabic,
                meal: longMeal,
                surahName: 'Bakara',
                ayahNumber: 282,
                themeId: 'emerald',
                formatId
            });
            const headerY = drawnTexts[0].y;
            const footerY = drawnTexts[drawnTexts.length - 1].y;
            // All body lines (between header and footer) must stay strictly below header and above footer!
            const bodyDraws = drawnTexts.slice(1, -2);
            expect(bodyDraws.length).toBeGreaterThan(4);
            for (const d of bodyDraws) {
                expect(d.y).toBeGreaterThan(headerY + 30);
                expect(d.y).toBeLessThan(footerY - 30);
            }
        }
    });
});
