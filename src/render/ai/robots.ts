/**
 * /robots.txt: every crawler may read everything, AI crawlers included, and the sitemap is named by
 * its absolute address, as the sitemap protocol requires. /api/ is not listed: it answers only POST,
 * which a crawler does not send.
 *
 * The comment lines at the top are for agents that read this file and nothing else: where the
 * llms.txt index, the MCP server and its Server Card are. Crawlers ignore comments.
 */
import type { Site } from '../../../content/types';
import { agentAddresses } from './agents';

export function renderRobots(s: Site): string {
  const a = agentAddresses(s);
  return [
    `# llms.txt: ${a.llms}`,
    `# MCP: ${a.mcp}`,
    `# MCP Server Card: ${a.serverCard}`,
    '',
    'User-agent: *',
    'Allow: /',
    '',
    `Sitemap: ${s.origin}/sitemap.xml`,
    '',
  ].join('\n');
}
