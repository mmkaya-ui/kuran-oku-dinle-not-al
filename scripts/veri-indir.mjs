/**
 * Kur'an metnini ve mealleri kendi sitemize alır (public/data/kuran ve public/data/yazi).
 *
 *   npm run veri                 indirir, doğrular, yazar
 *   npm run veri -- --eksikse    yalnızca dosyalar yoksa çalışır; hata olursa derlemeyi DURDURMAZ ("npm run build" bunu çağırır)
 *   npm run veri -- --kabul      kaynakta değişmiş bir MEALİ kabul eder (Arapça metin için geçerli değildir)
 *
 * Her metnin doğrulama kodu (SHA-256) aşağıda sabittir. Gelen metin tek harf bile farklıysa hiçbir şey yazılmaz;
 * uygulama o durumda eskisi gibi api.alquran.cloud adresinden okumaya devam eder.
 *
 * Ses dosyaları ve kelime zamanları bilerek alınmaz: Quran.com koşulları başka sunucuya kopyalanmalarına izin vermiyor.
 */
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { AYAH_COUNTS } from '../src/lib/surahParser.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const API = process.env.VERI_API || 'https://api.alquran.cloud/v1';
export const FORMAT = 1;

// Doğrulama kodları: 17 Aralık 2026'da api.alquran.cloud üzerindeki 6236 ayetten hesaplandı
export const EDITIONS = [
    { id: 'quran-simple', field: 'text', ad: 'Arapça metin', arapca: true, sha: '8ce3d7b24974703e2326cf9ab34bd11de4262e22e9ba569d099391056612edb9' },
    { id: 'tr.transliteration', field: 'transliteration', ad: 'Türkçe okunuş', sha: '92ec5d7d566a86da6b76a212def66c7b9a1f1d9219b60d74375a1f85b0ac3f0d' },
    { id: 'tr.vakfi', field: 'diyanet', ad: 'Diyanet Vakfı meali', sha: '586ed50b4478201bbe86412688bbb7783bc733a6fbee9e88a5c610b33e33d544' },
    { id: 'tr.yazir', field: 'yazir', ad: 'Elmalılı Hamdi Yazır meali', sha: '1e9b7ed0ac79d612e415e092cb0e222950b5eaf22e9318d7463efdb14cce4f13' },
    { id: 'tr.ates', field: 'ates', ad: 'Süleyman Ateş meali', sha: 'f12068097a14572f00328a710192326a2d47383c30ad0bf50d37f6c47b718eba' },
    { id: 'tr.ozturk', field: 'ozturk', ad: 'Yaşar Nuri Öztürk meali', sha: '60e38913bddb26ddc8647eeebfa930ee2affcdf1f00645502ab9d6053925c1d4' },
    { id: 'tr.yildirim', field: 'yildirim', ad: 'Suat Yıldırım meali', sha: '029b759191edd6fd0165d0adc9a665320c4d8b8b026d39c6a1c212415cc00c78' },
    { id: 'tr.yuksel', field: 'yuksel', ad: 'Edip Yüksel meali', sha: '9856a79ba35468486dd0d1f85a1bb3f87ed874977f982a18d56cb0e92fb13839' },
    { id: 'quran-uthmani', yazi: 'uthmani', ad: 'Osmanî hat', arapca: true, sha: '303fcba4d5187cddb5e88e8539d5e63b0598443759e5122dc65cfcf150d70f1a' },
    { id: 'quran-tajweed', yazi: 'tajweed', ad: 'Renkli tecvid', arapca: true, sha: '0bbc7fffb2ac9c09079971b0a778bcd1b01b52106668297041abc0b7a4d2246f' }
];

const NOTICE = 'Arapça metin: Tanzil Project, tanzil.net (CC BY 3.0). Metin aynen korunmuştur, değiştirilemez.';
const SOURCES_TEXT = `KAYNAKLAR

Tanzil Quran Text
Copyright (C) 2007-2026 Tanzil Project
License: Creative Commons Attribution 3.0
Source: https://tanzil.net
This copy of the Quran text is carefully produced, highly verified and continuously monitored by a group of
specialists at Tanzil Project. Permission is granted to copy and distribute verbatim copies of this text, but
CHANGING IT IS NOT ALLOWED.

Renkli tecvid işaretleri: GlobalQuran.com / Islamic Network
Dağıtım: Islamic Network, https://alquran.cloud
Mealler, çevirmenlerinin eseridir: Türkiye Diyanet Vakfı, Elmalılı M. Hamdi Yazır, Süleyman Ateş,
Yaşar Nuri Öztürk, Suat Yıldırım, Edip Yüksel.
`;

export const sha256 = (text) => createHash('sha256').update(text, 'utf8').digest('hex');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const mb = (bytes) => `${(bytes / 1048576).toFixed(1)} MB`;

async function fetchEdition(id) {
    let lastError;
    for (let attempt = 1; attempt <= 4; attempt++) {
        try {
            const res = await fetch(`${API}/quran/${id}`, { signal: AbortSignal.timeout(120000) });
            if (!res.ok) throw new Error(`sunucu ${res.status} cevabı verdi`);
            return (await res.json())?.data?.surahs;
        } catch (err) {
            lastError = err;
            await sleep(attempt * 2000);
        }
    }
    throw new Error(`${id} indirilemedi (${lastError?.message || lastError})`);
}

/** 114 sure, her surede doğru sayıda ve doğru sırada dolu ayet yoksa hata verir; varsa [[ayet, ...], ...] döner. */
export function readTexts(surahs, id) {
    if (!Array.isArray(surahs) || surahs.length !== 114) throw new Error(`${id}: 114 sure gelmedi`);
    return surahs.map((surah, i) => {
        const ayahs = surah?.ayahs;
        if (Number(surah?.number) !== i + 1 || !Array.isArray(ayahs) || ayahs.length !== AYAH_COUNTS[i]) {
            throw new Error(`${id}: ${i + 1}. sure eksik geldi`);
        }
        return ayahs.map((ayah, j) => {
            if (Number(ayah?.numberInSurah) !== j + 1 || typeof ayah.text !== 'string' || !ayah.text.trim()) {
                throw new Error(`${id}: ${i + 1}:${j + 1} ayeti boş veya yeri yanlış`);
            }
            return ayah.text;
        });
    });
}

/** Metinlerden yazılacak dosyaları hazırlar: Map<yol, içerik>. */
export function buildFiles(textsById) {
    const files = new Map();
    const translations = EDITIONS.filter(e => e.field);
    const surahFiles = AYAH_COUNTS.map((_, i) => ({
        v: FORMAT,
        s: i + 1,
        kaynak: NOTICE,
        t: Object.fromEntries(translations.map(e => [e.field, textsById[e.id][i]]))
    }));
    surahFiles.forEach(file => files.set(`kuran/${file.s}.json`, JSON.stringify(file)));
    files.set('kuran/tam.json', JSON.stringify({ v: FORMAT, kaynak: NOTICE, sureler: surahFiles.map(({ s, t }) => ({ s, t })) }));
    files.set('kuran/KAYNAK.txt', SOURCES_TEXT);
    EDITIONS.filter(e => e.yazi).forEach((e) => {
        textsById[e.id].forEach((a, i) => files.set(`yazi/${e.yazi}/${i + 1}.json`, JSON.stringify({ v: FORMAT, s: i + 1, kaynak: NOTICE, a })));
    });
    return files;
}

async function isComplete(dataDir) {
    try {
        const state = JSON.parse(await readFile(join(dataDir, 'kuran/durum.json'), 'utf8'));
        if (state.format !== FORMAT) return false;
        for (const [path, size] of Object.entries(state.dosyalar)) {
            if ((await stat(join(dataDir, path))).size !== size) return false;
        }
        return true;
    } catch {
        return false;
    }
}

export async function run({ dataDir = join(ROOT, 'public/data'), onlyIfMissing = false, acceptChanged = false, log = console.log } = {}) {
    if (onlyIfMissing && await isComplete(dataDir)) {
        log('Kur’an metni zaten kendi sitemizde, indirme gerekmedi ✓');
        return { skipped: true };
    }
    log('Kur’an metni ve mealler alınıyor (yaklaşık 16 MB)...');
    const textsById = {};
    for (const [i, e] of EDITIONS.entries()) {
        const texts = readTexts(await fetchEdition(e.id), e.id);
        const actual = sha256(texts.flat().join('\n'));
        if (actual !== e.sha) {
            if (e.arapca || !acceptChanged) {
                throw new Error(`${e.ad} kaynakta değişmiş (doğrulama kodu tutmuyor). Hiçbir dosya yazılmadı.`
                    + (e.arapca ? ' Arapça metin elle incelenmeden kabul edilmez.' : ' Değişikliği kabul etmek için: npm run veri -- --kabul'));
            }
            log(`  ! ${e.ad} değişmiş, --kabul ile alındı. Yeni kod: ${actual}`);
        }
        textsById[e.id] = texts;
        log(`  ${String(i + 1).padStart(2)}/${EDITIONS.length}  ${e.ad} — 6236 ayet doğrulandı ✓`);
    }

    // Buraya yalnızca metinlerin hepsi doğrulanınca gelinir
    const files = buildFiles(textsById);
    await rm(join(dataDir, 'kuran/durum.json'), { force: true });
    const sizes = {};
    for (const [path, content] of files) {
        const target = join(dataDir, path);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, content, 'utf8');
        if (await readFile(target, 'utf8') !== content) throw new Error(`${path} diske doğru yazılamadı`);
        sizes[path] = Buffer.byteLength(content, 'utf8');
    }
    await writeFile(join(dataDir, 'kuran/durum.json'), JSON.stringify({
        format: FORMAT,
        alindi: new Date().toISOString(),
        dosyalar: sizes
    }, null, 1), 'utf8');
    const total = Object.values(sizes).reduce((a, b) => a + b, 0);
    log(`Tamam: ${files.size} dosya, ${mb(total)} → public/data/kuran ve public/data/yazi ✓`);
    return { files: files.size, bytes: total };
}

const startedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (startedDirectly) {
    const onlyIfMissing = process.argv.includes('--eksikse');
    run({ onlyIfMissing, acceptChanged: process.argv.includes('--kabul') }).catch((err) => {
        console.error(`\nKur’an metni kendi sitemize alınamadı: ${err.message}`);
        if (onlyIfMissing) {
            console.error('Derleme sürüyor; uygulama metni eskisi gibi api.alquran.cloud adresinden okuyacak.\n');
        } else {
            process.exitCode = 1;
        }
    });
}
