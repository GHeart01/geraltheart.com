/**
 * Builds the site into dist/.
 *
 * Everything is written into a staging directory beside dist/ (dist.tmp-<process id>) and that
 * directory is renamed into place at the end. A reader such as the content lint, the tests or a
 * running dev server therefore never sees a half-written site, and a failed build leaves the
 * previous dist/ untouched.
 *
 *   1. copies public/ into the staging directory as-is (binary files byte for byte, no .DS_Store)
 *   2. generates the field geometry and bundles the stylesheets (minified, content-hashed);
 *      the two font files travel with site.css and are hashed the same way
 *   3. bundles the client script: boot.js, plus the desktop and console files it imports later
 *   4. renders the pages and the 404 page with those file names
 *   5. writes /index.md and each page's markdown copy (/work/index.md, ...), /llms.txt, /robots.txt
 *      and /sitemap.xml
 *
 * Run with `npm run build`. Tests import build() directly.
 */
import { cp, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as esbuild from 'esbuild';
import { site } from '../content/site';
import { renderLlmsTxt } from '../src/render/ai/llms';
import { markdownPath, renderMarkdown, renderPageMarkdown } from '../src/render/ai/markdown';
import { renderRobots } from '../src/render/ai/robots';
import { renderSitemap } from '../src/render/ai/sitemap';
import { PAGE_IDS, RESUME_PDF_PATH, SHARE_IMAGE, outputFile, renderNotFound, renderPage, type Assets } from '../src/render/index';
import { geometry, type Geometry } from './geometry';

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const DIST = join(ROOT, 'dist');
const ASSET_DIR = 'assets';

/** Replaces the @GEOMETRY markers in the stylesheets with the generated rules. */
function geometryPlugin(shapes: Geometry): esbuild.Plugin {
  return {
    name: 'geometry',
    setup(build) {
      build.onLoad({ filter: /[\\/]src[\\/]styles[\\/][^\\/]+\.css$/ }, async (args) => {
        const source = await readFile(args.path, 'utf8');
        const contents = source.replace(/\/\*@GEOMETRY:(\w+)@\*\//g, (marker, key: string) => {
          if (!(key in shapes)) throw new Error(`${args.path}: unknown geometry block ${marker}`);
          return shapes[key as keyof Geometry];
        });
        return { contents, loader: 'css', resolveDir: dirname(args.path) };
      });
    },
  };
}

/** Maps each entry point or font to its built path, absolute from the site root. */
function builtPaths(meta: esbuild.Metafile, outRoot: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const [file, info] of Object.entries(meta.outputs)) {
    const url = '/' + relative(outRoot, join(ROOT, file)).split('\\').join('/');
    if (info.entryPoint) out.set(info.entryPoint.split('\\').join('/'), url);
    const source = Object.keys(info.inputs)[0];
    if (file.endsWith('.woff2') && source) out.set(source.split('\\').join('/'), url);
  }
  return out;
}

function need(map: Map<string, string>, key: string | RegExp): string {
  for (const [k, v] of map) {
    if (typeof key === 'string' ? k === key : key.test(k)) return v;
  }
  throw new Error(`build: no output for ${key}`);
}

/** Files the operating system leaves in folders. They are not part of the site. */
const JUNK = new Set(['.DS_Store', 'Thumbs.db', 'desktop.ini']);

/** Copies public/ as it is, byte for byte, leaving out what the operating system put there. */
export async function copyPublic(from: string, to: string): Promise<void> {
  await cp(from, to, { recursive: true, filter: (source) => !JUNK.has(basename(source)) });
}

const code = (error: unknown) => (error as NodeJS.ErrnoException | null)?.code;

/**
 * Puts the staged site in place of dist/. The old dist/ is moved aside first, because a directory
 * cannot be renamed over one that has files in it. Two builds can finish at the same moment (the
 * tests and a dev server, say); the loser of that race finds dist/ occupied again and retries.
 */
async function swapIn(stage: string): Promise<void> {
  const old = `${stage}.old`;
  for (let attempt = 0; ; attempt++) {
    await rm(old, { recursive: true, force: true });
    try {
      await rename(DIST, old);
    } catch (error) {
      if (code(error) !== 'ENOENT') throw error;
    }
    try {
      await rename(stage, DIST);
      break;
    } catch (error) {
      if (attempt >= 5 || !['ENOTEMPTY', 'EEXIST'].includes(code(error) ?? '')) throw error;
    }
  }
  await rm(old, { recursive: true, force: true });
}

export async function build(): Promise<Assets> {
  const stage = `${DIST}.tmp-${process.pid}`;
  await rm(stage, { recursive: true, force: true });
  await mkdir(stage, { recursive: true });
  try {
    const assets = await buildInto(stage);
    await swapIn(stage);
    return assets;
  } catch (error) {
    await rm(stage, { recursive: true, force: true });
    await rm(`${stage}.old`, { recursive: true, force: true });
    throw error;
  }
}

async function buildInto(out: string): Promise<Assets> {
  if (existsSync(join(ROOT, 'public'))) await copyPublic(join(ROOT, 'public'), out);

  const shared = {
    absWorkingDir: ROOT,
    bundle: true,
    minify: true,
    metafile: true,
    outdir: join(out, ASSET_DIR),
    entryNames: '[name]-[hash]',
    logLevel: 'warning',
  } satisfies esbuild.BuildOptions;

  const styles = await esbuild.build({
    ...shared,
    entryPoints: ['site', 'desktop', 'phone', 'print'].map((n) => `src/styles/${n}.css`),
    assetNames: 'fonts/[name]-[hash]',
    loader: { '.woff2': 'file' },
    // The paper grain tile is served from public/ at a fixed address, so it is left as written.
    external: ['/grain.webp*'],
    plugins: [geometryPlugin(geometry())],
  });

  const scripts = await esbuild.build({
    ...shared,
    entryPoints: ['src/client/boot.ts'],
    chunkNames: '[name]-[hash]',
    format: 'esm',
    splitting: true,
    target: 'es2020',
    platform: 'browser',
  });

  const css = builtPaths(styles.metafile, out);
  const js = builtPaths(scripts.metafile, out);
  const assets: Assets = {
    css: {
      site: need(css, 'src/styles/site.css'),
      desktop: need(css, 'src/styles/desktop.css'),
      phone: need(css, 'src/styles/phone.css'),
      print: need(css, 'src/styles/print.css'),
    },
    js: { boot: need(js, 'src/client/boot.ts') },
    fonts: {
      sans: need(css, /encode-sans-latin-wdth-normal\.woff2$/),
      serif: need(css, /stix-two-text-latin-wght-normal\.woff2$/),
    },
    resumePdf: existsSync(join(ROOT, 'public', RESUME_PDF_PATH)),
    shareImage: existsSync(join(ROOT, 'public', SHARE_IMAGE.path)),
  };

  const write = async (file: string, text: string) => {
    const path = join(out, file);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, text);
  };

  for (const id of PAGE_IDS) await write(outputFile(site, id), renderPage(id, site, assets));
  await write('404.html', renderNotFound(site, assets));
  await write('index.md', renderMarkdown(site));
  for (const id of PAGE_IDS) if (id !== 'home') await write(markdownPath(id, site).slice(1), renderPageMarkdown(id, site));
  await write('llms.txt', renderLlmsTxt(site));
  await write('robots.txt', renderRobots(site));
  await write('sitemap.xml', renderSitemap(site, PAGE_IDS));

  return assets;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const started = performance.now();
  await build();
  console.log(`built dist/ in ${Math.round(performance.now() - started)} ms`);
}
