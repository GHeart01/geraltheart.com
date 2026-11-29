import type { Site } from '../../content/types';
import type { Assets } from './assets';
import { html, join } from './html';
import { document, innerPage } from './layout';
import { projectRow } from './parts';

export function work(site: Site, assets: Assets): string {
  const page = site.pages.work;
  const main = html`  <h1 class="title caps">${page.heading}</h1>

  <div class="register">
${join(
  site.projects.map((p) => projectRow(site, p, { level: 2, figure: true })),
  '\n\n',
)}
  </div>`;
  return document({ site, assets, meta: page, page: 'work', body: innerPage(site, 'work', 'page wrap', main) });
}
