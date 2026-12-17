/**
 * The picture in the preview card of a shared verse link: the verse itself, in the chosen colour and translation.
 * Drawn with the same code as the cards in the app, so both look alike.
 */
import { fileURLToPath } from 'node:url';
import { SURAH_NAMES_TR } from '../src/lib/surahParser.js';
import { LINK_PREVIEW_SIZE, renderAyahShareCanvas } from '../src/quran/shareCardGenerator.js';
import { stripBismillahPrefix } from '../src/quran/tajweedParser.js';
import { mealName, readRequest, readVerse } from './_ortak.js';

// The server has no fonts of its own. This drawing library cannot choose a weight within a family,
// so every weight is a family: "700 34px Inter" becomes "34px Inter700"
const FONTS = [
    ['Amiri-Arapca.ttf', 'Amiri'],
    ['Inter-Medium.otf', 'Inter500'],
    ['Inter-SemiBold.otf', 'Inter600'],
    ['Inter-Bold.otf', 'Inter700'],
    ['Susler.ttf', 'serif'],
    ['Susler.ttf', 'sans-serif']
];
let drawing = null;
// Loaded here and not at the top: if it ever fails on the server, the ready-made picture is still sent
async function loadDrawing() {
    if (drawing) return drawing;
    const library = await import('@napi-rs/canvas');
    for (const [file, family] of FONTS) {
        if (!library.GlobalFonts.registerFromPath(fileURLToPath(new URL(`./_yazi/${file}`, import.meta.url)), family)) {
            throw new Error(`Yazı tipi açılamadı: ${file}`);
        }
    }
    drawing = library;
    return library;
}

function newCanvas(createCanvas) {
    const canvas = createCanvas(LINK_PREVIEW_SIZE.width, LINK_PREVIEW_SIZE.height);
    const ctx = canvas.getContext('2d');
    const font = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(ctx), 'font');
    Object.defineProperty(ctx, 'font', {
        get: () => font.get.call(ctx),
        set: (value) => font.set.call(ctx, value.replace(/\b([567]00) (\d+px) Inter\b/, '$2 Inter$1'))
    });
    return { canvas, surface: { getContext: () => ctx } };
}

/** Both texts when they can be read at that size, else the Arabic alone, else the translation. The Arabic is never cut. */
export async function drawPreview({ surah, ayah, renk, meal }, texts) {
    const { createCanvas } = await loadDrawing();
    const arabic = stripBismillahPrefix(texts.arabic, surah, ayah).text;
    const shown = [
        { showArabic: true, showMeal: true },
        { showArabic: true, showMeal: false },
        { showArabic: false, showMeal: true }
    ];
    for (const choice of shown) {
        const { canvas, surface } = newCanvas(createCanvas);
        const { shortened } = renderAyahShareCanvas(surface, {
            ...choice,
            arabic,
            meal: texts.meal,
            mealAuthor: mealName(meal),
            surahName: SURAH_NAMES_TR[surah - 1],
            surahNumber: surah,
            ayahNumber: ayah,
            themeId: renk,
            frameId: 'thin',
            patternId: 'stars',
            isLinkPreview: true
        });
        if (!shortened || choice === shown[shown.length - 1]) return { canvas, ...choice, shortened };
    }
    return null;
}

export default async function handler(req, res) {
    const request = readRequest(req.query);
    if (!request) return res.status(404).end();
    const texts = await readVerse(req.headers.host, request);
    try {
        if (!texts) throw new Error('metin okunamadı');
        const picture = await (await drawPreview(request, texts)).canvas.encode('jpeg', 86);
        res.setHeader('Content-Type', 'image/jpeg');
        res.setHeader('Cache-Control', 'public, max-age=86400, s-maxage=2592000, stale-while-revalidate=2592000');
        return res.status(200).send(picture);
    } catch (err) {
        // Better the ready-made picture of the surah than none
        console.error('[kart]', request.surah, request.ayah, err?.message);
        res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300');
        res.setHeader('Location', `/og/${request.surah}.jpg`);
        return res.status(302).end();
    }
}
