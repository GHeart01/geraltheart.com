/**
 * The resume PDF in public/. It is a print of the /resume/ page, made by `npm run render:public`
 * with a local Chrome, and committed. Nothing in the build remakes it, and the content lint cannot
 * read inside it, so these tests are what keep it in step with the page.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROOT } from '../scripts/build';
import { STATIC_FONT, pdfFingerprint, pdfFontNames, resumeFingerprint } from '../scripts/render-public';
import { RESUME_PDF_PATH } from '../src/render/index';

const file = join(ROOT, 'public', RESUME_PDF_PATH);

describe.runIf(existsSync(file))('the resume PDF', () => {
  const pdf = readFileSync(file);

  it('was printed from the resume page as it is now (if this fails, run `npm run render:public`)', () => {
    // The fingerprint covers the text of /resume/ and print.css. The page is linted for private
    // details; the PDF can only be trusted to hold the same text while the two match.
    expect(pdfFingerprint(pdf)).toBe(resumeFingerprint());
  });

  it('embeds static font cuts only, so that Apple’s PDF reader can search and copy its text', () => {
    // A variable font appears under the name of its default instance (EncodeSans-CondensedThin,
    // STIXTwoText) and its text comes out of PDFKit broken in the middle of words.
    const fonts = pdfFontNames(pdf);
    expect(fonts.length).toBeGreaterThanOrEqual(3);
    for (const name of fonts) expect(name).toMatch(STATIC_FONT);
    expect(fonts).toContain('STIXTwoText-Regular');
  });

  it('says nothing about the machine that made it', () => {
    const text = pdf.toString('latin1');
    expect(text).not.toMatch(/Mozilla|Macintosh|HeadlessChrome|localhost|127\.0\.0\.1/);
    expect(text).toMatch(/\/Creator \(geraltheart\.com [0-9a-f]{20} *\)/);
  });
});

describe('the fingerprint', () => {
  it('reads back what was written, and nothing from a PDF without one', () => {
    expect(pdfFingerprint(Buffer.from('<< /Creator (geraltheart.com 0123456789abcdef0123      ) >>'))).toBe('0123456789abcdef0123');
    expect(pdfFingerprint(Buffer.from('<< /Creator (geraltheart.com                          ) >>'))).toBeNull();
    expect(pdfFingerprint(Buffer.from('<< /Producer (Skia/PDF) >>'))).toBeNull();
  });

  it('is twenty hexadecimal digits', () => {
    expect(resumeFingerprint()).toMatch(/^[0-9a-f]{20}$/);
  });
});
