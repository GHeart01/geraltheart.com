/** /robots.txt: every crawler may read everything, and the sitemap is named. */
import type { Site } from '../../../content/types';

export function renderRobots(s: Site): string {
  return ['User-agent: *', 'Allow: /', '', `Sitemap: ${s.origin}/sitemap.xml`, ''].join('\n');
}
