import type { Site } from '../../content/types';
import { RESUME_PDF_PATH, type Assets } from './assets';
import { html, join } from './html';
import { document, innerPage } from './layout';
import { educationSection, projectRow, roleRow, skillsSection } from './parts';

const bare = (url: string) => url.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '');

/** Everything in content/site.ts on one page, laid out with the register and printable. */
export function resume(site: Site, assets: Assets): string {
  const page = site.pages.resume;
  const { profile, labels } = site;
  const main = html`  <h1 class="title caps">${page.heading}</h1>
  <p class="resume__role">${profile.role} · ${profile.location.display}</p>
  <p class="links resume__contact">
${join([
  html`    <a href="mailto:${profile.email}">${profile.email}</a>`,
  html`    <a href="${profile.site}">${bare(profile.site)}</a>`,
  html`    <a href="${profile.github.href}" rel="me">${bare(profile.github.href)}</a>`,
  html`    <a href="${profile.linkedin.href}" rel="me">${bare(profile.linkedin.href)}</a>`,
  assets.resumePdf && html`    <a class="resume__pdf" href="${RESUME_PDF_PATH}" type="application/pdf">${labels.resumePdf}</a>`,
])}
  </p>

  <div class="register">
    <div class="row row--tight">
      <h2 class="name">${labels.profile}</h2>
      <p class="lead">${profile.summary}</p>
    </div>
  </div>

  <section aria-labelledby="r-experience">
    <h2 class="section-title caps" id="r-experience">${labels.experience}</h2>
    <div class="register">
${join(
  site.roles.map((r) => roleRow(r, 3, true)),
  '\n',
)}
    </div>
  </section>

  <section class="resume__projects" aria-labelledby="r-projects">
    <h2 class="section-title caps" id="r-projects">${labels.projects}</h2>
    <div class="register">
${join(
  site.projects.map((p) => projectRow(site, p, { level: 3 })),
  '\n',
)}
    </div>
  </section>

${educationSection(site, 'r-education')}

${skillsSection(site, 'r-skills')}`;
  return document({
    site,
    assets,
    meta: page,
    page: 'resume',
    print: true,
    body: innerPage(site, 'resume', 'page wrap resume', main),
  });
}
