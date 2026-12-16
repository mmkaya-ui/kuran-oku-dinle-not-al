const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const distPath = path.join(__dirname, '../dist');
const indexPath = path.join(distPath, 'index.html');
let html = fs.readFileSync(indexPath, 'utf-8');

const cssMatch = html.match(/<link rel="stylesheet" crossorigin href="\.\/(assets\/index-[^"]+\.css)">/);
let inlinedCssFilename = null;
if (cssMatch) {
    const cssPath = path.join(distPath, cssMatch[1]);
    inlinedCssFilename = path.basename(cssMatch[1]);
    const cssContent = fs.readFileSync(cssPath, 'utf-8');
    // Function replacer prevents special $&, $', $$ patterns in CSS from corrupting output
    html = html.replace(cssMatch[0], () => `<style>${cssContent}</style>`);
    fs.writeFileSync(indexPath, html);
    try { fs.unlinkSync(cssPath); } catch {}
    console.log(`Inlined and removed ${cssMatch[1]} successfully!`);
} else {
    console.log('No CSS found to inline.');
}

// Strip references to the now-inlined & deleted CSS file from Vite's __vite__mapDeps preload tables
// so lazy chunks (ViewSettingsModal, ShareCardModal, etc.) NEVER request a missing .css file
// (critical for iOS Safari / WebKit strict MIME check & 100% offline lazy chunk loading).
const assetsDir = path.join(distPath, 'assets');
const jsAssets = fs.existsSync(assetsDir)
    ? fs.readdirSync(assetsDir).filter(f => f.endsWith('.js') || f.endsWith('.mjs')).sort()
    : [];

if (inlinedCssFilename) {
    const escapedCss = inlinedCssFilename.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const cssEntryRe = new RegExp(`"(?:\\./|assets/)?${escapedCss}"`, 'g');
    let strippedChunks = 0;
    for (const jsFile of jsAssets) {
        const jsFullPath = path.join(assetsDir, jsFile);
        let jsContent = fs.readFileSync(jsFullPath, 'utf-8');
        if (!jsContent.includes(inlinedCssFilename)) continue;
        jsContent = jsContent.replace(cssEntryRe, '""');
        jsContent = jsContent.replace(
            /(const __vite__mapDeps=[\s\S]*?)=>(\w+)\.map\(\2=>(\w+)\[\2\]\)/g,
            '$1=>$2.map($2=>$3[$2]).filter(Boolean)'
        );
        if (jsContent.includes(inlinedCssFilename)) {
            throw new Error(`Failed to strip inlined CSS ref "${inlinedCssFilename}" from ${jsFile}!`);
        }
        fs.writeFileSync(jsFullPath, jsContent);
        strippedChunks++;
    }
    if (strippedChunks > 0) {
        console.log(`Stripped inlined CSS preload ref (${inlinedCssFilename}) from ${strippedChunks} JS chunk(s)!`);
    }
}

// Inject all built JS chunks into dist/sw.js STATIC_ASSETS and stamp a deterministic content hash
// into CACHE_NAME so:
// 1. Cold airplane-mode reload works even after first visit or SW update (all JS chunks precached)
// 2. Every code change auto-triggers the iOS/Android PWA "Yeni sürüm hazır! [Yenile]" bar
// 3. Offline TAFSIR_CACHE_NAME, FONTS_CDN_CACHE_NAME, and AUDIO_CACHE_NAME remain untouched.
const swPath = path.join(distPath, 'sw.js');
if (!fs.existsSync(swPath)) {
    throw new Error('dist/sw.js not found after Vite build!');
}

const hashObj = crypto.createHash('sha256').update(html);
for (const jsFile of jsAssets) {
    hashObj.update(jsFile);
    hashObj.update(fs.readFileSync(path.join(assetsDir, jsFile)));
}
const buildHash = hashObj.digest('hex').slice(0, 8);

let swContent = fs.readFileSync(swPath, 'utf-8');
if (!/const CACHE_NAME = '[^']+';/.test(swContent)) {
    throw new Error('CACHE_NAME pattern missing in dist/sw.js!');
}
if (!swContent.includes('/*__PRECACHE_ASSETS__*/')) {
    throw new Error('__PRECACHE_ASSETS__ placeholder missing in dist/sw.js!');
}

swContent = swContent.replace(
    /const CACHE_NAME = '[^']+';/,
    () => `const CACHE_NAME = 'quran-v3-${buildHash}';`
);
const precacheEntries = jsAssets.map(f => `,\n    './assets/${f}'`).join('');
swContent = swContent.replace('/*__PRECACHE_ASSETS__*/', () => precacheEntries);

fs.writeFileSync(swPath, swContent);
console.log(`Stamped dist/sw.js CACHE_NAME = 'quran-v3-${buildHash}' + precached ${jsAssets.length} JS chunks!`);
