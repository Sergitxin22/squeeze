import { NextRequest, NextResponse } from 'next/server';
import path from 'path';
import os from 'os';
import fs from 'fs';
import { downloadGoogleFont, resolveGoogleFontFamily } from '../../../utils/fontOptimizer';
import {
    checkRateLimit,
    parseFontFamily,
    parseFontWeights,
    parseIncludeItalic,
    parseVariable,
} from '../../../utils/apiGuards';

export const runtime = 'nodejs';

export async function POST(request: NextRequest) {
    const limited = checkRateLimit(request, 'optimize-font', 'RATE_LIMIT_FONT_PER_MIN');
    if (limited) {
        return limited;
    }

    let body: unknown;
    try {
        body = await request.json();
    } catch {
        return NextResponse.json({ error: 'JSON no valido' }, { status: 400 });
    }

    const payload = body as {
        family?: unknown;
        weights?: unknown;
        includeItalic?: unknown;
        ital?: unknown;
        variable?: unknown;
    };
    const family = parseFontFamily(payload.family);
    const weights = parseFontWeights(payload.weights);
    const includeItalic = parseIncludeItalic(payload.includeItalic ?? payload.ital);
    const variable = parseVariable(payload.variable);

    if (!family) {
        return NextResponse.json({ error: 'Nombre de fuente no valido' }, { status: 400 });
    }

    const resolvedFamily = await resolveGoogleFontFamily(family);
    if (!resolvedFamily) {
        return NextResponse.json({ error: `La fuente "${family}" no ha sido encontrada. Verifica que el nombre sea exacto y que esté disponible en Google Fonts.` }, { status: 404 });
    }

    if (!variable && weights.length === 0) {
        return NextResponse.json({ error: 'Selecciona al menos un grosor valido' }, { status: 400 });
    }

    const downloadWeights = variable ? (weights.length > 0 ? weights : [400]) : weights;

    const tempDir = path.join(os.tmpdir(), `font-opt-${Date.now()}-${crypto.randomUUID()}`);

    try {
        fs.mkdirSync(tempDir, { recursive: true });

        const downloaded = await downloadGoogleFont(resolvedFamily, downloadWeights, tempDir, includeItalic, variable);

        const files = downloaded.map((file) => ({
            name: file.filename,
            type: `font/${file.format}`,
            data: file.buffer.toString('base64'),
            size: file.buffer.length,
            format: file.format,
            weight: file.weight,
            style: file.style,
            variable: file.variable,
        }));

        const filesByType = { ttf: 0, woff: 0, woff2: 0 };
        for (const file of files) {
            const ext = path.extname(file.name).slice(1) as 'ttf' | 'woff' | 'woff2';
            if (filesByType[ext] !== undefined) filesByType[ext]++;
        }

        const formatMap: { [key: string]: string } = {
            ttf: 'truetype',
            woff: 'woff',
            woff2: 'woff2',
        };

        const cssBlocks: string[] = [];
        const filesByGroup: { [key: string]: typeof downloaded } = {};
        for (const file of downloaded) {
            const key = `${file.style}|${file.weight}|${file.unicodeRange || ''}`;
            if (!filesByGroup[key]) filesByGroup[key] = [];
            filesByGroup[key].push(file);
        }

        for (const key of Object.keys(filesByGroup)) {
            const groupFiles = filesByGroup[key];
            const { style, weight, unicodeRange, variable: isVariable } = groupFiles[0];

            groupFiles.sort((a, b) => {
                const order = { woff2: 1, woff: 2, ttf: 3 };
                return (order[a.format as keyof typeof order] || 3) - (order[b.format as keyof typeof order] || 3);
            });

            const weightNames: Record<string, string> = {
                '100': 'Thin',
                '200': 'ExtraLight',
                '300': 'Light',
                '400': 'Regular',
                '500': 'Medium',
                '600': 'SemiBold',
                '700': 'Bold',
                '800': 'ExtraBold',
                '900': 'Black',
            };
            const weightName = isVariable ? 'Variable' : (weightNames[weight] || 'Regular');
            const styleLabel = style === 'italic' ? ' Italic' : '';

            const fileSrc = groupFiles.map((file) => {
                const cssFormat = formatMap[file.format] || file.format;
                return `url("./${file.filename}") format("${cssFormat}")`;
            });

            const srcLines = isVariable
                ? fileSrc
                : [
                    `local("${resolvedFamily}")`,
                    `local("${resolvedFamily} ${weightName}${styleLabel}")`,
                    `local("${resolvedFamily.replace(/\s+/g, '')}-${weightName}${styleLabel.trim()}")`,
                    ...fileSrc,
                ];

            const unicodeLine = unicodeRange ? `\n    unicode-range: ${unicodeRange};` : '';

            cssBlocks.push(`@font-face {
    font-family: "${resolvedFamily}";
    src: ${srcLines.join(',\n        ')};
    font-weight: ${weight};
    font-style: ${style};
    font-display: swap;${unicodeLine}
}`);
        }

        return NextResponse.json({
            files,
            css: cssBlocks.join('\n\n'),
            summary: {
                ttf: filesByType.ttf,
                woff: filesByType.woff,
                woff2: filesByType.woff2,
                total: files.length,
            },
        });
    } catch (err) {
        console.error('Error en la optimizacion de fuentes:', err);
        const message = err instanceof Error ? err.message : 'Error al optimizar la fuente';
        const userMessage = message.includes('not found') || message.includes('not available')
            ? message
            : 'Error al optimizar la fuente';
        return NextResponse.json({ error: userMessage }, { status: 500 });
    } finally {
        fs.rmSync(tempDir, { recursive: true, force: true });
    }
}
