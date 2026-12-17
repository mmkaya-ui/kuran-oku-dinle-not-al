/**
 * Draws a verse as a picture on a <canvas> (PNG for WhatsApp, Instagram, Durum...). Nothing leaves the device.
 * The address of the verse is always written on the picture; a QR code can be added.
 */
import { makeQr } from '../lib/qr.js';
import { verseLink, withoutProtocol } from '../lib/site.js';

const dark = (bgStart, bgEnd, border, accentColor, mutedColor) => ({
    bgStart, bgEnd, border, accentColor, mutedColor,
    cardBg: 'rgba(255,255,255,0.06)', arabicColor: '#fefce8', mealColor: '#f1f5f9', swatch: bgStart
});
const light = (bgStart, bgEnd, border, accentColor, mutedColor) => ({
    bgStart, bgEnd, border, accentColor, mutedColor,
    cardBg: 'rgba(255,255,255,0.72)', arabicColor: '#1c1917', mealColor: '#292524', swatch: bgEnd
});

export const SHARE_CARD_THEMES = Object.freeze({
    emerald: { id: 'emerald', label: 'Zümrüt', ...dark('#064e3b', '#022c22', '#34d399', '#fbbf24', '#a7f3d0') },
    parchment: { id: 'parchment', label: 'Krem Mushaf', ...light('#fdf8ee', '#f5ead6', '#b45309', '#047857', '#6f665f') },
    night: { id: 'night', label: 'Gece', ...dark('#0f172a', '#020617', '#f59e0b', '#fbbf24', '#a3b1c6') },
    plain: { id: 'plain', label: 'Sade Beyaz', ...light('#ffffff', '#f8fafc', '#94a3b8', '#0f766e', '#64748b') },
    ocean: { id: 'ocean', label: 'Çini Mavisi', ...dark('#0c4a6e', '#082f49', '#38bdf8', '#fde68a', '#bae6fd') },
    plum: { id: 'plum', label: 'Mürdüm', ...dark('#4a1d4f', '#2b0f30', '#e879f9', '#fcd34d', '#f5d0fe') },
    rose: { id: 'rose', label: 'Gül Kurusu', ...light('#fff5f5', '#fbe0e0', '#be5a6c', '#9f1239', '#7f5b62') },
    clay: { id: 'clay', label: 'Kiremit', ...dark('#7c2d12', '#431407', '#fdba74', '#fde68a', '#fed7aa') }
});

export const SHARE_CARD_FORMATS = Object.freeze({
    square: { id: 'square', label: 'Kare', hint: '1:1', width: 1080, height: 1080 },
    portrait: { id: 'portrait', label: 'Dikey', hint: '4:5', width: 1080, height: 1350 },
    story: { id: 'story', label: 'Durum', hint: '9:16', width: 1080, height: 1920 },
    wide: { id: 'wide', label: 'Yatay', hint: '16:9', width: 1600, height: 900 }
});

export const SHARE_CARD_PATTERNS = Object.freeze({
    none: { id: 'none', label: 'Desensiz' },
    stars: { id: 'stars', label: 'Yıldız' },
    lattice: { id: 'lattice', label: 'Kafes' },
    scales: { id: 'scales', label: 'Pul' }
});

export const SHARE_CARD_FRAMES = Object.freeze({
    double: { id: 'double', label: 'Çift çerçeve' },
    thin: { id: 'thin', label: 'İnce çerçeve' },
    none: { id: 'none', label: 'Çerçevesiz' }
});

export const SHARE_CARD_TEXT_SIZES = Object.freeze({
    small: { id: 'small', label: 'Küçük', scale: 0.84 },
    normal: { id: 'normal', label: 'Normal', scale: 1 },
    large: { id: 'large', label: 'Büyük', scale: 1.22 }
});

export const MAX_SHARE_NOTE_LENGTH = 140;

export const DEFAULT_SHARE_OPTIONS = Object.freeze({
    themeId: 'emerald',
    formatId: 'square',
    patternId: 'none',
    frameId: 'double',
    sizeId: 'normal',
    align: 'center',
    showArabic: true,
    showTransliteration: false,
    showMeal: true,
    showQr: true
});

/** Remembered choices from an older (or damaged) version never break the card. */
export function cleanShareOptions(raw) {
    const o = { ...DEFAULT_SHARE_OPTIONS, ...(raw && typeof raw === 'object' ? raw : {}) };
    const pick = (value, table, fallback) => (Object.hasOwn(table, value) ? value : fallback);
    const out = {
        themeId: pick(o.themeId, SHARE_CARD_THEMES, 'emerald'),
        formatId: pick(o.formatId, SHARE_CARD_FORMATS, 'square'),
        patternId: pick(o.patternId, SHARE_CARD_PATTERNS, 'none'),
        frameId: pick(o.frameId, SHARE_CARD_FRAMES, 'double'),
        sizeId: pick(o.sizeId, SHARE_CARD_TEXT_SIZES, 'normal'),
        align: o.align === 'left' ? 'left' : 'center',
        showArabic: o.showArabic !== false,
        showTransliteration: o.showTransliteration === true,
        showMeal: o.showMeal !== false,
        showQr: o.showQr !== false
    };
    if (!out.showArabic && !out.showTransliteration && !out.showMeal) out.showMeal = true;
    return out;
}

/**
 * Pure word-wrapping helper (unit-testable without real CanvasRenderingContext2D).
 * Guarantees truncated lines never collapse to a lone ellipsis and stay strictly <= maxWidth.
 */
export function wrapTextLines(text, maxWidth, measureWidth, maxLines = 18) {
    const clean = String(text || '').replace(/\s+/g, ' ').trim();
    if (!clean || maxLines <= 0) return [];
    const words = clean.split(' ');
    const allLines = [];
    let current = '';

    for (const word of words) {
        const candidate = current ? `${current} ${word}` : word;
        if (measureWidth(candidate) <= maxWidth || !current) {
            current = candidate;
        } else {
            allLines.push(current);
            current = word;
        }
    }
    if (current) allLines.push(current);

    if (allLines.length <= maxLines) return allLines;

    const result = allLines.slice(0, maxLines);
    let last = result[maxLines - 1];
    // Trim words or trailing characters so `last + '…'` fits within maxWidth without ever producing lone '…'
    while (last.includes(' ') && measureWidth(`${last}…`) > maxWidth) {
        last = last.replace(/\s+\S+$/, '');
    }
    if (measureWidth(`${last}…`) > maxWidth && last.length > 1) {
        while (last.length > 1 && measureWidth(`${last}…`) > maxWidth) {
            last = last.slice(0, -1).trimEnd();
        }
    }
    result[maxLines - 1] = `${last.replace(/[,.;:!?'"“”]+$/, '') || last}…`;
    return result;
}

function drawRoundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
}

/** Repeating ornaments, drawn with plain geometry in the colour of the frame. */
function drawPattern(ctx, patternId, width, height, color) {
    if (patternId === 'none') return;
    ctx.save();
    ctx.globalAlpha = 0.13;
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.beginPath();
    if (patternId === 'stars') {
        const tile = 150;
        const r = 52;
        for (let y = tile / 2; y < height + tile; y += tile) {
            for (let x = tile / 2; x < width + tile; x += tile) {
                for (const turn of [0, Math.PI / 4]) { // two squares make the eight-pointed star
                    for (let k = 0; k <= 4; k++) {
                        const angle = turn + (k * Math.PI) / 2;
                        const px = x + r * Math.cos(angle);
                        const py = y + r * Math.sin(angle);
                        if (k === 0) ctx.moveTo(px, py);
                        else ctx.lineTo(px, py);
                    }
                }
                ctx.moveTo(x + r, y);
                ctx.lineTo(x + tile - r, y);
                ctx.moveTo(x, y + r);
                ctx.lineTo(x, y + tile - r);
            }
        }
    } else if (patternId === 'lattice') {
        const step = 110;
        for (let d = -height; d < width + height; d += step) {
            ctx.moveTo(d, 0);
            ctx.lineTo(d + height, height);
            ctx.moveTo(d + 14, 0);
            ctx.lineTo(d + 14 + height, height);
            ctx.moveTo(d, 0);
            ctx.lineTo(d - height, height);
            ctx.moveTo(d + 14, 0);
            ctx.lineTo(d + 14 - height, height);
        }
    } else {
        const r = 60;
        for (let row = 0; row * r < height + r * 2; row++) {
            for (let x = row % 2 ? 0 : r; x < width + r * 2; x += r * 2) {
                for (const ring of [r, r * 0.66, r * 0.33]) {
                    ctx.moveTo(x - ring, row * r);
                    ctx.arc(x, row * r, ring, Math.PI, 0);
                }
            }
        }
    }
    ctx.stroke();
    ctx.restore();
}

function drawBackground(ctx, theme, width, height, { photo, patternId }) {
    const gradient = ctx.createLinearGradient(0, 0, width, height);
    gradient.addColorStop(0, theme.bgStart);
    gradient.addColorStop(1, theme.bgEnd);
    const photoW = Number(photo?.width) || 0;
    const photoH = Number(photo?.height) || 0;
    if (photoW > 0 && photoH > 0) {
        const scale = Math.max(width / photoW, height / photoH);
        ctx.drawImage(photo, (width - photoW * scale) / 2, (height - photoH * scale) / 2, photoW * scale, photoH * scale);
        ctx.globalAlpha = 0.5; // the theme colour over the photo keeps every text readable
    }
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, width, height);
    ctx.globalAlpha = 1;
    drawPattern(ctx, patternId, width, height, theme.border);
}

function drawFrame(ctx, theme, width, height, pad, frameId, hasPhoto) {
    drawRoundedRect(ctx, pad, pad, width - pad * 2, height - pad * 2, 36);
    if (hasPhoto) {
        ctx.fillStyle = theme.bgEnd;
        ctx.globalAlpha = 0.58;
        ctx.fill();
        ctx.globalAlpha = 1;
    }
    ctx.fillStyle = theme.cardBg;
    ctx.fill();
    if (frameId === 'none') return;
    ctx.strokeStyle = theme.border;
    ctx.lineWidth = frameId === 'double' ? 3 : 1.5;
    ctx.stroke();
    if (frameId !== 'double') return;
    drawRoundedRect(ctx, pad + 14, pad + 14, width - (pad + 14) * 2, height - (pad + 14) * 2, 26);
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.4;
    ctx.stroke();
    ctx.globalAlpha = 1;
}

/** The address (always) and the QR code (when wanted) at the bottom. */
function drawFooter(ctx, theme, { link, credit, showQr, centerX, baseY, qrSize, zoom }) {
    ctx.direction = 'ltr';
    const address = withoutProtocol(link);
    const addressFont = `700 ${Math.round(27 * zoom)}px Inter, system-ui, sans-serif`;
    const creditFont = `500 ${Math.round(21 * zoom)}px Inter, system-ui, sans-serif`;
    if (!showQr) {
        ctx.textAlign = 'center';
        ctx.fillStyle = theme.mutedColor;
        ctx.font = creditFont;
        ctx.fillText(credit, centerX, baseY - 42 * zoom);
        ctx.fillStyle = theme.accentColor;
        ctx.font = addressFont;
        ctx.fillText(address, centerX, baseY - 4);
        return;
    }
    const cells = makeQr(link);
    const quiet = 3;
    const cell = Math.floor(qrSize / (cells.length + quiet * 2));
    const box = cell * (cells.length + quiet * 2);
    ctx.font = addressFont;
    const addressWidth = ctx.measureText(address).width;
    ctx.font = creditFont;
    const textWidth = Math.max(addressWidth, ctx.measureText(credit).width);
    const left = Math.round(centerX - (box + 26 + textWidth) / 2);
    const top = Math.round(baseY + 14 - box);
    drawRoundedRect(ctx, left, top, box, box, 12);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.fillStyle = '#111827'; // always dark on white, so every phone can read it
    cells.forEach((row, r) => row.forEach((isDark, c) => {
        if (isDark) ctx.fillRect(left + (c + quiet) * cell, top + (r + quiet) * cell, cell, cell);
    }));
    ctx.textAlign = 'left';
    ctx.fillStyle = theme.mutedColor;
    ctx.font = creditFont;
    ctx.fillText(credit, left + box + 26, top + box / 2 - 20 * zoom);
    ctx.fillStyle = theme.accentColor;
    ctx.font = addressFont;
    ctx.fillText(address, left + box + 26, top + box / 2 + 18 * zoom);
    ctx.textAlign = 'center';
}

const SCALES = [1, 0.92, 0.84, 0.76, 0.69, 0.62, 0.56, 0.5];

/** Finds the biggest text size at which everything fits; only as a last resort the texts are shortened. */
function layoutBlocks(ctx, blocks, maxWidth, usableHeight) {
    const wrapAt = (block, scale, maxLines) => {
        const size = Math.max(block.minSize, Math.round(block.size * scale));
        ctx.font = block.font(size);
        return {
            ...block,
            fontSize: size,
            lineHeight: Math.round(size * block.lineFactor),
            lines: wrapTextLines(block.text, maxWidth, (t) => ctx.measureText(t).width, maxLines)
        };
    };
    const gapsAt = (scale) => blocks.slice(1).map((_, i) => Math.round((blocks[i].kind === 'arabic' ? 64 : 34) * Math.max(scale, 0.6)));
    const heightOf = (laid, gaps) => laid.reduce((sum, b) => sum + b.lines.length * b.lineHeight, 0) + gaps.reduce((a, b) => a + b, 0);

    for (const scale of SCALES) {
        const laid = blocks.map(b => wrapAt(b, scale, 400));
        const gaps = gapsAt(scale);
        const height = heightOf(laid, gaps);
        if (height <= usableHeight) return { laid, gaps, height, shortened: false };
    }
    const scale = SCALES[SCALES.length - 1];
    const gaps = gapsAt(scale);
    const full = blocks.map(b => wrapAt(b, scale, 400));
    const textHeight = heightOf(full, []);
    const room = usableHeight - gaps.reduce((a, b) => a + b, 0);
    const laid = full.map((b, i) => {
        const share = (b.lines.length * b.lineHeight * room) / textHeight;
        return wrapAt(blocks[i], scale, Math.max(1, Math.floor(share / b.lineHeight)));
    });
    return { laid, gaps, height: heightOf(laid, gaps), shortened: true };
}

/** Draws the card. Returns { shortened: true } when the verse is too long for this picture size. */
export function renderAyahShareCanvas(canvas, {
    arabic = '',
    transliteration = '',
    meal = '',
    mealAuthor = 'Diyanet Vakfı Meali',
    surahName = '',
    surahNumber = 1,
    ayahNumber = 1,
    note = '',
    photo = null,
    arabicFont = "'Amiri', serif",
    ...rawOptions
}) {
    const ctx = canvas?.getContext('2d');
    if (!ctx) return { shortened: false };
    const options = cleanShareOptions(rawOptions);
    const theme = SHARE_CARD_THEMES[options.themeId];
    const { width, height } = SHARE_CARD_FORMATS[options.formatId];
    canvas.width = width;
    canvas.height = height;

    const pad = 54;
    const centerX = width / 2;
    const isTall = height > 1500;
    const zoom = isTall ? 1.3 : 1; // header and footer of the tall picture
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.direction = 'ltr';
    drawBackground(ctx, theme, width, height, { photo, patternId: options.patternId });
    drawFrame(ctx, theme, width, height, pad, options.frameId, !!photo);

    ctx.fillStyle = theme.accentColor;
    ctx.font = `600 ${Math.round(28 * zoom)}px Inter, system-ui, sans-serif`;
    ctx.fillText(`✦  ${surahName.toLocaleUpperCase('tr')} SURESİ · ${ayahNumber}. AYET  ✦`, centerX, pad + (isTall ? 130 : 82));

    const tidy = (text) => String(text || '').replace(/^\uFEFF/, '').replace(/\s+/g, ' ').trim();
    const arabicText = options.showArabic ? tidy(arabic) : '';
    const translitText = options.showTransliteration ? tidy(transliteration) : '';
    const mealText = options.showMeal ? tidy(String(meal || '').replace(/\[\d+\]|\(\d+\)/g, '')) : '';
    const noteText = tidy(note).slice(0, MAX_SHARE_NOTE_LENGTH);

    const length = arabicText.length + translitText.length + mealText.length;
    const base = (length > 420 ? 0.72 : length > 240 ? 0.84 : length > 110 ? 1 : 1.25) * SHARE_CARD_TEXT_SIZES[options.sizeId].scale * (isTall ? 1.25 : 1);
    const latin = (weight, style = '') => (size) => `${style}${weight} ${size}px Inter, system-ui, sans-serif`;
    const blocks = [
        arabicText && { kind: 'arabic', text: arabicText, size: 58 * base, minSize: 24, lineFactor: 1.6, color: theme.arabicColor, font: (size) => `${size}px ${arabicFont}` },
        translitText && { kind: 'transliteration', text: translitText, size: 32 * base, minSize: 17, lineFactor: 1.46, color: theme.mutedColor, font: latin(500, 'italic ') },
        mealText && { kind: 'meal', text: `“${mealText}”`, size: 38 * base, minSize: 18, lineFactor: 1.46, color: theme.mealColor, font: latin(500) },
        noteText && { kind: 'note', text: noteText, size: 27 * base, minSize: 17, lineFactor: 1.45, color: theme.accentColor, font: latin(600) }
    ].filter(Boolean);

    const qrSize = isTall ? 210 : 150;
    const footerBase = height - pad - (isTall ? 84 : 52);
    const usableTop = pad + (isTall ? 210 : 136);
    const usableBottom = footerBase - (options.showQr ? qrSize + 12 : 92);
    const textWidth = width - (width > 1200 ? 320 : 200);
    const { laid, gaps, height: contentHeight, shortened } = layoutBlocks(ctx, blocks, textWidth, usableBottom - usableTop);

    let y = usableTop + Math.max(0, (usableBottom - usableTop - contentHeight) / 2);
    laid.forEach((block, i) => {
        const isArabic = block.kind === 'arabic';
        ctx.direction = isArabic ? 'rtl' : 'ltr';
        ctx.textAlign = isArabic || options.align === 'center' ? 'center' : 'left';
        const x = ctx.textAlign === 'center' ? centerX : (width - textWidth) / 2;
        ctx.fillStyle = block.color;
        ctx.font = block.font(block.fontSize);
        block.lines.forEach((line) => {
            ctx.fillText(line, x, y + block.lineHeight / 2);
            y += block.lineHeight;
        });
        if (i >= gaps.length) return;
        if (isArabic) {
            const lineY = y + gaps[i] / 2;
            ctx.strokeStyle = theme.border;
            ctx.globalAlpha = 0.5;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.moveTo(centerX - 160, lineY);
            ctx.lineTo(centerX - 24, lineY);
            ctx.moveTo(centerX + 24, lineY);
            ctx.lineTo(centerX + 160, lineY);
            ctx.stroke();
            ctx.globalAlpha = 1;
            ctx.direction = 'ltr';
            ctx.textAlign = 'center';
            ctx.fillStyle = theme.accentColor;
            ctx.font = '24px serif';
            ctx.fillText('❖', centerX, lineY);
        }
        y += gaps[i];
    });

    drawFooter(ctx, theme, {
        link: verseLink(surahNumber, ayahNumber),
        credit: mealText ? `${mealAuthor} • Kuran Talebesi` : 'Kuran Talebesi',
        showQr: options.showQr,
        centerX,
        baseY: footerBase,
        qrSize,
        zoom
    });
    return { shortened };
}

export function canvasToPngBlob(canvas) {
    return new Promise((resolve, reject) => {
        if (!canvas || typeof canvas.toBlob !== 'function') {
            reject(new Error('Canvas desteklenmiyor'));
            return;
        }
        canvas.toBlob((blob) => {
            if (blob) resolve(blob);
            else reject(new Error('PNG oluşturulamadı'));
        }, 'image/png', 1.0);
    });
}
