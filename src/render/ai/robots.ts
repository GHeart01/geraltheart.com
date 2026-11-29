/**
 * /robots.txt: every crawler may read everything, AI crawlers included, and the sitemap is named by
 * its absolute address, as the sitemap protocol requires. /api/ and /mcp are not listed: they answer
 * only POST, which a crawler does not send.
 */
import type { Site } from '../../../content/types';

export function renderRobots(s: Site): string {
  return ['User-agent: *', 'Allow: /', '', `Sitemap: ${s.origin}/sitemap.xml`, ''].join('\n');
}
