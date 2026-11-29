import type { PageId, PageMeta, Site } from '../../content/types';
import { jsonLd } from './ai/jsonld';
import { SHARE_IMAGE, type Assets } from './assets';
import { html, raw, type Markup } from './html';

export interface DocumentOptions {
  site: Site;
  assets: Assets;
  /** Title and description. For the five real pages this is site.pages[id]. */
  meta: Pick<PageMeta, 'title' | 'description'>;
  /** Set for the five real pages: adds the canonical link, Open Graph tags and JSON-LD. */
  page?: PageId;
  /** The landing page sets only tracked capitals, so it does not need the serif preloaded. */
  serif?: boolean;
  /** Adds the print stylesheet. */
  print?: boolean;
  noindex?: boolean;
  body: Markup;
}

/**
 * Without JavaScript the pages keep all their content, but four things would be wrong: the pause,
 * Decode and "add another time" buttons would do nothing, two of the three time rows would stay
 * hidden, and the fields would move with no way to stop them. This block, which a browser applies
 * only when scripts are off, removes the dead buttons, shows all three rows and holds the fields
 * still. It must come after the stylesheet links, because it overrides rules of equal weight.
 */
const NO_SCRIPT = raw(
  '<noscript><style>.motion,.decode,.add{display:none}.time[hidden]{display:grid}.plate>i{animation:none}</style></noscript>',
);

/** A complete HTML document. */
export function document(o: DocumentOptions): string {
  const { site, assets, meta } = o;
  const url = o.page ? site.origin + site.pages[o.page].path : null;

  const head = html`<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="only light">
<title>${meta.title}</title>
<meta name="description" content="${meta.description}">
${o.noindex ? html`<meta name="robots" content="noindex">\n` : ''}${
    url
      ? html`<link rel="canonical" href="${url}">
<meta property="og:type" content="${o.page === 'home' || o.page === 'resume' ? 'profile' : 'website'}">
<meta property="og:site_name" content="${site.profile.name}">
<meta property="og:title" content="${meta.title}">
<meta property="og:description" content="${meta.description}">
<meta property="og:url" content="${url}">
<meta property="og:locale" content="en_US">
${
  assets.shareImage
    ? html`<meta property="og:image" content="${site.origin}${SHARE_IMAGE.path}">
<meta property="og:image:type" content="image/png">
<meta property="og:image:width" content="${SHARE_IMAGE.width}">
<meta property="og:image:height" content="${SHARE_IMAGE.height}">
<meta property="og:image:alt" content="${site.labels.shareImageAlt}">
<meta name="twitter:card" content="summary_large_image">`
    : html`<meta name="twitter:card" content="summary">`
}
`
      : ''
  }<link rel="icon" href="/favicon.ico" sizes="32x32">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<link rel="alternate" type="text/markdown" href="/index.md">
<link rel="preload" as="font" type="font/woff2" href="${assets.fonts.sans}" crossorigin>
${o.serif === false ? '' : html`<link rel="preload" as="font" type="font/woff2" href="${assets.fonts.serif}" crossorigin>\n`}<link rel="stylesheet" href="${assets.css.site}">
<link rel="stylesheet" href="${assets.css.desktop}" media="(min-width: 641px)">
<link rel="stylesheet" href="${assets.css.phone}" media="(max-width: 640px)">
${o.print ? html`<link rel="stylesheet" href="${assets.css.print}" media="print">\n` : ''}${NO_SCRIPT}
${o.page ? raw(jsonLd(o.page, site) + '\n') : ''}<script type="module" src="${assets.js.boot}"></script>`;

  return html`<!doctype html>
<html lang="${site.lang}">
<head>
${head}
</head>
<body>

${o.body}

</body>
</html>
`.value;
}

function motionButton(site: Site, icon: boolean): Markup {
  const { pauseMotion, playMotion } = site.labels;
  return icon
    ? html`<button class="motion motion--icon caps" type="button" title="${pauseMotion}" data-play="${playMotion}"><span class="motion__text">${pauseMotion}</span></button>`
    : html`<button class="motion caps" type="button" data-play="${playMotion}"><span class="motion__text">${pauseMotion}</span></button>`;
}

export const posterMotionButton = (site: Site): Markup => motionButton(site, false);

/** Header band, wordmark and navigation of the inner pages. */
export function siteHeader(site: Site, current?: PageId): Markup {
  return html`<header class="site">
  <div class="plate band band--top" aria-hidden="true">
    <i class="f-tl"></i><i class="f-tr"></i><i class="f-tc"></i>
  </div>
  <div class="wrap site__bar">
    <a class="site__mark caps" href="/">${site.profile.name}</a>
    <nav class="site__nav" aria-label="${site.labels.navPages}">
      <ul>
${site.nav.map((id) => {
  const p = site.pages[id];
  return html`        <li><a class="caps" href="${p.path}"${id === current ? raw(' aria-current="page"') : ''}>${p.nav}</a></li>\n`;
})}      </ul>
    </nav>
    ${motionButton(site, true)}
  </div>
</header>`;
}

export function siteFooter(site: Site): Markup {
  const { location, email } = site.profile;
  return html`<footer class="foot">
  <div class="wrap foot__bar">
    <p>${location.display} · <a href="mailto:${email}">${email}</a></p>
  </div>
  <div class="plate band band--bot" aria-hidden="true">
    <i class="f-bl"></i><i class="f-br"></i><i class="f-bc"></i>
  </div>
</footer>`;
}

/** Header, a main element and the footer: the frame of every inner page. */
export function innerPage(site: Site, current: PageId | undefined, mainClass: string, main: Markup): Markup {
  return html`${siteHeader(site, current)}

<main class="${mainClass}">
${main}
</main>

${siteFooter(site)}`;
}
