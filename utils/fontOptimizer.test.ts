import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { assertAllowedUrl, buildCssUrl, cssHasVariableWeight, extractUrls, familyNameCandidates, preferLatinSubset } from './fontOptimizer';

describe('buildCssUrl', () => {
    it('codifica la familia y los pesos', () => {
        assert.equal(
            buildCssUrl('Open Sans', [400, 700]),
            'https://fonts.googleapis.com/css2?family=Open%20Sans:wght@400;700&display=swap'
        );
    });

    it('añade ital cuando se pide cursiva', () => {
        assert.equal(
            buildCssUrl('Roboto', [400, 700], true),
            'https://fonts.googleapis.com/css2?family=Roboto:ital,wght@0,400;0,700;1,400;1,700&display=swap'
        );
    });

    it('pide el eje completo para fuente variable', () => {
        assert.equal(
            buildCssUrl('Inter', [300, 700], false, true),
            'https://fonts.googleapis.com/css2?family=Inter:wght@100..900&display=swap'
        );
    });

    it('añade ital en el eje variable', () => {
        assert.equal(
            buildCssUrl('Inter', [400], true, true),
            'https://fonts.googleapis.com/css2?family=Inter:ital,wght@0,100..900;1,100..900&display=swap'
        );
    });
});

describe('extractUrls', () => {
    it('extrae url, formato, peso y estilo', () => {
        const css = `
@font-face {
  font-family: 'Roboto';
  font-style: italic;
  font-weight: 700;
  src: url(https://fonts.gstatic.com/s/roboto/v1/bold-italic.woff2) format('woff2');
}`;
        assert.deepEqual(extractUrls(css), [{
            url: 'https://fonts.gstatic.com/s/roboto/v1/bold-italic.woff2',
            format: 'woff2',
            weight: '700',
            style: 'italic',
        }]);
    });

    it('extrae un rango de peso variable y unicode-range', () => {
        const css = `
@font-face {
  font-family: 'Inter';
  font-style: normal;
  font-weight: 100 900;
  unicode-range: U+0000-00FF;
  src: url(https://fonts.gstatic.com/s/inter/v18/variable.woff2) format('woff2');
}`;
        assert.deepEqual(extractUrls(css), [{
            url: 'https://fonts.gstatic.com/s/inter/v18/variable.woff2',
            format: 'woff2',
            weight: '100 900',
            style: 'normal',
            unicodeRange: 'U+0000-00FF',
        }]);
    });

    it('usa 400 y normal si faltan peso y estilo', () => {
        const css = `
@font-face {
  font-family: 'Roboto';
  src: url(https://fonts.gstatic.com/s/roboto/v1/regular.woff) format("woff");
}`;
        const [entry] = extractUrls(css);
        assert.equal(entry.weight, '400');
        assert.equal(entry.style, 'normal');
        assert.equal(entry.format, 'woff');
    });
});

describe('familyNameCandidates', () => {
    it('separa geistmono en Geist Mono', () => {
        const names = familyNameCandidates('geistmono');
        assert.ok(names.includes('Geist Mono'));
    });

    it('separa GeistMono en Geist Mono', () => {
        const names = familyNameCandidates('GeistMono');
        assert.ok(names.includes('Geist Mono'));
    });
});

describe('cssHasVariableWeight', () => {
    it('detecta un eje de grosores', () => {
        assert.equal(cssHasVariableWeight(`
@font-face {
  font-weight: 100 900;
  src: url(https://fonts.gstatic.com/s/inter/v1/a.woff2) format('woff2');
}`), true);
        assert.equal(cssHasVariableWeight(`
@font-face {
  font-weight: 400;
  src: url(https://fonts.gstatic.com/s/roboto/v1/a.woff2) format('woff2');
}`), false);
    });
});

describe('preferLatinSubset', () => {
    it('se queda con el face latino si hay varios unicode-range', () => {
        const selected = preferLatinSubset([
            { url: 'cyrillic.woff2', format: 'woff2', weight: '100 900', style: 'normal', unicodeRange: 'U+0301, U+0400-045F' },
            { url: 'latin.woff2', format: 'woff2', weight: '100 900', style: 'normal', unicodeRange: 'U+0000-00FF, U+0131' },
            { url: 'greek.woff2', format: 'woff2', weight: '100 900', style: 'normal', unicodeRange: 'U+0370-0377' },
        ]);
        assert.equal(selected.length, 1);
        assert.equal(selected[0].url, 'latin.woff2');
    });
});

describe('assertAllowedUrl', () => {
    it('acepta hosts de Google Fonts por HTTPS', () => {
        const parsed = assertAllowedUrl('https://fonts.gstatic.com/s/roboto/file.woff2');
        assert.equal(parsed.hostname, 'fonts.gstatic.com');
    });

    it('rechaza otro host', () => {
        assert.throws(() => assertAllowedUrl('https://evil.example/font.woff2'), /no permitido/);
    });

    it('rechaza HTTP', () => {
        assert.throws(() => assertAllowedUrl('http://fonts.googleapis.com/css2'), /HTTPS/);
    });
});
