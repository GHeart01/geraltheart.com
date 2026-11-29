/**
 * /llms.txt, in the format at llmstxt.org (v2.1, November 2026), in its required order: an H1 with
 * the site name, a blockquote summary, prose, then H2 sections that are lists of
 * "- [name](url): notes". Generated from content/site.ts.
 *
 * Two things the format has no field for are written as prose, above the sections: the MCP server
 * (a list entry is a document a reader can GET, and /mcp answers only POST) and the email address
 * (not a link to a document).
 *
 * Exports:
 *   renderLlmsTxt(site?)  the file as a string, ending in a newline
 */
import { site as defaultSite } from '../../../content/site';
import type { Site } from '../../../content/types';
import { agentAddresses, mcpSentences, meetingApiSentences } from './agents';

export function renderLlmsTxt(s: Site = defaultSite): string {
  const p = s.profile;
  const a = agentAddresses(s);
  const url = (path: string) => s.origin + path;
  const out: string[] = [];

  out.push(`# ${p.name}`, '');
  // The landing page's description: one sentence with the name, the role, the city and the summary.
  out.push(`> ${s.pages.home.description}`, '');
  out.push('Every page is plain HTML and readable without JavaScript. The whole profile is also in one markdown file, the first link below.', '');
  out.push(mcpSentences(s).join(' '), '');
  out.push(meetingApiSentences(s).join(' '), '');
  out.push(`To write instead, the address is ${p.email}.`, '');

  out.push('## Profile', '');
  out.push(`- [Full profile](${a.markdown}): summary, experience, projects, education and skills in one markdown file`);
  out.push(`- [${s.pages.resume.nav}](${a.resume}): the same content as one printable HTML page`);
  out.push(`- [${s.pages.experience.nav}](${url(s.pages.experience.path)}): roles, education and skills`, '');

  out.push('## Projects', '');
  out.push(`- [${s.pages.work.heading}](${url(s.pages.work.path)}): ${s.projects.map((x) => x.name).join(', ')}`);
  for (const pr of s.projects) {
    const first = pr.links[0];
    if (first) out.push(`- [${pr.name}](${first.href}): ${pr.lead}${pr.aside ? ` ${pr.aside}` : ''}`);
  }
  out.push('');

  out.push('## Contact', '');
  out.push(`- [${s.pages.contact.heading}](${a.contact}): propose up to three times; the reply comes by email`);
  out.push(`- [${p.github.label}](${p.github.href}): source code`);
  out.push(`- [${p.linkedin.label}](${p.linkedin.href}): professional profile`, '');

  return out.join('\n');
}
