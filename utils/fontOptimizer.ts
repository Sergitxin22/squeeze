import https from 'https';
import { URL } from 'url';
import fs from 'fs';
import path from 'path';

const ALLOWED_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);
const MAX_REDIRECTS = 3;
const MAX_DOWNLOAD_BYTES = 2 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 15_000;

const UA = {
    woff2: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36',
    woff: 'Mozilla/5.0 (compatible; MSIE 9.0; Windows NT 6.1; Trident/5.0)',
    ttf: 'Mozilla/5.0 (Macintosh; U; Intel Mac OS X 10_6_3; en-us) AppleWebKit/533.16 (KHTML, like Gecko) Version/5.0 Safari/533.16',
};

export function assertAllowedUrl(urlString: string): URL {
    let parsed: URL;
    try {
        parsed = new URL(urlString);
    } catch {
        throw new Error('URL de fuente no valida');
    }

    if (parsed.protocol !== 'https:') {
        throw new Error('Solo se permiten descargas HTTPS');
    }

    if (!ALLOWED_HOSTS.has(parsed.hostname)) {
        throw new Error('Host de fuente no permitido');
    }

    return parsed;
}

function fetchUrl(url: string, ua: string, redirectsLeft = MAX_REDIRECTS): Promise<Buffer> {
    const parsed = assertAllowedUrl(url);

    return new Promise((resolve, reject) => {
        const request = https.get(parsed, { headers: { 'User-Agent': ua } }, (res) => {
            if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                if (redirectsLeft <= 0) {
                    res.resume();
                    return reject(new Error('Demasiadas redirecciones'));
                }
                try {
                    const nextUrl = new URL(res.headers.location, parsed).toString();
                    res.resume();
                    return resolve(fetchUrl(nextUrl, ua, redirectsLeft - 1));
                } catch {
                    res.resume();
                    return reject(new Error('Redireccion no valida'));
                }
            }

            if (res.statusCode !== 200) {
                res.resume();
                return reject(new Error(`HTTP ${res.statusCode}`));
            }

            const contentLength = Number(res.headers['content-length'] || 0);
            if (contentLength > MAX_DOWNLOAD_BYTES) {
                res.destroy();
                return reject(new Error('Archivo de fuente demasiado grande'));
            }

            const chunks: Buffer[] = [];
            let received = 0;

            res.on('data', (chunk: Buffer) => {
                received += chunk.length;
                if (received > MAX_DOWNLOAD_BYTES) {
                    res.destroy();
                    return reject(new Error('Archivo de fuente demasiado grande'));
                }
                chunks.push(chunk);
            });
            res.on('end', () => resolve(Buffer.concat(chunks)));
            res.on('error', reject);
        });

        request.setTimeout(REQUEST_TIMEOUT_MS, () => {
            request.destroy(new Error('Tiempo de espera agotado'));
        });
        request.on('error', reject);
    });
}

export type FontFaceUrl = {
    url: string;
    format: string;
    weight: string;
    style: string;
    unicodeRange?: string;
};

export type DownloadedFontFile = {
    filename: string;
    buffer: Buffer;
    weight: string;
    style: string;
    format: string;
    unicodeRange?: string;
    variable: boolean;
};

export function extractUrls(css: string): FontFaceUrl[] {
    const entries: FontFaceUrl[] = [];
    const blocks = css.split('@font-face');

    for (const block of blocks) {
        if (!block.trim()) continue;

        const weightMatch = block.match(/font-weight:\s*(\d+(?:\s+\d+)?)/);
        const weight = weightMatch ? weightMatch[1] : '400';

        const styleMatch = block.match(/font-style:\s*([a-z]+)/);
        const style = styleMatch ? styleMatch[1] : 'normal';

        const unicodeMatch = block.match(/unicode-range:\s*([^;]+)/);
        const unicodeRange = unicodeMatch ? unicodeMatch[1].trim() : undefined;

        const srcMatch = block.match(/src:\s*([^;]+)/);
        if (srcMatch) {
            const srcValue = srcMatch[1];
            for (const urlMatch of srcValue.matchAll(/url\(([^)]+)\)\s*format\(['"]?([^'")]+)['"]?\)/g)) {
                entries.push({
                    url: urlMatch[1].replace(/['"]/g, ''),
                    format: urlMatch[2].toLowerCase(),
                    weight,
                    style,
                    ...(unicodeRange ? { unicodeRange } : {}),
                });
            }
        }
    }

    return entries;
}

export function preferLatinSubset(entries: FontFaceUrl[]): FontFaceUrl[] {
    if (entries.length <= 1) {
        return entries;
    }

    const latin = entries.filter((entry) =>
        !entry.unicodeRange || /U\+0000-00FF/i.test(entry.unicodeRange)
    );

    return latin.length > 0 ? latin : entries;
}

export function buildCssUrl(family: string, weights: number[], includeItalic = false, variable = false) {
    const encodedFamily = encodeURIComponent(family);
    if (variable) {
        if (!includeItalic) {
            return `https://fonts.googleapis.com/css2?family=${encodedFamily}:wght@100..900&display=swap`;
        }
        return `https://fonts.googleapis.com/css2?family=${encodedFamily}:ital,wght@0,100..900;1,100..900&display=swap`;
    }

    if (!includeItalic) {
        return `https://fonts.googleapis.com/css2?family=${encodedFamily}:wght@${weights.join(';')}&display=swap`;
    }

    const pairs = [
        ...weights.map((weight) => `0,${weight}`),
        ...weights.map((weight) => `1,${weight}`),
    ];
    return `https://fonts.googleapis.com/css2?family=${encodedFamily}:ital,wght@${pairs.join(';')}&display=swap`;
}

export function cssHasVariableWeight(css: string): boolean {
    return extractUrls(css).some((entry) => /\d+\s+\d+/.test(entry.weight));
}

const FAMILY_TOKENS = [
    'ExtraCondensed',
    'SemiCondensed',
    'ExtraBold',
    'ExtraLight',
    'Condensed',
    'Display',
    'Mono',
    'Sans',
    'Serif',
    'Text',
    'Narrow',
    'Slab',
];

function titleCaseFamily(name: string): string {
    return name
        .split(/\s+/)
        .filter(Boolean)
        .map((word) => word.charAt(0).toUpperCase() + word.slice(1).toLowerCase())
        .join(' ');
}

function splitFamilyTokens(name: string): string {
    let result = name.replace(/([a-z])([A-Z])/g, '$1 $2');
    for (const token of FAMILY_TOKENS) {
        result = result.replace(new RegExp(`(${token})$`, 'i'), ' $1');
    }
    return result.replace(/\s+/g, ' ').trim();
}

export function familyNameCandidates(input: string): string[] {
    const raw = input.trim().replace(/\s+/g, ' ');
    const split = splitFamilyTokens(raw);
    return [...new Set([raw, titleCaseFamily(raw), split, titleCaseFamily(split)].filter(Boolean))];
}

async function googleFontCssExists(family: string): Promise<boolean> {
    const cssUrl = buildCssUrl(family, [400], false, false);
    const css = await fetchUrl(cssUrl, UA.woff2).then((buffer) => buffer.toString('utf8'));
    return css.includes('@font-face');
}

export async function resolveGoogleFontFamily(input: string): Promise<string | null> {
    for (const candidate of familyNameCandidates(input)) {
        try {
            if (await googleFontCssExists(candidate)) {
                return candidate;
            }
        } catch {
            continue;
        }
    }
    return null;
}

export async function googleFontSupportsVariable(family: string): Promise<boolean> {
    try {
        const cssUrl = buildCssUrl(family, [400], false, true);
        const css = await fetchUrl(cssUrl, UA.woff2).then((buffer) => buffer.toString('utf8'));
        if (!css.includes('@font-face')) {
            return false;
        }
        return cssHasVariableWeight(css);
    } catch {
        return false;
    }
}

function uniqueFilename(used: Set<string>, filename: string) {
    if (!used.has(filename)) {
        used.add(filename);
        return filename;
    }

    const extIndex = filename.lastIndexOf('.');
    const stem = extIndex === -1 ? filename : filename.slice(0, extIndex);
    const ext = extIndex === -1 ? '' : filename.slice(extIndex);
    let i = 2;
    let next = `${stem}-${i}${ext}`;
    while (used.has(next)) {
        i += 1;
        next = `${stem}-${i}${ext}`;
    }
    used.add(next);
    return next;
}

export async function downloadGoogleFont(
    family: string,
    weights: number[],
    outDir: string,
    includeItalic = false,
    variable = false,
): Promise<DownloadedFontFile[]> {
    if (!fs.existsSync(outDir)) fs.mkdirSync(outDir, { recursive: true });
    const downloaded: DownloadedFontFile[] = [];
    const usedNames = new Set<string>();

    for (const [format, ua] of Object.entries(UA)) {
        const cssUrl = buildCssUrl(family, weights, includeItalic, variable);
        try {
            const css = await fetchUrl(cssUrl, ua).then((buffer) => buffer.toString('utf8'));

            if (!css || css.trim().length === 0 || !css.includes('@font-face')) {
                continue;
            }

            const parsed = extractUrls(css);
            const urls = preferLatinSubset(parsed);
            if (urls.length === 0) {
                continue;
            }

            for (const { url, weight, style, unicodeRange } of urls) {
                const isVariable = /\d+\s+\d+/.test(weight);
                if (variable && !isVariable) {
                    continue;
                }

                try {
                    const buffer = await fetchUrl(url, ua);
                    const familySlug = family.toLowerCase().replace(/\s+/g, '-');
                    const weightSlug = weight.replace(/\s+/g, '-');
                    const baseName = isVariable
                        ? `${familySlug}-${style}-variable-${weightSlug}.${format}`
                        : `${familySlug}-${style}-${weightSlug}.${format}`;
                    const filename = uniqueFilename(usedNames, baseName);
                    fs.writeFileSync(path.join(outDir, filename), buffer);
                    downloaded.push({
                        filename,
                        buffer,
                        weight,
                        style,
                        format,
                        unicodeRange,
                        variable: isVariable,
                    });
                } catch (err) {
                    console.error(`Error descargando ${url}:`, err);
                }
            }
        } catch (err) {
            console.error(`Error descargando CSS para UA ${format}:`, err);
        }
    }

    if (downloaded.length === 0) {
        throw new Error(`Font '${family}' not found or is not available in Google Fonts. Please verify the exact font name.`);
    }

    return downloaded;
}
