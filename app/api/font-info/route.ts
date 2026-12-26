import { NextRequest, NextResponse } from 'next/server';
import { googleFontSupportsVariable, resolveGoogleFontFamily } from '../../../utils/fontOptimizer';
import { checkRateLimit, parseFontFamily } from '../../../utils/apiGuards';

export const runtime = 'nodejs';

export async function GET(request: NextRequest) {
    const limited = checkRateLimit(request, 'font-info', 'RATE_LIMIT_FONT_PER_MIN');
    if (limited) {
        return limited;
    }

    const family = parseFontFamily(request.nextUrl.searchParams.get('family'));
    if (!family) {
        return NextResponse.json({ variable: false, family: null });
    }

    const resolved = await resolveGoogleFontFamily(family);
    if (!resolved) {
        return NextResponse.json({ variable: false, family: null });
    }

    const variable = await googleFontSupportsVariable(resolved);
    return NextResponse.json({ variable, family: resolved });
}
