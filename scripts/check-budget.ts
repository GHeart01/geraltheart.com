/**
 * Checks each built page against the budget in docs/design.md ("Motion and performance budget"):
 * per page, compressed, CSS 12 KB, JavaScript 15 KB, two font files 80 KB in total, grain tile
 * 30 KB. Prints a table and exits 1 when a page is over.
 *
 *   npm run check:budget     (run `npm run build` first)
 *
 * How it counts, on the cautious side:
 *   CSS    every stylesheet the page links, gzip. A browser downloads a stylesheet even when its
 *          media attribute does not match, so desktop.css and phone.css are both counted.
 *   JS     the module the page links plus every chunk reachable from it by a static or dynamic
 *          import, gzip. That is more than any one device runs: it never loads the other
 *          device's chunk.
 *   Fonts  the woff2 files named in the stylesheets the page links, at file size (woff2 is
 *          already compressed).
 *   Grain  url() images in those stylesheets, at file size: the paper grain tile, /grain.webp,
 *          which site.css names with a version query that is ignored here.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const KB = 1024;

export const BUDGET = { css: 12 * KB, js: 15 * KB, fonts: 80 * KB, grain: 30 * KB } as const;
export const PAGES = ['index.html', 'work/index.html', 'experience/index.html', 'contact/index.html', 'resume/index.html', '404.html'];

export interface PageSizes {
  page: string;
  html: number;
  css: number;
  js: number;
  fonts: number;
  grain: number;
  over: (keyof typeof BUDGET)[];
}

const gzip = (file: string) => gzipSync(readFileSync(file), { level: 9 }).length;

function localRefs(dist: string, from: string, urls: Iterable<string>): string[] {
  const out: string[] = [];
  for (const u of urls) {
    if (/^(data:|https?:|\/\/)/.test(u)) continue;
    const path = u.startsWith('/') ? u : posix.join(posix.dirname(from), u);
    const clean = path.replace(/[?#].*$/, '');
    if (existsSync(join(dist, clean))) out.push(posix.normalize(clean));
  }
  return out;
}

export function measure(dist: string = join(ROOT, 'dist')): PageSizes[] {
  return PAGES.map((page) => {
    const html = readFileSync(join(dist, page), 'utf8');
    const from = '/' + page;

    const sheets = localRefs(
      dist,
      from,
      [...html.matchAll(/<link\b[^>]*rel="stylesheet"[^>]*>/g)].map((m) => /href="([^"]+)"/.exec(m[0])?.[1] ?? ''),
    );
    const fonts = new Set<string>();
    const images = new Set<string>();
    for (const sheet of sheets) {
      const css = readFileSync(join(dist, sheet), 'utf8');
      const urls = [...css.matchAll(/url\(\s*["']?([^"')]+)["']?\s*\)/g)].map((m) => m[1] ?? '');
      for (const ref of localRefs(dist, sheet, urls)) (/\.woff2?$/.test(ref) ? fonts : images).add(ref);
    }

    const scripts = new Set<string>();
    const queue = localRefs(
      dist,
      from,
      [...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((m) => m[1] ?? ''),
    );
    while (queue.length) {
      const file = queue.pop();
      if (!file || scripts.has(file)) continue;
      scripts.add(file);
      const js = readFileSync(join(dist, file), 'utf8');
      const imports = [...js.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+\.js)["']/g)].map((m) => m[1] ?? '');
      queue.push(...localRefs(dist, file, imports));
    }

    const sum = (files: Iterable<string>, size: (f: string) => number) =>
      [...files].reduce((n, f) => n + size(join(dist, f)), 0);
    const sizes = {
      css: sum(sheets, gzip),
      js: sum(scripts, gzip),
      fonts: sum(fonts, (f) => statSync(f).size),
      grain: sum(images, (f) => statSync(f).size),
    };
    const over = (Object.keys(BUDGET) as (keyof typeof BUDGET)[]).filter((k) => sizes[k] > BUDGET[k]);
    return { page, html: gzipSync(html, { level: 9 }).length, ...sizes, over };
  });
}

export function table(rows: PageSizes[]): string {
  const kb = (n: number) => (n / KB).toFixed(2).padStart(7);
  const head = `${'page'.padEnd(24)}${'HTML'.padStart(7)}${'CSS'.padStart(7)}${'JS'.padStart(7)}${'fonts'.padStart(7)}${'grain'.padStart(7)}`;
  const limit = `${'budget (KB)'.padEnd(24)}${''.padStart(7)}${kb(BUDGET.css)}${kb(BUDGET.js)}${kb(BUDGET.fonts)}${kb(BUDGET.grain)}`;
  const lines = rows.map(
    (r) => `${r.page.padEnd(24)}${kb(r.html)}${kb(r.css)}${kb(r.js)}${kb(r.fonts)}${kb(r.grain)}${r.over.length ? '  OVER: ' + r.over.join(', ') : ''}`,
  );
  return [head, limit, ...lines].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!existsSync(join(ROOT, 'dist', 'index.html'))) {
    console.error('check-budget: dist/ is missing. Run `npm run build` first.');
    process.exit(1);
  }
  const rows = measure();
  console.log('Sizes in KB (1 KB = 1024 bytes). HTML, CSS and JS are gzip -9; fonts and images are file sizes.\n');
  console.log(table(rows));
  if (rows.some((r) => r.over.length)) {
    console.error('\ncheck-budget: over budget');
    process.exit(1);
  }
  console.log('\ncheck-budget: every page is within budget');
}
