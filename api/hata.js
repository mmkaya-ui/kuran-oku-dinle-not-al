/**
 * Receives the app's quiet error reports (src/lib/errorReport.js).
 * They appear in Vercel under Logs. To also get them as a message, set the environment variable
 * HATA_WEBHOOK_URL in Vercel (a Discord or Slack webhook address).
 */
const MAX_BYTES = 4096;
const MAX_PER_MINUTE = 20;
const LIMITS = { kind: 20, message: 400, stack: 900, version: 40, browser: 200 };

let minute = 0;
let countThisMinute = 0;

/** Only known fields, as short plain text: whatever else is sent is thrown away. */
export function cleanReport(body) {
    const report = {};
    for (const [field, limit] of Object.entries(LIMITS)) {
        if (typeof body?.[field] !== 'string') continue;
        report[field] = body[field].replace(/[\u0000-\u0009\u000b-\u001f\u007f`]/g, ' ').slice(0, limit);
    }
    report.installed = body?.installed === true;
    return report.message ? report : null;
}

const fromOurOwnPage = (req) => {
    try {
        return new URL(req.headers.origin).host === req.headers.host;
    } catch {
        return false;
    }
};

export default async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(405).end();
    if (!fromOurOwnPage(req)) return res.status(403).end();
    if (Number(req.headers['content-length'] || 0) > MAX_BYTES) return res.status(413).end();

    let body = null;
    try {
        body = typeof req.body === 'string' ? JSON.parse(req.body) : req.body;
    } catch {}
    const report = cleanReport(body);
    if (!report) return res.status(400).end();

    const now = Math.floor(Date.now() / 60000);
    if (now !== minute) { minute = now; countThisMinute = 0; }
    if (++countThisMinute > MAX_PER_MINUTE) return res.status(204).end();

    console.error('[hata]', JSON.stringify(report));

    const webhook = process.env.HATA_WEBHOOK_URL;
    if (webhook) {
        const text = `Kuran Talebesi · ${report.kind || 'hata'} · ${report.version || '?'}\n${report.message}\n${report.stack || ''}\n${report.browser || ''}`.slice(0, 1800);
        try {
            await fetch(webhook, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(/slack\.com/.test(webhook) ? { text } : { content: text, allowed_mentions: { parse: [] } }),
                signal: AbortSignal.timeout(3000)
            });
        } catch (err) {
            console.error('[hata] bildirim gönderilemedi:', err?.message);
        }
    }
    return res.status(204).end();
}
