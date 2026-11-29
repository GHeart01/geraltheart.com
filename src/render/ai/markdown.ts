/**
 * /index.md: the whole profile as one markdown document, generated from content/site.ts. It is the
 * markdown version of the landing page and of the resume, the text the /mcp server returns from
 * get_resume and as its one resource, and the file /llms.txt points to.
 *
 * Every link is absolute and built from site.origin, because the document is also read away from
 * the site (through /mcp, or pasted into a conversation). This file is bundled into the Worker, so
 * it imports nothing but content and its neighbour agents.ts.
 *
 * Exports:
 *   renderMarkdown(site?)  the document as a string, ending in a newline
 */
import { site as defaultSite } from '../../../content/site';
import type { Link, Site } from '../../../content/types';
import { agentAddresses, mcpSentences, meetingApiSentences } from './agents';

const link = (l: Link) => `[${l.label}](${l.href})`;
const bare = (url: string) => `[${url}](${url})`;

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
  for (const r of s.roles) {
    out.push(`### ${r.title}, ${r.org}`, '');
    out.push(`${r.dates}. ${r.location}`, '');
    for (const pt of r.points) out.push(`- ${pt}`);
    out.push('');
  }

  out.push(`## ${s.labels.projects}`, '');
  for (const pr of s.projects) {
    out.push(`### ${pr.name}`, '');
    out.push(pr.aside ? `${pr.lead} ${pr.aside}` : pr.lead, '');
    out.push(pr.how, '');
    out.push(`- Built with: ${pr.stack.join(', ')}`);
    for (const l of pr.links) out.push(`- ${link(l)}`);
    out.push('');
  }

  out.push(`## ${s.labels.education}`, '');
  for (const e of s.education) {
    out.push(`- ${e.degree}, ${e.school}. ${e.dates}. ${s.labels.gpa} ${e.gpa}`);
  }
  out.push('');

  out.push(`## ${s.labels.skills}`, '');
  for (const g of s.skills) out.push(`- ${g.label}: ${g.items.join(', ')}`);
  out.push('');

  out.push('## For AI agents', '');
  out.push(`- This file is ${bare(a.markdown)}. It holds the whole profile and is generated from the same source as the pages.`);
  out.push(`- The same content as one HTML page, readable without JavaScript: ${bare(a.resume)}`);
  out.push(`- ${mcpSentences(s).join(' ')}`);
  out.push(`- ${meetingApiSentences(s).join(' ')}`);
  out.push(`- An index of these addresses in the llms.txt format: ${bare(a.llms)}`);
  out.push('');

  return out.join('\n');
}
