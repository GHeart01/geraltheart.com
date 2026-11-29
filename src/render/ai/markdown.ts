/**
 * The markdown copies of the pages, generated from content/site.ts.
 *
 * /index.md is the whole profile as one document. It is the markdown version of the landing page
 * and of the resume, the text the /mcp server returns from get_resume and as its one resource, and
 * the file /llms.txt points to first.
 *
 * Every other page has its own copy beside its HTML, at its path plus "index.md" (/work/index.md,
 * and so on), holding what that page holds. Each page links to its copy with
 * <link rel="alternate" type="text/markdown">, and the Worker returns it for a request to the page
 * that asks for text/markdown (worker/pages.ts). /resume/index.md is /index.md, byte for byte.
 *
 * Every link is absolute and built from site.origin, because the documents are also read away from
 * the site (through /mcp, or pasted into a conversation). This file is bundled into the Worker, so
 * it imports nothing but content and its neighbour agents.ts.
 *
 * Exports:
 *   renderMarkdown(site?)          /index.md, as a string ending in a newline
 *   renderPageMarkdown(id, site?)  the copy of one page
 *   markdownPath(id, site?)        where that copy is served, absolute from the site root
 */
import { site as defaultSite } from '../../../content/site';
import type { Link, PageId, Site } from '../../../content/types';
import { agentAddresses, mcpSentences, meetingApiSentences } from './agents';

const link = (l: Link) => `[${l.label}](${l.href})`;
const bare = (url: string) => `[${url}](${url})`;

/** The file a page's markdown copy is served from: the page's own path plus "index.md". */
export function markdownPath(id: PageId, s: Site = defaultSite): string {
  return `${s.pages[id].path}index.md`;
}

function experienceSection(s: Site, level: string): string[] {
  const out: string[] = [];
  for (const r of s.roles) {
    out.push(`${level} ${r.title}, ${r.org}`, '');
    out.push(`${r.dates}. ${r.location}`, '');
    for (const pt of r.points) out.push(`- ${pt}`);
    out.push('');
  }
  return out;
}

function projectsSection(s: Site, level: string): string[] {
  const out: string[] = [];
  for (const pr of s.projects) {
    out.push(`${level} ${pr.name}`, '');
    out.push(pr.aside ? `${pr.lead} ${pr.aside}` : pr.lead, '');
    out.push(pr.how, '');
    out.push(`- Built with: ${pr.stack.join(', ')}`);
    for (const l of pr.links) out.push(`- ${link(l)}`);
    out.push('');
  }
  return out;
}

function educationLines(s: Site): string[] {
  return [...s.education.map((e) => `- ${e.degree}, ${e.school}. ${e.dates}. ${s.labels.gpa} ${e.gpa}`), ''];
}

function skillLines(s: Site): string[] {
  return [...s.skills.map((g) => `- ${g.label}: ${g.items.join(', ')}`), ''];
}

/** The opening of a page's copy: its heading, whose it is, and where the page and the whole profile are. */
function pageOpening(s: Site, id: PageId): string[] {
  const a = agentAddresses(s);
  const p = s.profile;
  return [
    `# ${s.pages[id].heading}`,
    '',
    s.pages[id].description,
    '',
    `- Person: ${p.name}, ${p.role}, ${p.location.display}`,
    `- This page: ${bare(s.origin + s.pages[id].path)}`,
    `- Full profile in one markdown file: ${bare(a.markdown)}`,
    `- Email: [${p.email}](mailto:${p.email})`,
    '',
  ];
}

/** The short closing of a page's copy: where a program can go next. */
function agentFooter(s: Site): string[] {
  const a = agentAddresses(s);
  return ['## For AI agents', '', `- ${mcpSentences(s).join(' ')}`, `- An index of the site in the llms.txt format: ${bare(a.llms)}`, ''];
}

export function renderMarkdown(s: Site = defaultSite): string {
  const p = s.profile;
  const a = agentAddresses(s);
  const out: string[] = [];

  out.push(`# ${p.name}`, '');
  out.push(`${p.role}, ${p.location.display}`, '');
  out.push(p.summary, '');
  out.push(`- Email: [${p.email}](mailto:${p.email})`);
  out.push(`- Website: ${bare(`${s.origin}/`)}`);
  out.push(`- ${p.github.label}: ${bare(p.github.href)}`);
  out.push(`- ${p.linkedin.label}: ${bare(p.linkedin.href)}`);
  out.push(`- ${s.pages.resume.nav}: ${bare(a.resume)}`);
  out.push(`- ${s.pages.contact.heading}: ${bare(a.contact)}`, '');

  out.push(`## ${s.labels.experience}`, '');
  out.push(...experienceSection(s, '###'));

  out.push(`## ${s.labels.projects}`, '');
  out.push(...projectsSection(s, '###'));

  out.push(`## ${s.labels.education}`, '');
  out.push(...educationLines(s));

  out.push(`## ${s.labels.skills}`, '');
  out.push(...skillLines(s));

  out.push('## For AI agents', '');
  out.push(`- This file is ${bare(a.markdown)}. It holds the whole profile and is generated from the same source as the pages.`);
  out.push(`- The same content as one HTML page, readable without JavaScript: ${bare(a.resume)}`);
  out.push(`- ${mcpSentences(s).join(' ')}`);
  out.push(`- ${meetingApiSentences(s).join(' ')}`);
  out.push(`- An index of these addresses in the llms.txt format: ${bare(a.llms)}`);
  out.push('');

  return out.join('\n');
}

export function renderPageMarkdown(id: PageId, s: Site = defaultSite): string {
  if (id === 'home' || id === 'resume') return renderMarkdown(s);
  const out = pageOpening(s, id);
  const a = agentAddresses(s);

  switch (id) {
    case 'work':
      out.push(...projectsSection(s, '##'));
      break;
    case 'experience':
      out.push(`## ${s.labels.experience}`, '');
      out.push(...experienceSection(s, '###'));
      out.push(`## ${s.labels.education}`, '');
      out.push(...educationLines(s));
      out.push(`## ${s.labels.skills}`, '');
      out.push(...skillLines(s));
      break;
    case 'contact':
      out.push('## How to ask', '');
      out.push(`- In a browser: the form at ${bare(a.contact)} takes a name, an email address, a topic (${s.meeting.topics.join('; ')}), a length and up to three proposed times.`);
      out.push(`- ${meetingApiSentences(s).join(' ')}`);
      out.push(`- To write instead: [${s.profile.email}](mailto:${s.profile.email})`);
      out.push('');
      break;
  }

  out.push(...agentFooter(s));
  return out.join('\n');
}
