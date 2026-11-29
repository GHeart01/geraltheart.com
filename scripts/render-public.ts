/**
 * Renders the files in public/ that are pictures of the site itself, with a local headless Chrome:
 *
 *   geralt-heart-resume.pdf   /resume/ printed with its print stylesheet (Letter)
 *   og.png                    the landing poster at 1200 x 630, for link previews
 *   favicon.ico and the PNG icons, drawn from public/favicon.svg
 *
 *   npm run render:public     builds first, then writes the files into public/
 *
 * Run it after changing the resume content, print.css, the poster or favicon.svg, and commit the
 * results. It is not part of `npm run build`: Cloudflare's build image has no Chrome, and these
 * files change rarely. The PDF holds what the page holds and nothing else; the page is loaded from
 * a server on 127.0.0.1, and the script fails if that address ends up inside the PDF.
 *
 * Two things about the PDF:
 * - It is printed with static cuts of the two type families, not with the variable fonts the site
 *   serves. Chrome embeds a variable font in a way Apple's PDF reader (Preview, Safari, Quick Look,
 *   iOS) cannot map back to text: words break in the middle, and search and copy fail. The static
 *   files are development dependencies, used here only; the site never serves them.
 * - It records a fingerprint of what it was printed from (the text of /resume/ and print.css) in
 *   its Creator field. tests/resume-pdf.test.ts compares that with the built page, so a PDF that has
 *   fallen behind the resume fails the tests until this script is run again. The content lint
 *   cannot read inside a PDF; this is what ties the PDF to the page the lint does read.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { RESUME_PDF_PATH, SHARE_IMAGE } from '../src/render/index';
import { DIST, ROOT, build } from './build';
import { freezeFields, launchChrome, serveStatic, type Browser } from './chrome';

const PUBLIC = join(ROOT, 'public');

const CREATOR = /\/Creator \(((?:\\.|[^\\)])*)\)/;
const SITE_NAME = 'geraltheart.com';

/**
 * A short hash of what the resume PDF is printed from: the text of the /resume/ page's main
 * element and the built print stylesheet. Asset file names, scripts and the header and footer
 * (which are not printed) are left out, so only a change the paper would show changes it.
 */
export function resumeFingerprint(dist: string = DIST): string {
  const html = readFileSync(join(dist, 'resume', 'index.html'), 'utf8');
  const main = /<main\b[^>]*>([\s\S]*?)<\/main>/.exec(html)?.[1];
  if (main === undefined) throw new Error('resume fingerprint: /resume/ has no main element');
  const text = main.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const assets = join(dist, 'assets');
  const sheet = readdirSync(assets).find((f) => /^print-[^.]+\.css$/.test(f));
  if (!sheet) throw new Error('resume fingerprint: no built print stylesheet');
  return createHash('sha256').update(text).update('\n').update(readFileSync(join(assets, sheet))).digest('hex').slice(0, 20);
}

/** The fingerprint a resume PDF carries in its Creator field, or null when it has none. */
export function pdfFingerprint(pdf: Buffer): string | null {
  const creator = CREATOR.exec(pdf.toString('latin1'))?.[1] ?? '';
  return new RegExp(`^${SITE_NAME.replace(/\./g, '\\.')} ([0-9a-f]{20})\\s*$`).exec(creator)?.[1] ?? null;
}

/** The PostScript names of the fonts embedded in a PDF, without their subset prefixes. */
export function pdfFontNames(pdf: Buffer): string[] {
  return [...new Set([...pdf.toString('latin1').matchAll(/\/FontName \/(?:[A-Z]{6}\+)?([^\s/<>[\]()]+)/g)].map((m) => m[1] ?? ''))].sort();
}

/**
 * Chrome records its user agent string, with the operating system and browser version, as the
 * PDF's Creator. It is overwritten with the site's name and the fingerprint, padded to the same
 * length so that no offset in the file moves.
 */
function stampCreator(pdf: Buffer, fingerprint: string): Buffer {
  const match = CREATOR.exec(pdf.toString('latin1'));
  const stamp = `${SITE_NAME} ${fingerprint}`;
  if (!match?.[1] || match[1].length < stamp.length) throw new Error('the resume PDF has no Creator field to write the fingerprint into');
  const out = Buffer.from(pdf);
  out.write(stamp.padEnd(match[1].length), match.index + '/Creator ('.length, 'latin1');
  return out;
}

/**
 * The static cuts the PDF is set in, as the families print.css would otherwise take from the
 * variable fonts. Encode Sans comes in two widths because the site uses two: the tracked capitals
 * are fully expanded (125%), everything else sits near semi-expanded (112.5%).
 */
const PRINT_FACES = [
  { family: 'STIX Two Text Print', pkg: 'stix-two-text', stretch: '100%' },
  { family: 'Encode Sans Print', pkg: 'encode-sans-semi-expanded', stretch: '112.5%' },
  { family: 'Encode Sans Print', pkg: 'encode-sans-expanded', stretch: '125%' },
] as const;
const PRINT_WEIGHTS = [400, 500, 600, 700] as const;

/** A stylesheet that defines those faces (the files inlined) and points --serif and --sans at them. */
export function printFontCss(): string {
  const faces = PRINT_FACES.flatMap(({ family, pkg, stretch }) =>
    PRINT_WEIGHTS.map((weight) => {
      const file = join(ROOT, 'node_modules', '@fontsource', pkg, 'files', `${pkg}-latin-${weight}-normal.woff2`);
      const data = readFileSync(file).toString('base64');
      return `@font-face{font-family:'${family}';font-style:normal;font-weight:${weight};font-stretch:${stretch};src:url(data:font/woff2;base64,${data}) format('woff2')}`;
    }),
  );
  return `${faces.join('')}:root{--serif:'STIX Two Text Print',serif;--sans:'Encode Sans Print',sans-serif}`;
}

async function resumePdf(browser: Browser, origin: string): Promise<Buffer> {
  await browser.viewport(1440, 900);
  await browser.goto(`${origin}/resume/`);
  // Swap in the static cuts and wait until every one of them is ready, so that none is replaced
  // by a fallback on paper.
  const ready = await browser.evaluate<number>(`(async () => {
    const style = document.createElement('style');
    style.textContent = ${JSON.stringify(printFontCss())};
    document.head.append(style);
    const faces = [...document.fonts].filter((f) => / Print$/.test(f.family.replace(/["']/g, '')));
    await Promise.all(faces.map((f) => f.load()));
    await document.fonts.ready;
    return faces.filter((f) => f.status === 'loaded').length;
  })()`);
  const wanted = PRINT_FACES.length * PRINT_WEIGHTS.length;
  if (ready !== wanted) throw new Error(`the resume PDF needs ${wanted} static font faces, and ${ready} loaded`);
  const { data } = await browser.send<{ data: string }>('Page.printToPDF', {
    preferCSSPageSize: true,
    displayHeaderFooter: false,
    printBackground: true,
    generateTaggedPDF: true,
  });
  const pdf = stampCreator(Buffer.from(data, 'base64'), resumeFingerprint());
  const host = new URL(origin).host;
  if (pdf.includes(host) || pdf.includes('localhost')) throw new Error('the resume PDF contains a local address');
  // A variable font shows up under the name of its default instance. Its text cannot be read back
  // in Apple's PDF reader, so the print must not have fallen back to one.
  const fonts = pdfFontNames(pdf);
  const variable = fonts.filter((name) => !STATIC_FONT.test(name));
  if (!fonts.length || variable.length) throw new Error(`the resume PDF embeds fonts other than the static cuts: ${variable.join(', ') || 'none found'}`);
  return pdf;
}

/** The names Chrome gives the static cuts in a PDF. */
export const STATIC_FONT = /^(STIXTwoText-(Regular|Medium|SemiBold|Bold)|EncodeSans(Semi)?Expanded-(Regular|Medium|SemiBold|Bold))$/;

/** The poster with its fields on their first keyframe. */
async function shareImage(browser: Browser, origin: string): Promise<Buffer> {
  await browser.viewport(SHARE_IMAGE.width, SHARE_IMAGE.height);
  await browser.goto(`${origin}/`);
  await browser.evaluate(freezeFields(0));
  return browser.screenshot();
}

async function icon(browser: Browser, origin: string, size: number): Promise<Buffer> {
  await browser.viewport(Math.max(size, 641), Math.max(size, 400));
  await browser.goto(`${origin}/favicon.svg`, 50);
  await browser.evaluate(`(() => {
    const svg = document.documentElement;
    svg.setAttribute('width', '${size}');
    svg.setAttribute('height', '${size}');
    svg.style.cssText = 'position:fixed;left:0;top:0';
  })()`);
  const shot = await browser.send<{ data: string }>('Page.captureScreenshot', {
    format: 'png',
    clip: { x: 0, y: 0, width: size, height: size, scale: 1 },
  });
  return Buffer.from(shot.data, 'base64');
}

/** An .ico file that holds PNG images as they are (every current browser reads these). */
function ico(images: { size: number; png: Buffer }[]): Buffer {
  const header = Buffer.alloc(6 + 16 * images.length);
  header.writeUInt16LE(1, 2); // type: icon
  header.writeUInt16LE(images.length, 4);
  let offset = header.length;
  images.forEach(({ size, png }, i) => {
    const at = 6 + 16 * i;
    header.writeUInt8(size, at); // width
    header.writeUInt8(size, at + 1); // height
    header.writeUInt16LE(1, at + 4); // colour planes
    header.writeUInt16LE(32, at + 6); // bits per pixel
    header.writeUInt32LE(png.length, at + 8);
    header.writeUInt32LE(offset, at + 12);
    offset += png.length;
  });
  return Buffer.concat([header, ...images.map((i) => i.png)]);
}

export async function renderPublic(): Promise<string[]> {
  await build();
  const server = await serveStatic(DIST);
  const browser = await launchChrome();
  const written: string[] = [];
  const save = async (name: string, data: Buffer) => {
    await writeFile(join(PUBLIC, name), data);
    written.push(`${name} (${data.length} bytes)`);
  };
  try {
    await save(RESUME_PDF_PATH.slice(1), await resumePdf(browser, server.origin));
    await save(SHARE_IMAGE.path.slice(1), await shareImage(browser, server.origin));
    const png = new Map<number, Buffer>();
    for (const size of [16, 32, 48, 180, 192, 512]) png.set(size, await icon(browser, server.origin, size));
    const need = (size: number) => png.get(size) ?? Buffer.alloc(0);
    await save('favicon-16x16.png', need(16));
    await save('favicon-32x32.png', need(32));
    await save('apple-touch-icon.png', need(180));
    await save('android-chrome-192x192.png', need(192));
    await save('android-chrome-512x512.png', need(512));
    await save('favicon.ico', ico([16, 32, 48].map((size) => ({ size, png: need(size) }))));
  } finally {
    await browser.close();
    await server.close();
  }
  // dist/ was built before these files existed or changed: build again so it carries them.
  await build();
  return written;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const line of await renderPublic()) console.log(`public/${line}`);
}
