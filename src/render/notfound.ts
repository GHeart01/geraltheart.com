import type { Site } from '../../content/types';
import type { Assets } from './assets';
import { html, join } from './html';
import { document, innerPage } from './layout';

/** dist/404.html, served by Cloudflare for any path that matches no file. */
export function notFound(site: Site, assets: Assets): string {
  const n = site.notFound;
  const main = html`  <h1 class="title caps">${n.heading}</h1>

  <div class="register">
    <div class="row">
      <p class="dates">${n.code}</p>
      <div>
        <p class="lead">${n.body}</p>
        <p class="links">
${join([
  html`          <a href="/">${n.home}</a>`,
  ...site.nav.map((id) => html`          <a href="${site.pages[id].path}">${site.pages[id].nav}</a>`),
])}
        </p>
      </div>
    </div>
  </div>`;
  return document({
    site,
    assets,
    meta: { title: n.title, description: n.body },
    noindex: true,
    body: innerPage(site, undefined, 'page wrap', main),
  });
}
