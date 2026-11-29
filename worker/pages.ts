/**
 * Content negotiation for the five pages. wrangler.jsonc runs the Worker first for their paths only.
 *
 * A request whose Accept header prefers text/markdown to text/html gets the page's markdown copy
 * (src/render/ai/markdown.ts: /index.md for the landing page, /work/index.md for /work/, and so on),
 * with a Link header naming the HTML page as canonical. Every other request, every browser included,
 * gets the static page exactly as before. Both answers carry "Vary: Accept", so a cache never hands
 * one to a reader who asked for the other.
 *
 * Cloudflare does not promise to apply public/_headers to what a Worker returns, so the HTML answer
 * gets the same security headers here wherever the asset response lacks them. SITE_HEADERS must
 * equal the "/*" rule of public/_headers; tests/headers.test.ts compares the two.
 *
 * Like meeting.ts it names no Cloudflare types, so it can be tested in plain Node.
 */
import { site } from '../content/site';
import type { PageId } from '../content/types';
import { markdownPath } from '../src/render/ai/markdown';

interface Assets {
  fetch(request: Request | string): Promise<Response>;
}

export const SITE_HEADERS: Record<string, string> = {
  'content-security-policy':
    "default-src 'none'; script-src 'self'; style-src 'self' 'sha256-UOZ+DooStk0wnOEvPmzHzz/eZlBab81JJCregiT/aqI='; img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  'cross-origin-opener-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
};

/** Page path to page id, for the five pages. */
export const PAGE_PATHS: Record<string, PageId> = Object.fromEntries(
  (Object.keys(site.pages) as PageId[]).map((id) => [site.pages[id].path, id]),
);

/** The quality an Accept header gives each media range, highest first in the header's own order. */
function ranges(accept: string | null): { type: string; q: number }[] {
  if (!accept) return [];
  return accept.split(',').flatMap((part) => {
    const [type = '', ...params] = part.split(';').map((x) => x.trim().toLowerCase());
    if (!type) return [];
    const qParam = params.find((p) => p.startsWith('q='));
    const q = qParam ? Number(qParam.slice(2)) : 1;
    return [{ type, q: Number.isFinite(q) ? q : 0 }];
  });
}

const quality = (list: { type: string; q: number }[], types: string[]) =>
  Math.max(0, ...list.filter((r) => types.includes(r.type)).map((r) => r.q));

const MARKDOWN = ['text/markdown', 'text/x-markdown'];
const HTML = ['text/html', 'application/xhtml+xml'];

/**
 * True when the reader names markdown and rates it at least as high as HTML. A wildcard counts for
 * neither: a client that sends only star-slash-star has not asked for markdown, and gets the page.
 */
export function prefersMarkdown(accept: string | null): boolean {
  const list = ranges(accept);
  const md = quality(list, MARKDOWN);
  return md > 0 && md >= quality(list, HTML);
}

/** True when the reader names HTML and rates it above markdown: a browser. */
export function prefersHtml(accept: string | null): boolean {
  const list = ranges(accept);
  const html = quality(list, HTML);
  return html > 0 && html > quality(list, MARKDOWN);
}

function withVary(headers: Headers): void {
  const vary = headers.get('vary');
  if (!vary) headers.set('vary', 'Accept');
  else if (!/\baccept\b/i.test(vary)) headers.set('vary', `${vary}, Accept`);
}

export async function handlePage(request: Request, assets: Assets, path: string): Promise<Response> {
  const id = PAGE_PATHS[path];
  const read = request.method === 'GET' || request.method === 'HEAD';

  if (id && read && prefersMarkdown(request.headers.get('accept'))) {
    const copy = await assets.fetch(new Request(new URL(markdownPath(id, site), request.url).href, { method: request.method }));
    if (copy.ok) {
      const headers = new Headers({
        'content-type': 'text/markdown; charset=utf-8',
        'cache-control': 'public, max-age=0, must-revalidate',
        'x-content-type-options': 'nosniff',
        link: `<${site.origin}${site.pages[id].path}>; rel="canonical"`,
      });
      withVary(headers);
      return new Response(request.method === 'HEAD' ? null : copy.body, { status: 200, headers });
    }
  }

  const answer = await assets.fetch(request);
  const response = new Response(answer.body, answer);
  for (const [name, value] of Object.entries(SITE_HEADERS)) if (!response.headers.has(name)) response.headers.set(name, value);
  if (id) withVary(response.headers);
  return response;
}
