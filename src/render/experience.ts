import type { Site } from '../../content/types';
import type { Assets } from './assets';
import { html, join } from './html';
import { document, innerPage } from './layout';
import { educationSection, roleRow, skillsSection } from './parts';

export function experience(site: Site, assets: Assets): string {
  const page = site.pages.experience;
  const main = html`  <h1 class="title caps">${page.heading}</h1>

  <div class="register">
${join(
  site.roles.map((r) => roleRow(r, 2)),
  '\n\n',
)}
  </div>

${educationSection(site, 'edu')}

${skillsSection(site, 'skills')}`;
  return document({
    site,
    assets,
    meta: page,
    page: 'experience',
    body: innerPage(site, 'experience', 'page wrap', main),
  });
}
