/**
 * Shared verse links: https://kurantalebesi.org/a/2/255 (see "rewrites" in vercel.json).
 * Chat apps read the title, the translation and the picture from here and show a preview card;
 * people who click it go straight to the verse in the app.
 */
import { SURAH_NAMES_TR } from '../src/lib/surahParser.js';
import { previewImage, verseLink } from '../src/lib/site.js';
import { mealName, readRequest, readVerse } from './_ortak.js';

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const shorten = (text, max) => {
    const clean = String(text || '').replace(/\[\d+\]|\(\d+\)/g, '').replace(/\s+/g, ' ').trim();
    return clean.length <= max ? clean : `${clean.slice(0, max).replace(/\s+\S*$/, '')}…`;
};

export function buildPage({ surah, ayah, renk, meal }, mealText) {
    const title = `${SURAH_NAMES_TR[surah - 1]} Suresi, ${ayah}. Ayet`;
    const description = mealText ? `“${shorten(mealText, 190)}” (${mealName(meal)})` : 'Ayeti okuyun, dinleyin, mealini ve tefsirini görün.';
    const target = `/#quran/${surah}/${ayah}`;
    const meta = [
        ['property', 'og:type', 'article'],
        ['property', 'og:site_name', 'Kuran Talebesi'],
        ['property', 'og:locale', 'tr_TR'],
        ['property', 'og:title', title],
        ['property', 'og:description', description],
        ['property', 'og:url', verseLink(surah, ayah, { renk, meal })],
        ['property', 'og:image', previewImage(surah, ayah, { renk, meal })],
        ['property', 'og:image:type', 'image/jpeg'],
        ['property', 'og:image:width', '1200'],
        ['property', 'og:image:height', '630'],
        ['property', 'og:image:alt', title],
        ['name', 'twitter:card', 'summary_large_image'],
        ['name', 'description', description]
    ].map(([kind, name, value]) => `    <meta ${kind}="${name}" content="${escapeHtml(value)}">`).join('\n');
    return `<!DOCTYPE html>
<html lang="tr" prefix="og: https://ogp.me/ns#">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>${escapeHtml(title)} · Kuran Talebesi</title>
${meta}
    <link rel="canonical" href="${verseLink(surah, ayah)}">
    <link rel="icon" type="image/png" href="/favicon.png">
    <script>location.replace('${target}');</script>
    <noscript><meta http-equiv="refresh" content="0;url=${target}"></noscript>
</head>
<body style="font-family:system-ui,sans-serif;background:#f3f4f6;color:#0f172a;text-align:center;padding:20vh 16px">
    <p><a href="${target}" style="color:#047857;font-weight:700">${escapeHtml(title)}</a></p>
</body>
</html>
`;
}

export default async function handler(req, res) {
    const request = readRequest(req.query);
    if (!request) {
        res.setHeader('Location', '/');
        return res.status(302).end();
    }
    const mealText = (await readVerse(req.headers.host, request))?.meal || '';
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    // Without the translation (file not there yet) the plain answer is only kept for a short time
    res.setHeader('Cache-Control', `public, max-age=0, s-maxage=${mealText ? 86400 : 300}, stale-while-revalidate=${mealText ? 604800 : 0}`);
    return res.status(200).send(buildPage(request, mealText));
}
