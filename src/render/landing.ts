import type { Site } from '../../content/types';
import type { Assets } from './assets';
import { html } from './html';
import { document, posterMotionButton } from './layout';

/** The landing poster: the name, six links and one credit line. */
export function landing(site: Site, assets: Assets): string {
  const { profile, pages, labels } = site;
  const body = html`<main class="poster plate">
  <i class="f-tl" aria-hidden="true"></i>
  <i class="f-tr" aria-hidden="true"></i>
  <i class="f-tc" aria-hidden="true"></i>
  <i class="f-bl" aria-hidden="true"></i>
  <i class="f-br" aria-hidden="true"></i>
  <i class="f-bc" aria-hidden="true"></i>

  <nav class="tips tips--top" aria-label="${labels.navPages}">
${site.nav.map((id) => html`    <a class="tip caps" href="${pages[id].path}">${pages[id].nav}</a>\n`)}  </nav>

  <h1 class="wordmark caps"><span>${profile.givenName}</span> <span>${profile.familyName}</span></h1>

  <nav class="tips tips--bot" aria-label="${labels.navElsewhere}">
    <a class="tip caps" href="${pages.resume.path}">${pages.resume.nav}</a>
    <a class="tip caps" href="${profile.github.href}" rel="me">${profile.github.label}</a>
    <a class="tip caps" href="${profile.linkedin.href}" rel="me">${profile.linkedin.label}</a>
  </nav>

  <p class="credit caps">${profile.role} · ${profile.location.display}</p>

  ${posterMotionButton(site)}
</main>`;

  return document({ site, assets, meta: pages.home, page: 'home', serif: false, body });
}
