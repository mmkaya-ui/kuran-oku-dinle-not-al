/**
 * Pure client-side <canvas> Ayah Share Card Generator (PNG for WhatsApp / Instagram Stories).
 * Zero backend dependencies — renders crisp Arabic + Turkish meal + decorative Islamic frame.
 */

export const SHARE_CARD_THEMES = Object.freeze({
    emerald: {
        id: 'emerald',
        label: 'Zümrüt',
        bgStart: '#064e3b',
        bgEnd: '#022c22',
        cardBg: 'rgba(255,255,255,0.06)',
        border: '#34d399',
        arabicColor: '#fefce8',
        mealColor: '#ecfdf5',
        accentColor: '#fbbf24',
        mutedColor: '#a7f3d0'
    },
    parchment: {
        id: 'parchment',
        label: 'Krem Mushaf',
        bgStart: '#fdf8ee',
        bgEnd: '#f5ead6',
        cardBg: 'rgba(255,255,255,0.72)',
        border: '#b45309',
        arabicColor: '#1c1917',
        mealColor: '#292524',
        accentColor: '#047857',
        mutedColor: '#78716c'
    },
    night: {
        id: 'night',
        label: 'Gece',
        bgStart: '#0f172a',
        bgEnd: '#020617',
        cardBg: 'rgba(255,255,255,0.05)',
        border: '#f59e0b',
        arabicColor: '#f8fafc',
        mealColor: '#e2e8f0',
        accentColor: '#fbbf24',
        mutedColor: '#94a3b8'
    }
});

export const SHARE_CARD_FORMATS = Object.freeze({
    square: { id: 'square', label: 'Kare (1:1)', width: 1080, height: 1080 },
    story:  { id: 'story',  label: 'Durum / Story (9:16)', width: 1080, height: 1920 }
});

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

export function renderAyahShareCanvas(canvas, {
    arabic = '',
    meal = '',
    mealAuthor = 'Diyanet Vakfı Meali',
    surahName = '',
    ayahNumber = 1,
    themeId = 'emerald',
    formatId = 'square'
}) {
    if (!canvas) return;
    const theme = SHARE_CARD_THEMES[themeId] || SHARE_CARD_THEMES.emerald;
    const fmt = SHARE_CARD_FORMATS[formatId] || SHARE_CARD_FORMATS.square;
    const { width, height } = fmt;

    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // 1. Background gradient
    const grad = ctx.createLinearGradient(0, 0, width, height);
    grad.addColorStop(0, theme.bgStart);
    grad.addColorStop(1, theme.bgEnd);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, width, height);

    // 2. Subtle geometric corner ornaments & inner frame
    const pad = 54;
    drawRoundedRect(ctx, pad, pad, width - pad * 2, height - pad * 2, 36);
    ctx.fillStyle = theme.cardBg;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = theme.border;
    ctx.stroke();

    // Inner thin hairline frame
    drawRoundedRect(ctx, pad + 14, pad + 14, width - (pad + 14) * 2, height - (pad + 14) * 2, 26);
    ctx.lineWidth = 1;
    ctx.globalAlpha = 0.4;
    ctx.strokeStyle = theme.border;
    ctx.stroke();
    ctx.globalAlpha = 1;

    const textMaxWidth = width - 200;
    const centerX = width / 2;
    const isStory = formatId === 'story';

    // 3. Top Header Badge
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = theme.accentColor;
    ctx.font = '600 28px Inter, system-ui, sans-serif';
    ctx.fillText(`✦  ${surahName.toLocaleUpperCase('tr')} SURESİ · ${ayahNumber}. AYET  ✦`, centerX, pad + (isStory ? 130 : 88));

    // 4. Adaptive font sizes & iterative layout fitting (guarantees ZERO header/footer overlap even on Bakara 282!)
    const cleanArabic = String(arabic || '').replace(/^\uFEFF/, '').trim();
    const cleanMeal = String(meal || '').replace(/\[\d+\]|\(\d+\)/g, '').replace(/\s+/g, ' ').trim();
    const totalLen = cleanArabic.length + cleanMeal.length;

    const baseArabicSize = totalLen > 420 ? 40 : totalLen > 240 ? 48 : 58;
    const baseMealSize   = totalLen > 420 ? 28 : totalLen > 240 ? 32 : 38;
    const usableTop = pad + (isStory ? 210 : 148);
    const usableBottom = height - pad - (isStory ? 195 : 128);
    const usableHeight = Math.max(200, usableBottom - usableTop);

    let arabicFontSize = baseArabicSize;
    let mealFontSize = baseMealSize;
    let arabicLineH = Math.round(arabicFontSize * 1.6);
    let mealLineH = Math.round(mealFontSize * 1.48);
    let dividerSpace = 60;
    let arabicLines = [];
    let mealLines = [];

    const scales = [1.0, 0.9, 0.82, 0.74, 0.66, 0.58];
    for (let sIdx = 0; sIdx < scales.length; sIdx++) {
        const scale = scales[sIdx];
        arabicFontSize = Math.max(24, Math.round(baseArabicSize * scale));
        mealFontSize = Math.max(18, Math.round(baseMealSize * scale));
        arabicLineH = Math.round(arabicFontSize * 1.55);
        mealLineH = Math.round(mealFontSize * 1.44);
        dividerSpace = Math.max(36, Math.round(62 * scale));

        const maxTotalBodyH = usableHeight - dividerSpace;
        const maxArabicLines = Math.max(2, Math.floor((maxTotalBodyH * 0.48) / arabicLineH));
        const maxMealLines = Math.max(2, Math.floor((maxTotalBodyH * 0.52) / mealLineH));

        ctx.font = `${arabicFontSize}px "Amiri", "Traditional Arabic", serif`;
        const fullAr = wrapTextLines(cleanArabic, textMaxWidth, (t) => ctx.measureText(t).width, 60);
        ctx.font = `500 ${mealFontSize}px Inter, system-ui, sans-serif`;
        const fullMeal = cleanMeal
            ? wrapTextLines(`“${cleanMeal}”`, textMaxWidth, (t) => ctx.measureText(t).width, 60)
            : [];

        const neededH = fullAr.length * arabicLineH + dividerSpace + fullMeal.length * mealLineH;
        if (neededH <= usableHeight) {
            arabicLines = fullAr;
            mealLines = fullMeal;
            break;
        }
        if (sIdx === scales.length - 1) {
            // Final scale: hard-cap line budgets so content strictly never overflows usableHeight
            ctx.font = `${arabicFontSize}px "Amiri", "Traditional Arabic", serif`;
            arabicLines = wrapTextLines(cleanArabic, textMaxWidth, (t) => ctx.measureText(t).width, maxArabicLines);
            const remainingH = Math.max(mealLineH * 2, usableHeight - dividerSpace - arabicLines.length * arabicLineH);
            const finalMealMax = Math.max(2, Math.floor(remainingH / mealLineH));
            ctx.font = `500 ${mealFontSize}px Inter, system-ui, sans-serif`;
            mealLines = cleanMeal
                ? wrapTextLines(`“${cleanMeal}”`, textMaxWidth, (t) => ctx.measureText(t).width, finalMealMax)
                : [];
        }
    }

    const contentHeight = arabicLines.length * arabicLineH + dividerSpace + mealLines.length * mealLineH;
    let y = usableTop + Math.max(0, (usableHeight - contentHeight) / 2) + arabicLineH / 2;

    // 5. Render Arabic text (RTL)
    ctx.direction = 'rtl';
    ctx.fillStyle = theme.arabicColor;
    ctx.font = `${arabicFontSize}px "Amiri", "Traditional Arabic", serif`;
    for (const line of arabicLines) {
        ctx.fillText(line, centerX, y);
        y += arabicLineH;
    }

    // 6. Ornamental Divider
    ctx.direction = 'ltr';
    const divY = y - arabicLineH / 2 + dividerSpace / 2;
    ctx.strokeStyle = theme.border;
    ctx.globalAlpha = 0.5;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(centerX - 160, divY);
    ctx.lineTo(centerX - 24, divY);
    ctx.moveTo(centerX + 24, divY);
    ctx.lineTo(centerX + 160, divY);
    ctx.stroke();
    ctx.globalAlpha = 1;
    ctx.fillStyle = theme.accentColor;
    ctx.font = '24px serif';
    ctx.fillText('❖', centerX, divY);

    // 7. Render Turkish Meal
    y = divY + dividerSpace / 2 + mealLineH / 2;
    ctx.fillStyle = theme.mealColor;
    ctx.font = `500 ${mealFontSize}px Inter, system-ui, sans-serif`;
    for (const line of mealLines) {
        ctx.fillText(line, centerX, y);
        y += mealLineH;
    }

    // 8. Footer
    ctx.fillStyle = theme.mutedColor;
    ctx.font = '500 22px Inter, system-ui, sans-serif';
    ctx.fillText(`${mealAuthor}  •  Kuran Talebesi`, centerX, height - pad - (isStory ? 105 : 70));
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
