/** /sitemap.xml: the five pages, with the content date as lastmod. */
import type { PageId, Site } from '../../../content/types';
import { esc } from '../html';

export function renderSitemap(s: Site, pages: readonly PageId[]): string {
  const urls = pages
    .map(
      (id) =>
        `  <url>\n    <loc>${esc(s.origin + s.pages[id].path)}</loc>\n    <lastmod>${esc(s.updated)}</lastmod>\n  </url>`,
    )
    .join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}
