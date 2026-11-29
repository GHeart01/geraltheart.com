/**
 * PHASE 2 OWNER: ai-discovery
 *
 * /index.md: the whole profile as one markdown document, generated from content/site.ts.
 * First version: small and correct.
 *
 * Exports:
 *   renderMarkdown(site?)  the document as a string, ending in a newline
 */
import { site as defaultSite } from '../../../content/site';
import type { Site } from '../../../content/types';

export function renderMarkdown(s: Site = defaultSite): string {
  const p = s.profile;
  const out: string[] = [];

  out.push(`# ${p.name}`, '');
  out.push(`${p.role}, ${p.location.display}`, '');
  out.push(p.summary, '');
  out.push(`- Email: ${p.email}`);
  out.push(`- Website: ${p.site}`);
  out.push(`- ${p.github.label}: ${p.github.href}`);
  out.push(`- ${p.linkedin.label}: ${p.linkedin.href}`);
  out.push(`- Request a meeting: ${s.origin}${s.pages.contact.path}`, '');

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
    out.push(pr.lead, '');
    out.push(pr.how, '');
    out.push(`- Built with: ${pr.stack.join(', ')}`);
    for (const l of pr.links) out.push(`- ${l.label}: ${l.href}`);
    if (pr.aside) out.push(`- ${pr.aside}`);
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

  return out.join('\n');
}
