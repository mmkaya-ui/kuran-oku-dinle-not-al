/**
 * Small QR code maker for our short links (byte mode, error correction M, up to 84 bytes).
 * Returns a square array of booleans: true = dark.
 */

// version: [total data codewords, error-correction codewords per block, number of blocks, alignment position]
const VERSIONS = [null, [16, 10, 1, 0], [28, 16, 1, 18], [44, 26, 1, 22], [64, 18, 2, 26], [86, 24, 2, 30]];

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x = (x << 1) ^ (x & 128 ? 0x11d : 0);
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];

function errorCorrection(data, count) {
    let generator = [1];
    for (let i = 0; i < count; i++) {
        const next = new Array(generator.length + 1).fill(0);
        generator.forEach((g, j) => {
            next[j] ^= g;
            if (g) next[j + 1] ^= EXP[LOG[g] + i];
        });
        generator = next;
    }
    const rest = [...data, ...new Array(count).fill(0)];
    for (let i = 0; i < data.length; i++) {
        const factor = rest[i];
        if (!factor) continue;
        generator.forEach((g, j) => { if (g) rest[i + j] ^= EXP[LOG[g] + LOG[factor]]; });
    }
    return rest.slice(data.length);
}

function encodeData(bytes, version) {
    const [capacity, eccCount, blockCount] = VERSIONS[version];
    const bits = [];
    const push = (value, length) => { for (let i = length - 1; i >= 0; i--) bits.push((value >> i) & 1); };
    push(4, 4);
    push(bytes.length, 8);
    bytes.forEach(b => push(b, 8));
    push(0, Math.min(4, capacity * 8 - bits.length));
    while (bits.length % 8) bits.push(0);
    const words = [];
    for (let i = 0; i < bits.length; i += 8) words.push(parseInt(bits.slice(i, i + 8).join(''), 2));
    for (let pad = 0xec; words.length < capacity; pad ^= 0xec ^ 0x11) words.push(pad);

    const size = capacity / blockCount;
    const blocks = Array.from({ length: blockCount }, (_, i) => words.slice(i * size, (i + 1) * size));
    const ecc = blocks.map(block => errorCorrection(block, eccCount));
    const out = [];
    for (let i = 0; i < size; i++) blocks.forEach(block => out.push(block[i]));
    for (let i = 0; i < eccCount; i++) ecc.forEach(block => out.push(block[i]));
    return out;
}

const MASKS = [
    (r, c) => (r + c) % 2 === 0,
    (r) => r % 2 === 0,
    (r, c) => c % 3 === 0,
    (r, c) => (r + c) % 3 === 0,
    (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
    (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
    (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
    (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0
];

function penalty(grid) {
    const n = grid.length;
    let score = 0;
    const lines = [...grid, ...grid.map((_, c) => grid.map(row => row[c]))];
    for (const line of lines) {
        let run = 1;
        for (let i = 1; i <= n; i++) {
            if (i < n && line[i] === line[i - 1]) run++;
            else {
                if (run >= 5) score += run - 2;
                run = 1;
            }
        }
        const text = line.map(Number).join('');
        for (const finder of ['10111010000', '00001011101']) {
            for (let at = text.indexOf(finder); at !== -1; at = text.indexOf(finder, at + 1)) score += 40;
        }
    }
    for (let r = 0; r < n - 1; r++) {
        for (let c = 0; c < n - 1; c++) {
            if (grid[r][c] === grid[r][c + 1] && grid[r][c] === grid[r + 1][c] && grid[r][c] === grid[r + 1][c + 1]) score += 3;
        }
    }
    const dark = grid.flat().filter(Boolean).length / (n * n);
    return score + Math.floor(Math.abs(dark * 100 - 50) / 5) * 10;
}

export function makeQr(text) {
    const bytes = [...new TextEncoder().encode(text)];
    const version = VERSIONS.findIndex(v => v && bytes.length <= v[0] - 2);
    if (version < 1) throw new Error('QR kodu için metin çok uzun');
    const n = 17 + version * 4;
    const grid = Array.from({ length: n }, () => new Array(n).fill(false));
    const fixed = Array.from({ length: n }, () => new Array(n).fill(false));
    const set = (r, c, dark) => {
        if (r < 0 || c < 0 || r >= n || c >= n) return;
        grid[r][c] = !!dark;
        fixed[r][c] = true;
    };

    for (const [top, left] of [[0, 0], [0, n - 7], [n - 7, 0]]) {
        for (let r = -1; r <= 7; r++) {
            for (let c = -1; c <= 7; c++) {
                const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
                set(top + r, left + c, ring !== 2 && ring !== 4);
            }
        }
    }
    const center = VERSIONS[version][3];
    if (center) {
        for (let r = -2; r <= 2; r++) {
            for (let c = -2; c <= 2; c++) set(center + r, center + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
        }
    }
    for (let i = 8; i < n - 8; i++) {
        set(6, i, i % 2 === 0);
        set(i, 6, i % 2 === 0);
    }
    const writeFormat = (mask) => {
        let rest = mask; // error correction level M is 00
        for (let i = 0; i < 10; i++) rest = (rest << 1) ^ ((rest >> 9) * 0x537);
        const format = ((mask << 10) | rest) ^ 0x5412;
        for (let i = 0; i < 15; i++) {
            const dark = (format >> i) & 1;
            if (i < 6) set(i, 8, dark);
            else if (i < 8) set(i + 1, 8, dark);
            else if (i === 8) set(8, 7, dark);
            else set(8, 14 - i, dark);
            if (i < 8) set(8, n - 1 - i, dark);
            else set(n - 15 + i, 8, dark);
        }
        set(n - 8, 8, true);
    };
    writeFormat(0); // reserves the cells

    const words = encodeData(bytes, version);
    let bit = 0;
    for (let right = n - 1; right >= 1; right -= 2) {
        if (right === 6) right = 5;
        for (let step = 0; step < n; step++) {
            const upward = ((right + 1) & 2) === 0;
            const r = upward ? n - 1 - step : step;
            for (const c of [right, right - 1]) {
                if (fixed[r][c]) continue;
                grid[r][c] = bit < words.length * 8 && ((words[bit >> 3] >> (7 - (bit & 7))) & 1) === 1;
                bit++;
            }
        }
    }

    let best = null;
    MASKS.forEach((isMasked, mask) => {
        writeFormat(mask);
        const candidate = grid.map((row, r) => row.map((dark, c) => (fixed[r][c] ? dark : dark !== isMasked(r, c))));
        const score = penalty(candidate);
        if (!best || score < best.score) best = { score, candidate };
    });
    return best.candidate;
}
