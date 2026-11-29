import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { site } from '../content/site';
import type { PageId } from '../content/types';
import { DIST, copyPublic } from '../scripts/build';
import { PAGE_IDS, RESUME_PDF_PATH, SHARE_IMAGE, outputFile, renderPage, type Assets } from '../src/render/index';
import { DESKTOP_MEDIA, PHONE_MEDIA } from '../src/render/layout';

const read = (file: string) => readFileSync(join(DIST, file), 'utf8');
const text = (html: string) =>
  html
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ');

/** The text of a page as a tag stripper gives it: nothing is put where a tag was. */
const stripped = (html: string) =>
  html
    .replace(/<(script|style)[\s\S]*?<\/\1>/g, '')
    .replace(/<[^>]*>/g, '');

const builtCss = (name: string) => {
  const dir = join(DIST, 'assets');
  return readFileSync(join(dir, readdirSync(dir).find((f) => f.startsWith(`${name}-`) && f.endsWith('.css')) ?? ''), 'utf8');
};

/** What each page must contain in its HTML, with no script run. */
const MAIN_CONTENT: Record<PageId, string[]> = {
  home: [
    site.profile.givenName,
    site.profile.familyName,
    `${site.profile.role} · ${site.profile.location.display}`,
    ...site.nav.map((id) => site.pages[id].nav),
  ],
  work: site.projects.flatMap((p) => [p.name, p.lead, p.how, ...(p.aside ? [p.aside] : [])]),
  experience: [
    ...site.roles.flatMap((r) => [r.title, r.org, r.dates, ...r.points]),
    ...site.education.flatMap((e) => [e.degree, e.school]),
    ...site.skills.flatMap((s) => [s.label, s.items.join(', ')]),
  ],
  contact: [site.meeting.name, site.meeting.email, site.meeting.send],
  resume: [
    site.profile.summary,
    site.profile.email,
    ...site.roles.flatMap((r) => [r.title, ...r.points]),
    ...site.projects.flatMap((p) => [p.name, p.lead, p.how]),
    ...site.education.map((e) => e.degree),
    ...site.skills.map((s) => s.items.join(', ')),
  ],
};

describe.each(PAGE_IDS)('page %s', (id) => {
  const html = read(outputFile(site, id));
  const meta = site.pages[id];

  it('is a complete document with exactly one h1', () => {
    expect(html.startsWith('<!doctype html>')).toBe(true);
    expect(html).toContain('</html>');
    expect(html.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(html).toContain(`<title>${meta.title}</title>`);
    expect(html).toContain('<meta name="color-scheme" content="only light">');
  });

  it('has a canonical link, a description and the markdown alternate', () => {
    expect(html).toContain(`<link rel="canonical" href="${site.origin}${meta.path}">`);
    const description = /<meta name="description" content="([^"]+)">/.exec(html)?.[1] ?? '';
    expect(description.length).toBeGreaterThan(40);
    // Every page names its own markdown copy: the page's path plus index.md.
    expect(html).toContain(`<link rel="alternate" type="text/markdown" href="${meta.path}index.md">`);
    expect(html.match(/rel="alternate" type="text\/markdown"/g)).toHaveLength(1);
    expect(html).toContain('<link rel="describedby" href="/llms.txt">');
    expect(html).toContain(`<meta property="og:url" content="${site.origin}${meta.path}">`);
  });

  it('loads nothing from a third-party host', () => {
    const tags = html.match(/<(link|script|img|source|iframe|video|audio)\b[^>]*>/g) ?? [];
    expect(tags.length).toBeGreaterThan(5);
    for (const tag of tags) {
      const url = /\b(?:href|src|srcset)="([^"]*)"/.exec(tag)?.[1];
      if (!url) continue;
      if (/rel="canonical"/.test(tag)) continue;
      expect(url, tag).not.toMatch(/^(https?:)?\/\//);
    }
    expect(html).not.toMatch(/url\(\s*["']?(https?:)?\/\//);
  });

  it('links files that exist, with the device media queries', () => {
    const refs = [...html.matchAll(/<(?:link|script)\b[^>]*\b(?:href|src)="(\/[^"]*)"/g)].map((m) => m[1] ?? '');
    for (const ref of refs) {
      const file = ref.endsWith('/') ? `${ref}index.html` : ref;
      expect(existsSync(join(DIST, file)), ref).toBe(true);
    }
    expect(html).toMatch(/<link rel="stylesheet" href="\/assets\/desktop-[A-Z0-9]+\.css" media="not all and \(max-width: 640px\)">/);
    expect(html).toMatch(/<link rel="stylesheet" href="\/assets\/phone-[A-Z0-9]+\.css" media="\(max-width: 640px\)">/);
    // The two queries are exact opposites, so every width gets one layout, a fractional width
    // such as 640.6px (a zoomed desktop browser) included. "(min-width: 641px)" left that gap.
    expect(DESKTOP_MEDIA).toBe(`not all and ${PHONE_MEDIA}`);
    expect(html).not.toContain('min-width: 641px');
    // The script that chooses the desktop file asks the same question as the stylesheet links.
    const boot = readFileSync(join(DIST, /src="(\/assets\/boot-[A-Z0-9]+\.js)"/.exec(html)?.[1] ?? ''), 'utf8');
    expect(boot).toContain(`!matchMedia("${PHONE_MEDIA}").matches`);
    expect(boot).not.toContain('min-width');
    expect(html).toMatch(/<script type="module" src="\/assets\/boot-[A-Z0-9]+\.js"><\/script>/);
  });

  it('preloads its fonts as the stylesheet requests them', () => {
    const preloads = html.match(/<link rel="preload"[^>]*>/g) ?? [];
    // The landing poster and the meeting form show no prose, so they neither preload the serif
    // nor name it as the body's family (WebKit fetches a body font no text uses).
    const sansOnly = id === 'home' || id === 'contact';
    expect(preloads).toHaveLength(sansOnly ? 1 : 2);
    expect(html.includes('<body class="no-serif">')).toBe(sansOnly);
    expect(html.includes('<body>')).toBe(!sansOnly);
    if (sansOnly) expect(preloads.join()).not.toContain('stix-two-text');
    expect(builtCss('site')).toContain('.no-serif{font-family:var(--sans)}');
    const fontFaces = builtCss('site').match(/@font-face\{[^}]*\}/g) ?? [];
    expect(fontFaces).toHaveLength(2);
    for (const tag of preloads) {
      // A font is fetched in CORS mode. Without crossorigin the preload is not reused and the file
      // is downloaded twice.
      expect(tag).toMatch(/^<link rel="preload" as="font" type="font\/woff2" href="\/assets\/fonts\/[^"]+\.woff2" crossorigin>$/);
      const file = /href="\/assets\/(fonts\/[^"]+)"/.exec(tag)?.[1] ?? 'missing';
      expect(fontFaces.some((rule) => rule.includes(`url("./${file}")`)), file).toBe(true);
    }
  });

  it('degrades without JavaScript: no dead buttons, all three time rows, fields left to breathe', () => {
    const block = '<noscript><style>.decode,.add{display:none}.time[hidden]{display:grid}</style></noscript>';
    expect(html).toContain(block);
    // It overrides rules of equal weight in the stylesheets, so it has to come after them.
    expect(html.indexOf(block)).toBeGreaterThan(html.lastIndexOf('<link rel="stylesheet"'));
    expect(html.indexOf(block)).toBeLessThan(html.indexOf('</head>'));
    // The fields move by CSS alone, so nothing here may hold them still.
    expect(html).not.toMatch(/<noscript>[^]*animation[^]*<\/noscript>/);
  });

  it('has no pause control', () => {
    expect(html).not.toMatch(/class="motion\b/);
    expect(html).not.toMatch(/motion__text|data-play|data-motion/);
    expect(html).not.toMatch(/(pause|play) motion/i);
  });

  it('names the share image', () => {
    expect(html).toContain(`<meta property="og:image" content="${site.origin}${SHARE_IMAGE.path}">`);
    expect(html).toContain(`<meta property="og:image:width" content="${SHARE_IMAGE.width}">`);
    expect(html).toContain(`<meta property="og:image:height" content="${SHARE_IMAGE.height}">`);
    expect(html).toContain(`<meta property="og:image:alt" content="${site.labels.shareImageAlt}">`);
    expect(html).toContain('<meta name="twitter:card" content="summary_large_image">');
  });

  it('carries its main content in the HTML', () => {
    const body = text(html.slice(html.search(/<body[\s>]/)));
    for (const piece of MAIN_CONTENT[id]) expect(body).toContain(piece);
  });

  it('has valid JSON-LD that names the page', () => {
    const json = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html)?.[1] ?? '';
    const data = JSON.parse(json) as { '@context': string; '@graph': { url?: string }[] };
    expect(data['@context']).toBe('https://schema.org');
    expect(data['@graph'].some((n) => n.url === site.origin + meta.path)).toBe(true);
  });
});

const ASSETS: Assets = {
  css: { site: '/s.css', desktop: '/d.css', phone: '/p.css', print: '/r.css' },
  js: { boot: '/b.js' },
  fonts: { sans: '/a.woff2', serif: '/b.woff2' },
  resumePdf: false,
  shareImage: false,
};

describe('site', () => {
  it('links the landing page to every page and profile', () => {
    const html = read('index.html');
    for (const href of ['/work/', '/experience/', '/contact/', '/resume/', site.profile.github.href, site.profile.linkedin.href]) {
      expect(html).toContain(`href="${href}"`);
    }
  });

  it('keeps the MakinoMCP disclaimer wherever the project is described', () => {
    const line = 'Not made or endorsed by Makino.';
    for (const file of ['work/index.html', 'resume/index.html', 'index.md', 'llms.txt']) expect(read(file)).toContain(line);
  });

  it('escapes interpolated text', () => {
    const hostile = structuredClone(site);
    hostile.projects[0]!.name = '<script>alert(1)</script> & "quotes"';
    hostile.profile.summary = '</script><img src=x onerror=alert(1)>';
    for (const id of ['work', 'resume'] as const) {
      const html = renderPage(id, hostile, ASSETS);
      expect(html).not.toContain('<script>alert(1)</script>');
      expect(html).not.toContain('<img src=x');
      expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;quotes&quot;');
    }
  });

  it('writes JSON-LD from the site it was given, with "<" escaped', () => {
    const other = structuredClone(site);
    other.origin = 'https://example.test';
    other.profile.name = 'Someone Else';
    other.profile.summary = '</script><img src=x onerror=alert(1)>';
    other.projects[0]!.name = '<script>alert(1)</script> & "quotes"';

    const resume = renderPage('resume', other, ASSETS);
    const block = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(resume)?.[1] ?? '';
    // The raw block never contains "<", so nothing in the content can close the script element.
    expect(block).not.toContain('<');
    expect(block).toContain('\\u003c/script>\\u003cimg src=x onerror=alert(1)>');
    const data = JSON.parse(block) as { '@graph': { url?: string; mainEntity?: { name?: string; description?: string } }[] };
    const page = data['@graph'].find((n) => n.mainEntity);
    expect(page?.url).toBe('https://example.test/resume/');
    expect(page?.mainEntity?.name).toBe('Someone Else');
    expect(page?.mainEntity?.description).toBe(other.profile.summary);
    expect(block).not.toContain(site.origin);
    expect(block).toContain('"name":"Someone Else"');

    const work = renderPage('work', other, ASSETS);
    const workBlock = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(work)?.[1] ?? '';
    expect(workBlock).not.toContain('<');
    expect(JSON.stringify(JSON.parse(workBlock))).toContain('<script>alert(1)</script> & \\"quotes\\"');
  });

  it('keeps neighbouring links apart in extracted text', () => {
    const resume = stripped(read('resume/index.html'));
    expect(resume).toMatch(new RegExp(`${site.profile.email.replace(/\./g, '\\.')}\\s`));
    expect(resume).not.toContain(`${site.profile.email}geraltheart.com`);
    for (const page of ['resume/index.html', 'work/index.html']) {
      const body = stripped(read(page));
      for (const p of site.projects) {
        for (let i = 1; i < p.links.length; i++) {
          expect(body, page).not.toContain(`${p.links[i - 1]!.label}${p.links[i]!.label}`);
        }
      }
    }
    const labels = [site.notFound.home, ...site.nav.map((id) => site.pages[id].nav)];
    const notFound = stripped(read('404.html'));
    for (let i = 1; i < labels.length; i++) expect(notFound).not.toContain(`${labels[i - 1]}${labels[i]}`);
  });

  it('gives every project link a name of its own that starts with what is shown', () => {
    for (const page of ['work/index.html', 'resume/index.html']) {
      const links = [...read(page).matchAll(/<p class="links">([\s\S]*?)<\/p>/g)].flatMap((m) => [
        ...(m[1] ?? '').matchAll(/<a href="[^"]*"(?: class="links__url")?(?: aria-label="([^"]*)")?>([^<]*)<\/a>/g),
      ]);
      const names = links.map((l) => l[1] ?? l[2] ?? '');
      expect(names).toHaveLength(site.projects.flatMap((p) => p.links).length);
      expect(new Set(names).size, page).toBe(names.length);
      for (const l of links) expect(l[1] ?? l[2]).toMatch(new RegExp(`^${l[2]}`));
    }
  });

  it('hides the cipher note from assistive technology until it is decoded', () => {
    const work = read('work/index.html');
    expect(work).toContain(`<p class="cipher__note" aria-hidden="true">${site.cipher.note}</p>`);
    expect(work).toContain('<p class="vh" id="cipher-status" role="status"></p>');
  });

  it('has the cipher note in the page\u2019s text once: the sheet\u2019s copy is drawn by the stylesheet', () => {
    const work = read('work/index.html');
    expect(stripped(work).split(site.cipher.note)).toHaveLength(2);
    expect(work).toContain(`<div class="cipher__sheet" aria-hidden="true"><p class="cipher__read" data-note="${site.cipher.note}"></p></div>`);
    expect(builtCss('site')).toContain('.cipher__read:before{content:attr(data-note)}');
  });

  it('requires a date and a start time for the first proposed time only', () => {
    const contact = read('contact/index.html');
    expect(contact).toContain('<input id="f-d1" name="date1" type="date" required>');
    expect(contact).toContain('<select id="f-t1" name="time1" required>');
    expect(contact).toContain('<select id="f-t2" name="time2">');
    expect(contact).toContain('<select id="f-t3" name="time3">');
  });

  it('keeps a one-letter prefix with its word on the printed page only', () => {
    expect(read('resume/index.html')).toContain('<span class="nb">n-gram</span>');
    expect(read('experience/index.html')).not.toContain('class="nb"');
    expect(read('index.md')).toContain(' n-gram ');
    expect(read('index.md')).not.toContain('<span');
  });

  it('shows the resume PDF link only when the file exists', () => {
    expect(renderPage('resume', site, ASSETS)).not.toContain('geralt-heart-resume.pdf');
    expect(renderPage('resume', site, { ...ASSETS, resumePdf: true })).toContain('href="/geralt-heart-resume.pdf"');
  });

  it('ships the resume PDF, links it on the resume page and hides the link on paper', () => {
    const pdf = readFileSync(join(DIST, RESUME_PDF_PATH));
    expect(pdf.subarray(0, 5).toString('latin1')).toBe('%PDF-');
    // It is printed from a local server; no local address or machine detail may stay in it.
    for (const leak of ['127.0.0.1', 'localhost', 'file://', 'Mozilla', 'Macintosh', '/Users/']) expect(pdf.includes(leak), leak).toBe(false);
    expect(read('resume/index.html')).toContain(`<a class="resume__pdf" href="${RESUME_PDF_PATH}" type="application/pdf">${site.labels.resumePdf}</a>`);
    // `.links a` sets a display, so the print rule needs the same weight to hide the link.
    expect(builtCss('print')).toMatch(/\.links \.resume__pdf\{display:none\}/);
    for (const page of ['index.html', 'work/index.html']) expect(read(page)).not.toContain(RESUME_PDF_PATH);
  });

  it('ships the share image at the size the pages state', () => {
    const png = readFileSync(join(DIST, SHARE_IMAGE.path));
    expect(png.subarray(1, 4).toString('latin1')).toBe('PNG');
    expect(png.readUInt32BE(16)).toBe(SHARE_IMAGE.width);
    expect(png.readUInt32BE(20)).toBe(SHARE_IMAGE.height);
  });

  it('leaves operating-system files out of the copy of public/', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'public-'));
    try {
      mkdirSync(join(dir, 'from', 'sub'), { recursive: true });
      writeFileSync(join(dir, 'from', 'a.txt'), 'a');
      writeFileSync(join(dir, 'from', '.DS_Store'), 'x');
      writeFileSync(join(dir, 'from', 'sub', '.DS_Store'), 'x');
      writeFileSync(join(dir, 'from', 'sub', '_headers'), 'h');
      await copyPublic(join(dir, 'from'), join(dir, 'to'));
      expect(readdirSync(join(dir, 'to')).sort()).toEqual(['a.txt', 'sub']);
      expect(readdirSync(join(dir, 'to', 'sub'))).toEqual(['_headers']);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    expect(existsSync(join(DIST, '.DS_Store'))).toBe(false);
  });

  it('writes the 404 page and the crawler files', () => {
    const notFound = read('404.html');
    expect(notFound.match(/<h1[\s>]/g)).toHaveLength(1);
    expect(notFound).toContain('<meta name="robots" content="noindex">');
    expect(read('robots.txt').endsWith(`User-agent: *\nAllow: /\n\nSitemap: ${site.origin}/sitemap.xml\n`)).toBe(true);
    const sitemap = read('sitemap.xml');
    for (const id of PAGE_IDS) expect(sitemap).toContain(`<loc>${site.origin}${site.pages[id].path}</loc>`);
    expect(read('index.md').startsWith(`# ${site.profile.name}\n`)).toBe(true);
    expect(read('llms.txt').startsWith(`# ${site.profile.name}\n\n> `)).toBe(true);
  });

  it('copies public files byte for byte', () => {
    for (const file of ['favicon.ico', 'apple-touch-icon.png', 'android-chrome-512x512.png']) {
      expect(readFileSync(join(DIST, file)).equals(readFileSync(join(DIST, '..', 'public', file)))).toBe(true);
    }
  });
});
