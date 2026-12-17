/**
 * Shared verse links: https://kurantalebesi.org/a/2/255 (see "rewrites" in vercel.json).
 * Chat apps read the title, the translation and the picture from here and show a preview card;
 * people who click it go straight to the verse in the app.
 */
import { AYAH_COUNTS, SURAH_NAMES_TR } from '../src/lib/surahParser.js';
import { SITE_URL, verseLink } from '../src/lib/site.js';

const escapeHtml = (text) => String(text).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

const shorten = (text, max) => {
    const clean = String(text || '').replace(/\[\d+\]|\(\d+\)/g, '').replace(/\s+/g, ' ').trim();
    return clean.length <= max ? clean : `${clean.slice(0, max).replace(/\s+\S*$/, '')}…`;
};

/** The translation from our own text files; a missing file only makes the preview plainer. */
async function readMeal(host, surah, ayah) {
    if (!/^[a-z0-9.-]+$/i.test(host || '')) return '';
    try {
        const res = await fetch(`https://${host}/data/kuran/${surah}.json`, { signal: AbortSignal.timeout(2500) });
        if (!res.ok || !/json/.test(res.headers.get('content-type') || '')) return '';
        return (await res.json())?.t?.diyanet?.[ayah - 1] || '';
    } catch {
        return '';
    }
}

export function buildPage({ surah, ayah, meal }) {
    const title = `${SURAH_NAMES_TR[surah - 1]} Suresi, ${ayah}. Ayet`;
    const description = meal ? `“${shorten(meal, 190)}” (Diyanet Vakfı Meali)` : 'Ayeti okuyun, dinleyin, mealini ve tefsirini görün.';
    const target = `/#quran/${surah}/${ayah}`;
    const meta = [
        ['property', 'og:type', 'article'],
        ['property', 'og:site_name', 'Kuran Talebesi'],
        ['property', 'og:locale', 'tr_TR'],
        ['property', 'og:title', title],
        ['property', 'og:description', description],
        ['property', 'og:url', verseLink(surah, ayah)],
        ['property', 'og:image', `${SITE_URL}/og/${surah}.jpg`],
        ['property', 'og:image:width', '1200'],
        ['property', 'og:image:height', '630'],
        ['property', 'og:image:alt', `${SURAH_NAMES_TR[surah - 1]} Suresi`],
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
    const surah = Number(req.query?.sure);
    const ayah = Number(req.query?.ayet);
    if (!Number.isInteger(surah) || !Number.isInteger(ayah) || !(ayah >= 1 && ayah <= (AYAH_COUNTS[surah - 1] || 0))) {
        res.setHeader('Location', '/');
        return res.status(302).end();
    }
    const meal = await readMeal(req.headers.host, surah, ayah);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    // Without the translation (file not there yet) the plain answer is only kept for a short time
    res.setHeader('Cache-Control', `public, max-age=0, s-maxage=${meal ? 86400 : 300}, stale-while-revalidate=${meal ? 604800 : 0}`);
    return res.status(200).send(buildPage({ surah, ayah, meal }));
}
