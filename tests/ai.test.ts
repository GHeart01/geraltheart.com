/**
 * What a program reading the site gets, with no script run: the pages as fetched, their JSON-LD,
 * /index.md, /llms.txt, /robots.txt and /sitemap.xml. Everything is read from dist/, the files a
 * crawler is served.
 *
 * The central check is on the JSON-LD: every value a block claims must be visible on the page that
 * carries it (docs/design.md, "AI readability").
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { site } from '../content/site';
import type { PageId, Site } from '../content/types';
import { DIST } from '../scripts/build';
import { MCP_MEETING_TOOL, MCP_PATH, MCP_PROTOCOLS, MCP_READ_TOOLS, MEETING_API_PATH, agentAddresses } from '../src/render/ai/agents';
import { jsonLd, jsonLdData } from '../src/render/ai/jsonld';
import { renderLlmsTxt } from '../src/render/ai/llms';
import { markdownPath, renderMarkdown, renderPageMarkdown } from '../src/render/ai/markdown';
import { renderRobots } from '../src/render/ai/robots';
import { renderSitemap } from '../src/render/ai/sitemap';
import { PAGE_IDS, outputFile } from '../src/render/index';
import { LEGACY, MODERN } from '../worker/mcp/server';
import { siteTools } from '../worker/mcp/tools';

const read = (file: string) => readFileSync(join(DIST, file), 'utf8');
const page = (id: PageId) => read(outputFile(site, id));

const decode = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');

/**
 * The text a reader sees: the body only, with scripts, styles and noscript blocks removed, entities
 * decoded and white space collapsed. Inline tags leave nothing behind, so a word that is wrapped in
 * a span stays attached to its punctuation; every other tag leaves a space.
 */
function visibleText(html: string): string {
  const body = /<body[^>]*>([\s\S]*)<\/body>/.exec(html)?.[1] ?? '';
  return decode(
    body
      .replace(/<(script|style|noscript)\b[\s\S]*?<\/\1>/gi, ' ')
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<\/?(a|span|b|i|em|strong|code|abbr)\b[^>]*>/gi, '')
      .replace(/<[^>]*>/g, ' '),
  )
    .replace(/\s+/g, ' ')
    .trim();
}

/** Every address the body links to. */
const bodyLinks = (html: string) => new Set([...html.slice(html.indexOf('<body')).matchAll(/<a\b[^>]*\bhref="([^"]+)"/g)].map((m) => decode(m[1] ?? '')));

function ldBlocks(html: string): unknown[] {
  return [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].map((m) => JSON.parse(m[1] ?? '') as unknown);
}

interface Claim {
  path: string;
  value: string | number | boolean;
}

/** Every value in a JSON-LD document, except the keywords that only give it structure. */
function claims(node: unknown, path = ''): Claim[] {
  if (Array.isArray(node)) return node.flatMap((item, i) => claims(item, `${path}[${i}]`));
  if (typeof node === 'object' && node !== null) {
    return Object.entries(node).flatMap(([key, value]) => (['@context', '@type', '@id'].includes(key) ? [] : claims(value, path ? `${path}.${key}` : key)));
  }
  return node === null ? [] : [{ path, value: node as string | number | boolean }];
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * The claims of a JSON-LD document that the page does not show. A claim is shown when
 *   - it is text and the page's visible text contains it;
 *   - it is an address and the page links to it, or it is the address of one of the site's own pages;
 *   - it is a year and month ("2026-08") and the page prints that month ("Aug 2026");
 *   - it is the position of an item in a list.
 */
function unsupported(data: unknown, html: string, s: Site): Claim[] {
  const text = visibleText(html);
  const links = bodyLinks(html);
  const own = new Set(Object.values(s.pages).map((p) => s.origin + p.path));
  return claims(data).filter(({ path, value }) => {
    if (typeof value === 'number') return !/\.position$/.test(path);
    if (typeof value !== 'string') return true;
    if (/^[a-z][a-z0-9+.-]*:/i.test(value)) return !(links.has(value) || own.has(value));
    const month = /^(\d{4})-(\d{2})$/.exec(value);
    if (month) return !text.includes(`${MONTHS[Number(month[2]) - 1]} ${month[1]}`);
    return !text.includes(value);
  });
}

describe('JSON-LD states only what its page shows', () => {
  it.each(PAGE_IDS)('%s: every claimed value is visible on the page', (id) => {
    const html = page(id);
    const blocks = ldBlocks(html);
    expect(blocks).toHaveLength(1);
    expect(claims(blocks[0]).length).toBeGreaterThan(4);
    expect(unsupported(blocks[0], html, site)).toEqual([]);
  });

  it('the check does fail for a value the page does not show', () => {
    const html = page('home');
    const withCountry = structuredClone(jsonLdData('home', site)) as { '@graph': { mainEntity?: { address?: Record<string, string> } }[] };
    withCountry['@graph'][1]!.mainEntity!.address!.addressCountry = site.profile.location.country;
    expect(unsupported(withCountry, html, site)).toEqual([{ path: '@graph[1].mainEntity.address.addressCountry', value: site.profile.location.country }]);

    const extra = { description: site.pages.home.description, email: site.profile.email, sameAs: ['https://example.com/someone'], startDate: '1999-01', count: 3 };
    expect(unsupported(extra, html, site).map((c) => c.path)).toEqual(['description', 'email', 'sameAs[0]', 'startDate', 'count']);
    // The meta description and the JSON-LD itself are in the head, so they are not "shown".
    expect(visibleText(html)).not.toContain(site.profile.summary);
  });

  it('the landing page claims the name, role, city and profile links, and nothing more', () => {
    const data = ldBlocks(page('home'))[0] as { '@graph': Record<string, any>[] };
    const profile = data['@graph'].find((n) => n['@type'] === 'ProfilePage');
    const p = site.profile;
    expect(profile?.mainEntity).toEqual({
      '@type': 'Person',
      '@id': `${site.origin}/#person`,
      name: p.name,
      givenName: p.givenName,
      familyName: p.familyName,
      jobTitle: p.role,
      url: `${site.origin}/`,
      address: { '@type': 'PostalAddress', addressLocality: p.location.city, addressRegion: p.location.region },
      sameAs: [p.github.href, p.linkedin.href],
    });
    expect(profile).not.toHaveProperty('description');
    expect(JSON.stringify(data)).not.toContain('addressCountry');
  });

  it('the resume carries the full person: summary, roles, schools, skills and projects', () => {
    const data = ldBlocks(page('resume'))[0] as { '@graph': Record<string, any>[] };
    const profile = data['@graph'].find((n) => n['@type'] === 'ProfilePage');
    const person = profile?.mainEntity;
    expect(person.description).toBe(site.profile.summary);
    expect(person.email).toBe(site.profile.email);
    expect(person.worksFor.map((r: Record<string, any>) => [r.roleName, r.worksFor.name, r.startDate, r.endDate])).toEqual(
      site.roles.map((r) => [r.title, r.org, r.start, r.end]),
    );
    // Only a finished degree makes an alumnus. The degree in progress is on the page, with "(expected)".
    const finished = site.education.filter((e) => !e.inProgress);
    expect(finished.length).toBeGreaterThan(0);
    expect(finished.length).toBeLessThan(site.education.length);
    expect(person.alumniOf.map((o: { name: string }) => o.name)).toEqual(finished.map((e) => e.school));
    for (const e of site.education.filter((x) => x.inProgress)) {
      expect(e.dates).toContain('expected');
      expect(JSON.stringify(data)).not.toContain(e.school);
    }
    expect(person.knowsAbout).toEqual(site.skills.flatMap((g) => g.items));
    expect(profile?.hasPart.map((w: { name: string }) => w.name)).toEqual(site.projects.map((x) => x.name));
  });

  it('describes one person on every page, by the same identifier', () => {
    for (const id of PAGE_IDS) {
      const json = JSON.stringify(ldBlocks(page(id))[0]);
      expect(json).toContain(`"@id":"${site.origin}/#person"`);
      expect(json).toContain(`"@id":"${site.origin}/#website"`);
    }
  });

  it('keeps the MakinoMCP note with the project wherever the project is described', () => {
    for (const id of ['work', 'resume'] as const) {
      const works = claims(ldBlocks(page(id))[0]).filter((c) => c.path.endsWith('disambiguatingDescription'));
      expect(works.map((c) => c.value)).toEqual(['Not made or endorsed by Makino.']);
    }
  });

  it('holds nothing private: no telephone, no street, and only the public email address', () => {
    for (const id of PAGE_IDS) {
      const json = JSON.stringify(ldBlocks(page(id))[0]);
      expect(json).not.toMatch(/"(telephone|faxNumber|streetAddress|postalCode|addressCountry|birthDate|image)":/);
      const emails = json.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? [];
      for (const email of emails) expect(email).toBe(site.profile.email);
    }
  });

  it('cannot be closed or broken by the content', () => {
    const hostile = structuredClone(site);
    hostile.profile.summary = '</script><script>alert(1)</script><!-- \u2028 "quoted" \\ back';
    hostile.projects[0]!.name = '<!--<script>';
    for (const id of PAGE_IDS) {
      const element = jsonLd(id, hostile);
      const inner = element.slice('<script type="application/ld+json">'.length, -'</script>'.length);
      expect(inner).not.toContain('<');
      expect(JSON.parse(inner)).toEqual(jsonLdData(id, hostile));
    }
  });
});

describe('the pages, read without running a script', () => {
  const p = site.profile;

  it('the landing page has a description, JSON-LD, crawlable links and the markdown alternate', () => {
    const html = page('home');
    const head = html.slice(0, html.indexOf('</head>'));
    expect(head).toContain(`<meta name="description" content="${site.pages.home.description}">`);
    expect(head).toContain(`<link rel="canonical" href="${site.origin}/">`);
    expect(head).toContain('<link rel="alternate" type="text/markdown" href="/index.md">');
    expect(head).toContain('<link rel="describedby" href="/llms.txt">');
    expect(ldBlocks(html)).toHaveLength(1);
    const links = bodyLinks(html);
    for (const href of ['/work/', '/experience/', '/contact/', '/resume/', p.github.href, p.linkedin.href]) expect(links.has(href), href).toBe(true);
    const text = visibleText(html);
    expect(text).toContain(p.name);
    expect(text).toContain(`${p.role} · ${p.location.display}`);
  });

  it('every page names its own markdown copy, which the build writes beside it', () => {
    for (const id of PAGE_IDS) {
      const html = page(id);
      const path = markdownPath(id, site);
      expect(path, id).toBe(`${site.pages[id].path}index.md`);
      expect(html, id).toContain(`<link rel="alternate" type="text/markdown" href="${path}">`);
      expect(html, id).toContain('<link rel="describedby" href="/llms.txt">');
      expect(read(path.slice(1)), id).toBe(renderPageMarkdown(id, site));
    }
    expect(read('404.html')).not.toContain('rel="alternate"');
  });

  it('the Work page holds every project in full', () => {
    const html = page('work');
    const text = visibleText(html);
    const links = bodyLinks(html);
    for (const x of site.projects) {
      for (const piece of [x.name, x.lead, x.how, x.stack.join(', '), ...(x.aside ? [x.aside] : [])]) expect(text).toContain(piece);
      for (const l of x.links) {
        expect(links.has(l.href), l.href).toBe(true);
        expect(text).toContain(l.label);
      }
    }
  });

  it('the Experience page holds every role, school and skill in full', () => {
    const text = visibleText(page('experience'));
    for (const r of site.roles) for (const piece of [r.title, `${r.org}, ${r.location}`, r.dates, ...r.points]) expect(text).toContain(piece);
    for (const e of site.education) for (const piece of [e.degree, e.school, e.dates, `${site.labels.gpa} ${e.gpa}`]) expect(text).toContain(piece);
    for (const g of site.skills) expect(text).toContain(`${g.label} ${g.items.join(', ')}`);
  });

  it('the resume holds the whole profile on one page', () => {
    const html = page('resume');
    const text = visibleText(html);
    const links = bodyLinks(html);
    for (const piece of [p.name, p.role, p.location.display, p.summary, p.email]) expect(text).toContain(piece);
    for (const href of [`mailto:${p.email}`, p.github.href, p.linkedin.href]) expect(links.has(href), href).toBe(true);
    for (const r of site.roles) for (const piece of [r.title, r.org, r.dates, ...r.points]) expect(text).toContain(piece);
    for (const x of site.projects) {
      for (const piece of [x.name, x.lead, x.how, x.stack.join(', '), ...(x.aside ? [x.aside] : [])]) expect(text).toContain(piece);
      for (const l of x.links) expect(links.has(l.href), l.href).toBe(true);
    }
    for (const e of site.education) for (const piece of [e.degree, e.school, e.dates]) expect(text).toContain(piece);
    for (const g of site.skills) expect(text).toContain(g.items.join(', '));
  });

  it('the Contact page holds the form, posting to the meeting API, and no extra text about the MCP server', () => {
    const html = page('contact');
    const text = visibleText(html);
    const m = site.meeting;
    for (const piece of [site.pages.contact.heading, m.name, m.email, m.topic, m.length, m.note, m.send, ...m.topics]) expect(text).toContain(piece);
    expect(html).toMatch(new RegExp(`<form\\b[^>]*\\baction="${MEETING_API_PATH}"[^>]*\\bmethod="post"`));
    for (const name of ['name', 'email', 'topic', 'length', 'date1', 'time1', 'date2', 'time2', 'date3', 'time3', 'note']) {
      expect(html, name).toMatch(new RegExp(`<(input|select|textarea)\\b[^>]*\\bname="${name}"`));
    }
    // The owner keeps this page spare: the MCP address lives in /index.md and /llms.txt, not here.
    expect(text).not.toContain(site.origin + MCP_PATH);
    // No declarative WebMCP attributes: they would expose every named field, the hidden ones too.
    expect(html).not.toMatch(/\btool(name|description|autosubmit|paramdescription)=/);
  });

  it('every inner page shows the name, the city and the public address', () => {
    for (const id of ['work', 'experience', 'contact', 'resume'] as const) {
      const text = visibleText(page(id));
      for (const piece of [p.name, p.location.display, p.email]) expect(text, id).toContain(piece);
    }
  });
});

describe('/index.md', () => {
  const md = read('index.md');
  const a = agentAddresses(site);

  it('is what renderMarkdown() returns, and ends with one newline', () => {
    expect(md).toBe(renderMarkdown(site));
    expect(md.endsWith('\n')).toBe(true);
    expect(md.endsWith('\n\n')).toBe(false);
  });

  it('has one H1, the name, and a heading for every section', () => {
    const headings = md.split('\n').filter((l) => /^#{1,6} /.test(l));
    expect(headings.filter((l) => l.startsWith('# '))).toEqual([`# ${site.profile.name}`]);
    expect(headings.filter((l) => l.startsWith('## '))).toEqual(
      [site.labels.experience, site.labels.projects, site.labels.education, site.labels.skills, 'For AI agents'].map((h) => `## ${h}`),
    );
    for (const r of site.roles) expect(headings).toContain(`### ${r.title}, ${r.org}`);
    for (const x of site.projects) expect(headings).toContain(`### ${x.name}`);
  });

  it('holds the complete profile', () => {
    const p = site.profile;
    for (const piece of [p.role, p.location.display, p.summary, p.email, p.github.href, p.linkedin.href]) expect(md).toContain(piece);
    for (const r of site.roles) for (const piece of [r.dates, r.location, ...r.points]) expect(md).toContain(piece);
    for (const x of site.projects) {
      for (const piece of [x.lead, x.how, x.stack.join(', '), ...(x.aside ? [x.aside] : [])]) expect(md).toContain(piece);
      for (const l of x.links) expect(md).toContain(`[${l.label}](${l.href})`);
    }
    for (const e of site.education) for (const piece of [e.degree, e.school, e.dates, e.gpa]) expect(md).toContain(piece);
    for (const g of site.skills) expect(md).toContain(`- ${g.label}: ${g.items.join(', ')}`);
  });

  it('uses absolute links only', () => {
    const targets = [...md.matchAll(/\]\(([^)]+)\)/g)].map((m) => m[1] ?? '');
    expect(targets.length).toBeGreaterThan(12);
    for (const target of targets) expect(target).toMatch(/^(https:\/\/|mailto:)/);
  });

  it('tells an agent where the MCP server, the meeting API, the markdown and the resume are', () => {
    const section = md.slice(md.indexOf('## For AI agents'));
    expect(a.mcp).toBe('https://geraltheart.com/mcp');
    for (const address of [a.mcp, a.meetingApi, a.markdown, a.resume, a.llms]) expect(section).toContain(address);
    for (const field of ['name', 'email', 'topic', 'lengthMinutes', 'timeZone', 'times', 'note']) expect(section).toContain(`\`${field}\``);
    for (const topic of site.meeting.topics) expect(section).toContain(topic);
  });

  it('builds every address from the site it is given', () => {
    const other = structuredClone(site);
    other.origin = 'https://example.test';
    const text = renderMarkdown(other) + renderLlmsTxt(other);
    expect(text).toContain('https://example.test/mcp');
    expect(text).toContain('https://example.test/index.md');
    expect(text).not.toContain(`${site.origin}/`);
  });
});

describe('the markdown copy of each page', () => {
  it('the resume and the landing page share /index.md, byte for byte', () => {
    expect(read('resume/index.md')).toBe(read('index.md'));
    expect(markdownPath('home', site)).toBe('/index.md');
  });

  it('Work holds every project; Experience every role, school and skill; Contact the ways to ask', () => {
    const work = read('work/index.md');
    for (const x of site.projects) {
      for (const piece of [x.lead, x.how, x.stack.join(', '), ...(x.aside ? [x.aside] : [])]) expect(work).toContain(piece);
      for (const l of x.links) expect(work).toContain(`[${l.label}](${l.href})`);
    }
    const experience = read('experience/index.md');
    for (const r of site.roles) for (const piece of [`### ${r.title}, ${r.org}`, r.dates, ...r.points]) expect(experience).toContain(piece);
    for (const e of site.education) for (const piece of [e.degree, e.school, e.dates]) expect(experience).toContain(piece);
    for (const g of site.skills) expect(experience).toContain(`- ${g.label}: ${g.items.join(', ')}`);
    const contact = read('contact/index.md');
    const a = agentAddresses(site);
    for (const piece of [a.contact, a.meetingApi, site.profile.email, ...site.meeting.topics]) expect(contact).toContain(piece);
  });

  it('each copy has one H1, the page heading, and absolute links only', () => {
    for (const id of ['work', 'experience', 'contact'] as const) {
      const md = read(markdownPath(id, site).slice(1));
      expect(md.split('\n').filter((l) => l.startsWith('# ')), id).toEqual([`# ${site.pages[id].heading}`]);
      for (const m of md.matchAll(/\]\(([^)]+)\)/g)) expect(m[1], id).toMatch(/^(https:\/\/|mailto:)/);
      expect(md, id).toContain(agentAddresses(site).mcp);
      expect(md.endsWith('\n') && !md.endsWith('\n\n'), id).toBe(true);
    }
  });
});

describe('/llms.txt', () => {
  const txt = read('llms.txt');
  const lines = txt.split('\n');
  const firstSection = lines.findIndex((l) => l.startsWith('## '));

  it('is what renderLlmsTxt() returns', () => {
    expect(txt).toBe(renderLlmsTxt(site));
  });

  it('follows the order of the format: H1, blockquote, prose, then sections of links', () => {
    expect(lines[0]).toBe(`# ${site.profile.name}`);
    expect(lines[1]).toBe('');
    expect(lines[2]).toBe(`> ${site.pages.home.description}`);
    // The summary names the role once: it used to open with the role and then repeat it.
    expect(lines[2]?.match(/software engineer/gi)).toHaveLength(1);
    expect(lines[2]).toContain(site.profile.location.display);
    expect(lines.filter((l) => /^# /.test(l))).toHaveLength(1);
    expect(firstSection).toBeGreaterThan(3);
    // Above the sections there is prose only: no headings and no lists.
    for (const line of lines.slice(3, firstSection)) expect(line).not.toMatch(/^(#|- )/);
    // In the sections there are headings and link entries only.
    for (const line of lines.slice(firstSection)) {
      if (line === '') continue;
      expect(line).toMatch(/^(## \S.*|- \[[^\]]+\]\(https:\/\/[^)\s]+\)(: \S.*)?)$/);
    }
    expect(lines.filter((l) => l.startsWith('## '))).toEqual(['## Profile', '## Projects', '## Contact']);
    for (const id of ['work', 'experience', 'contact'] as const) expect(txt).toContain(site.origin + markdownPath(id, site));
    expect(txt).not.toMatch(/^## Optional/m);
    expect(txt).not.toContain('llms-full');
  });

  it('puts the markdown profile first and describes the MCP server and the email address in prose', () => {
    const a = agentAddresses(site);
    expect(lines[firstSection + 2]?.startsWith(`- [Full profile](${a.markdown})`)).toBe(true);
    const prose = lines.slice(3, firstSection).join('\n');
    for (const piece of [a.mcp, a.meetingApi, a.serverCard, a.aiCatalog, site.profile.email, ...MCP_PROTOCOLS, MCP_MEETING_TOOL]) expect(prose).toContain(piece);
  });

  it('lists every project with its first link and its note', () => {
    for (const x of site.projects) expect(txt).toContain(`- [${x.name}](${x.links[0]!.href}): ${x.lead}${x.aside ? ` ${x.aside}` : ''}`);
  });
});

describe('what the files say about /mcp is what /mcp does', () => {
  it('names the tools the server lists, and the protocol versions it serves', () => {
    const tools = siteTools(site, async () => ({ ok: true })).map((t) => t.name);
    expect([...MCP_READ_TOOLS, MCP_MEETING_TOOL]).toEqual(tools);
    expect(MCP_PROTOCOLS).toEqual([MODERN, LEGACY[0]]);
    for (const file of ['index.md', 'llms.txt']) for (const tool of tools) expect(read(file), `${file} ${tool}`).toContain(`\`${tool}\``);
  });

  it('gives the meeting request the fields the request_meeting tool takes', () => {
    const tool = siteTools(site, async () => ({ ok: true })).find((t) => t.name === MCP_MEETING_TOOL);
    const fields = Object.keys(tool?.inputSchema.properties ?? {});
    expect(fields).toEqual(['name', 'email', 'topic', 'lengthMinutes', 'timeZone', 'times', 'note']);
    for (const field of fields) expect(read('index.md')).toContain(`\`${field}\``);
  });
});

describe('/robots.txt and /sitemap.xml', () => {
  it('robots.txt lets every crawler read everything and names the sitemap', () => {
    const robots = read('robots.txt');
    expect(robots).toBe(renderRobots(site));
    const records = robots.trim().split('\n').filter((l) => l && !l.startsWith('#'));
    expect(records).toEqual(['User-agent: *', 'Allow: /', `Sitemap: ${site.origin}/sitemap.xml`]);
    for (const line of records) expect(line).toMatch(/^[A-Za-z-]+: \S+$/);
    expect(robots).not.toMatch(/^Disallow:/m);
  });

  it('robots.txt names the llms.txt index, the MCP server and its card in comments, above the records', () => {
    const a = agentAddresses(site);
    const lines = read('robots.txt').split('\n');
    const comments = lines.slice(0, lines.indexOf('User-agent: *')).filter(Boolean);
    expect(comments).toEqual([`# llms.txt: ${a.llms}`, `# MCP: ${a.mcp}`, `# MCP Server Card: ${a.serverCard}`]);
  });

  it('sitemap.xml is well formed and lists the five pages once each, with absolute addresses', () => {
    const xml = read('sitemap.xml');
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n')).toBe(true);
    expect(xml.endsWith('</urlset>\n')).toBe(true);
    // Every element that opens also closes, in order.
    const open: string[] = [];
    for (const [, close, name] of xml.replace(/^<\?xml[^>]*\?>/, '').matchAll(/<(\/?)([a-z]+)[^>]*>/g)) {
      if (close) expect(open.pop()).toBe(name);
      else open.push(name ?? '');
    }
    expect(open).toEqual([]);
    const locs = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    expect(locs).toEqual(PAGE_IDS.map((id) => site.origin + site.pages[id].path));
    expect(xml).not.toMatch(/&(?!amp;|lt;|gt;|quot;|#39;)/);
  });

  it('takes lastmod from the content date, not from the clock, so two builds are identical', () => {
    const xml = read('sitemap.xml');
    const dates = [...xml.matchAll(/<lastmod>([^<]+)<\/lastmod>/g)].map((m) => m[1]);
    expect(dates).toEqual(PAGE_IDS.map(() => site.updated));
    expect(site.updated).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(Number.isNaN(Date.parse(site.updated))).toBe(false);
    expect(renderSitemap(site, PAGE_IDS)).toBe(xml);
    const later = structuredClone(site);
    later.updated = '2027-02-03';
    expect(renderSitemap(later, PAGE_IDS)).toContain('<lastmod>2027-02-03</lastmod>');
  });
});
