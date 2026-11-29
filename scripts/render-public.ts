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
 */
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { RESUME_PDF_PATH, SHARE_IMAGE } from '../src/render/index';
import { DIST, ROOT, build } from './build';
import { freezeFields, launchChrome, serveStatic, type Browser } from './chrome';

const PUBLIC = join(ROOT, 'public');

/**
 * Chrome records its user agent string, with the operating system and browser version, as the
 * PDF's Creator. It is overwritten with the site's name, padded to the same length so that no
 * offset in the file moves.
 */
function scrubCreator(pdf: Buffer): Buffer {
  const match = /\/Creator \(((?:\\.|[^\\)])*)\)/.exec(pdf.toString('latin1'));
  if (!match?.[1]) return pdf;
  const length = match[1].length;
  const out = Buffer.from(pdf);
  out.write('geraltheart.com'.padEnd(length).slice(0, length), match.index + '/Creator ('.length, 'latin1');
  return out;
}

async function resumePdf(browser: Browser, origin: string): Promise<Buffer> {
  await browser.viewport(1440, 900);
  await browser.goto(`${origin}/resume/`);
  const { data } = await browser.send<{ data: string }>('Page.printToPDF', {
    preferCSSPageSize: true,
    displayHeaderFooter: false,
    printBackground: true,
    generateTaggedPDF: true,
  });
  const pdf = scrubCreator(Buffer.from(data, 'base64'));
  const host = new URL(origin).host;
  if (pdf.includes(host) || pdf.includes('localhost')) throw new Error('the resume PDF contains a local address');
  return pdf;
}

/** The poster with its fields on their first keyframe and without the pause control. */
async function shareImage(browser: Browser, origin: string): Promise<Buffer> {
  await browser.viewport(SHARE_IMAGE.width, SHARE_IMAGE.height);
  await browser.goto(`${origin}/`);
  await browser.evaluate(freezeFields(0));
  await browser.evaluate(`document.querySelector('.motion').style.display = 'none'`);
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
