/**
 * The discovery documents (src/render/ai/discovery.ts) with the headers their formats ask for:
 *
 *   GET /mcp/server-card                  the MCP Server Card, application/mcp-server-card+json
 *   GET /.well-known/mcp/server-card.json the same card, where the earlier draft put it
 *   GET /.well-known/ai-catalog.json      the AI Catalog, application/ai-catalog+json
 *   GET /mcp (not asking for a stream)    what the endpoint is and how to call it, as markdown, or
 *                                         as a small HTML page for a browser
 *
 * The card and the catalog are public metadata, so the discovery rules of the server-card extension
 * apply as written: CORS open to every origin for GET, an hour of caching, an ETag and 304 answers.
 *
 * A GET of /mcp that accepts text/event-stream is an MCP client asking for a server-sent stream, which
 * this server does not offer: that request still goes to the MCP handler and gets 405, as the
 * Streamable HTTP transport requires. Every other GET is a person or a crawler, and gets the page.
 *
 * Like meeting.ts it names no Cloudflare types, so it can be tested in plain Node.
 */
import { site } from '../content/site';
import { AI_CATALOG_PATH, MCP_PATH, SERVER_CARD_PATH, SERVER_CARD_WELL_KNOWN_PATH } from '../src/render/ai/agents';
import { AI_CATALOG_TYPE, SERVER_CARD_TYPE, aiCatalog, mcpInfo, mcpInfoMarkdown, serverCard } from '../src/render/ai/discovery';
import { esc } from '../src/render/html';
import { BARE_PAGE_STYLE, PAGE_HEADERS } from './meeting';
import { prefersHtml } from './pages';

/** FNV-1a, 32 bits, as hex: enough to tell one version of a small document from another. */
function fingerprint(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}

interface Document {
  body: string;
  type: string;
  etag: string;
}

const doc = (value: unknown, type: string): Document => {
  const body = `${JSON.stringify(value, null, 2)}\n`;
  return { body, type, etag: `"${fingerprint(body)}"` };
};

const card = doc(serverCard(site), SERVER_CARD_TYPE);
const catalog = doc(aiCatalog(site), AI_CATALOG_TYPE);

/** Path to document. */
export const DISCOVERY: Record<string, Document> = {
  [SERVER_CARD_PATH]: card,
  [SERVER_CARD_WELL_KNOWN_PATH]: card,
  [AI_CATALOG_PATH]: catalog,
};

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET',
  'access-control-allow-headers': 'Content-Type, If-None-Match',
  'access-control-expose-headers': 'ETag',
};

/** True when If-None-Match names this ETag (or is "*"). Weak and strong forms compare equal for a GET. */
function notModified(request: Request, etag: string): boolean {
  const header = request.headers.get('if-none-match');
  if (!header) return false;
  return header.split(',').some((t) => {
    const tag = t.trim().replace(/^W\//, '');
    return tag === '*' || tag === etag;
  });
}

/** Answers a request for a discovery document. Call only for a path in DISCOVERY. */
export function handleDiscovery(request: Request, path: string): Response {
  const d = DISCOVERY[path];
  if (!d) return new Response('Not found', { status: 404 });
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...CORS, 'access-control-max-age': '86400' } });
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD, OPTIONS', ...CORS } });
  }
  const headers = {
    'content-type': `${d.type}; charset=utf-8`,
    'cache-control': 'public, max-age=3600',
    etag: d.etag,
    'x-content-type-options': 'nosniff',
    ...CORS,
  };
  if (notModified(request, d.etag)) return new Response(null, { status: 304, headers });
  return new Response(request.method === 'HEAD' ? null : d.body, { status: 200, headers });
}

/** A GET or HEAD of /mcp that is not an MCP client asking for a stream. */
export function isMcpInfoRequest(request: Request, path: string): boolean {
  if (path !== MCP_PATH || (request.method !== 'GET' && request.method !== 'HEAD')) return false;
  return !/\btext\/event-stream\b/i.test(request.headers.get('accept') ?? '');
}

/** Backticks become <code>, after escaping. */
const inline = (text: string) => esc(text).replace(/`([^`]+)`/g, '<code>$1</code>');

function mcpInfoHtml(): string {
  const info = mcpInfo(site);
  return `<!doctype html>
<html lang="${site.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(info.title)}</title>
<link rel="alternate" type="text/markdown" href="${MCP_PATH}">
<link rel="describedby" href="/llms.txt">
<style>${BARE_PAGE_STYLE}</style>
</head>
<body>
<main>
<h1>${esc(info.title)}</h1>
${info.paragraphs.map((p) => `<p>${inline(p)}</p>`).join('\n')}
<pre><code>${esc(info.example)}</code></pre>
<ul>
${info.links.map((l) => `<li><a href="${esc(l.href)}">${esc(l.label)}</a></li>`).join('\n')}
</ul>
</main>
</body>
</html>
`;
}

const INFO_MARKDOWN = mcpInfoMarkdown(site);

export function handleMcpInfo(request: Request): Response {
  const html = prefersHtml(request.headers.get('accept'));
  const body = html ? mcpInfoHtml() : INFO_MARKDOWN;
  const headers: Record<string, string> = html
    ? { ...PAGE_HEADERS, 'cache-control': 'public, max-age=3600', vary: 'Accept' }
    : { 'content-type': 'text/markdown; charset=utf-8', 'cache-control': 'public, max-age=3600', 'x-content-type-options': 'nosniff', vary: 'Accept' };
  return new Response(request.method === 'HEAD' ? null : body, { status: 200, headers });
}
