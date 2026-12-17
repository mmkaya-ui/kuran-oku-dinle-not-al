import { describe, it, expect } from 'vitest';
import {
    DEFAULT_SHARE_OPTIONS,
    SHARE_CARD_FRAMES,
    SHARE_CARD_PATTERNS,
    SHARE_CARD_THEMES,
    SHARE_CARD_FORMATS,
    cleanShareOptions,
    wrapTextLines,
    renderAyahShareCanvas
} from '../../src/quran/shareCardGenerator.js';

describe('shareCardGenerator', () => {
    it('keeps the first themes and formats (people have them remembered) and offers more', () => {
        expect(Object.keys(SHARE_CARD_THEMES).slice(0, 3)).toEqual(['emerald', 'parchment', 'night']);
        expect(Object.keys(SHARE_CARD_THEMES).length).toBeGreaterThanOrEqual(8);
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

    const recordingCanvas = () => {
        const texts = [];
        const calls = { fillRect: 0, drawImage: 0 };
        let size = 30;
        const ctx = new Proxy({
            createLinearGradient: () => ({ addColorStop: () => {} }),
            measureText: (t) => ({ width: String(t || '').length * size * 0.52 }),
            fillText: (text, x, y) => { texts.push({ text, x, y }); },
            fillRect: () => { calls.fillRect++; },
            drawImage: () => { calls.drawImage++; }
        }, {
            get: (target, key) => (key in target ? target[key] : () => {}),
            set: (target, key, value) => {
                if (key === 'font') size = Number(/(\d+)px/.exec(value)[1]);
                return true;
            }
        });
        return { canvas: { getContext: () => ctx }, texts, calls };
    };
    const verse = { arabic: 'اللَّهُ لَا إِلَٰهَ', meal: 'Örnek meal', transliteration: 'Allâhu lâ ilâhe', surahName: 'Bakara', surahNumber: 2, ayahNumber: 255 };

    it('writes the address of the verse on every possible card', () => {
        for (const themeId of Object.keys(SHARE_CARD_THEMES)) {
            for (const formatId of Object.keys(SHARE_CARD_FORMATS)) {
                for (const patternId of Object.keys(SHARE_CARD_PATTERNS)) {
                    for (const frameId of Object.keys(SHARE_CARD_FRAMES)) {
                        const { canvas, texts } = recordingCanvas();
                        renderAyahShareCanvas(canvas, { ...verse, themeId, formatId, patternId, frameId });
                        expect(texts.map(t => t.text)).toContain('kurantalebesi.org/a/2/255');
                        expect(texts.every(t => t.y > 0 && t.y < canvas.height)).toBe(true);
                    }
                }
            }
        }
    });

    it('shows only the chosen texts, the own note and the own photo', () => {
        const { canvas, texts, calls } = recordingCanvas();
        renderAyahShareCanvas(canvas, { ...verse, showArabic: false, showTransliteration: true, showMeal: false, note: 'Hayırlı cumalar', photo: { width: 800, height: 600 } });
        const all = texts.map(t => t.text).join(' | ');
        expect(all).toContain('Allâhu lâ ilâhe');
        expect(all).toContain('Hayırlı cumalar');
        expect(all).not.toContain('Örnek meal');
        expect(all).not.toContain('Meali •'); // no translation on the card, so no translator is named
        expect(calls.drawImage).toBe(1);
    });

    it('says when a verse had to be shortened', () => {
        const { canvas } = recordingCanvas();
        expect(renderAyahShareCanvas(canvas, verse).shortened).toBe(false);
        expect(renderAyahShareCanvas(canvas, { ...verse, meal: 'uzun metin '.repeat(900) }).shortened).toBe(true);
    });

    it('survives damaged remembered choices', () => {
        expect(cleanShareOptions(null)).toEqual(DEFAULT_SHARE_OPTIONS);
        expect(cleanShareOptions('x')).toEqual(DEFAULT_SHARE_OPTIONS);
        expect(cleanShareOptions({ showQr: true })).toEqual(DEFAULT_SHARE_OPTIONS); // a choice that no longer exists
        expect(cleanShareOptions({ themeId: 'constructor', formatId: 7, align: {} })).toMatchObject({ themeId: 'emerald', formatId: 'square', align: 'center' });
        expect(cleanShareOptions({ showArabic: false, showMeal: false, showTransliteration: false }).showMeal).toBe(true);
    });
});
