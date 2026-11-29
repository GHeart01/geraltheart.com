/**
 * PHASE 2 OWNER: ai-discovery
 *
 * /llms.txt, in the shape described at llmstxt.org: an H1, a blockquote summary, then sections
 * of links. Generated from content/site.ts. First version: small and correct.
 *
 * Exports:
 *   renderLlmsTxt(site?)  the file as a string, ending in a newline
 */
import { site as defaultSite } from '../../../content/site';
import type { Site } from '../../../content/types';

export function renderLlmsTxt(s: Site = defaultSite): string {
  const p = s.profile;
  const url = (path: string) => s.origin + path;
  const out: string[] = [];

  out.push(`# ${p.name}`, '');
  out.push(`> ${p.role} in ${p.location.display}. ${p.summary}`, '');
  out.push('Every page is plain HTML and readable without JavaScript. The whole profile is also available as one markdown file.', '');

  out.push('## Profile', '');
  out.push(`- [Full profile as markdown](${url('/index.md')}): experience, projects, education and skills in one file`);
  out.push(`- [${s.pages.resume.nav}](${url(s.pages.resume.path)}): the same content as one printable page`);
  out.push(`- [${s.pages.experience.nav}](${url(s.pages.experience.path)}): roles, education and skills`, '');

  out.push('## Projects', '');
  out.push(`- [${s.pages.work.heading}](${url(s.pages.work.path)}): ${s.projects.map((x) => x.name).join(', ')}`);
  for (const pr of s.projects) {
    const link = pr.links[0];
    if (link) out.push(`- [${pr.name}](${link.href}): ${pr.lead}${pr.aside ? ` ${pr.aside}` : ''}`);
  }
  out.push('');

  out.push('## Contact', '');
  out.push(`- [${s.pages.contact.heading}](${url(s.pages.contact.path)}): propose up to three times; the reply comes by email`);
  out.push(`- Email: ${p.email}`);
  out.push(`- [${p.github.label}](${p.github.href})`);
  out.push(`- [${p.linkedin.label}](${p.linkedin.href})`, '');

  return out.join('\n');
}
