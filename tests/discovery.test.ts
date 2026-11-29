/**
 * The MCP Server Card, the AI Catalog and the GET page of /mcp (src/render/ai/discovery.ts and
 * worker/discovery.ts), and the Accept header parsing of worker/pages.ts.
 *
 * The card is checked against the limits of the server-card schema v1 (SEP-2127): the fields it
 * requires, the reverse-DNS name, the 100-character description, the remote's transport type. Its
 * versions must be the ones /mcp itself reports, so the card cannot fall behind the server.
 */
import { describe, expect, it } from 'vitest';
import { site } from '../content/site';
import { MCP_ALL_PROTOCOLS, MCP_SERVER_VERSION, agentAddresses } from '../src/render/ai/agents';
import { SERVER_CARD_SCHEMA, aiCatalog, mcpInfoMarkdown, reverseDns, serverCard } from '../src/render/ai/discovery';
import { DISCOVERY, handleDiscovery, isMcpInfoRequest } from '../worker/discovery';
import { SUPPORTED } from '../worker/mcp/server';
import { SERVER_VERSION } from '../worker/mcp/tools';
import { prefersHtml, prefersMarkdown } from '../worker/pages';

const a = agentAddresses(site);

describe('the MCP Server Card', () => {
  const card = serverCard(site) as Record<string, any>;

  it('has the fields the schema requires, within its limits', () => {
    expect(card.$schema).toBe(SERVER_CARD_SCHEMA);
    expect(card.name).toMatch(/^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/);
    expect(card.name.length).toBeGreaterThanOrEqual(3);
    expect(card.name.length).toBeLessThanOrEqual(200);
    expect(card.name).toBe('com.geraltheart/profile');
    expect(card.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(card.description.length).toBeGreaterThan(0);
    expect(card.description.length).toBeLessThanOrEqual(100);
    expect(card.title.length).toBeLessThanOrEqual(100);
  });

  it('names /mcp as its one streamable-HTTP remote', () => {
    expect(card.remotes).toEqual([{ type: 'streamable-http', url: a.mcp, supportedProtocolVersions: [...MCP_ALL_PROTOCOLS] }]);
  });

  it('carries the version and the protocol revisions that /mcp itself reports', () => {
    expect(MCP_SERVER_VERSION).toBe(SERVER_VERSION);
    expect(card.version).toBe(SERVER_VERSION);
    expect([...MCP_ALL_PROTOCOLS]).toEqual(SUPPORTED);
  });

  it('lists no tools, capabilities or credentials: a client learns those from the server', () => {
    for (const key of ['tools', 'capabilities', 'resources', 'prompts', 'auth']) expect(card).not.toHaveProperty(key);
  });

  it('builds every address from the site it is given', () => {
    const other = structuredClone(site);
    other.origin = 'https://example.test';
    expect(reverseDns(other)).toBe('test.example');
    expect(JSON.stringify(serverCard(other)) + JSON.stringify(aiCatalog(other))).not.toContain(site.origin);
  });
});

describe('the AI Catalog', () => {
  it('has one entry, linking to the card', () => {
    const catalog = aiCatalog(site) as { specVersion: string; entries: Record<string, string>[] };
    expect(catalog.specVersion).toMatch(/^\d+\.\d+$/);
    expect(catalog.entries).toHaveLength(1);
    expect(catalog.entries[0]).toMatchObject({ type: 'application/mcp-server-card+json', url: a.serverCard });
    expect(catalog.entries[0]?.identifier).toMatch(/^urn:air:geraltheart\.com:/);
  });
});

describe('serving the discovery documents', () => {
  const get = (path: string, headers: Record<string, string> = {}, method = 'GET') =>
    handleDiscovery(new Request(`https://geraltheart.com${path}`, { method, headers }), path);

  it('serves each with its media type, open CORS, an hour of caching and an ETag', async () => {
    for (const [path, type] of [
      ['/mcp/server-card', 'application/mcp-server-card+json'],
      ['/.well-known/mcp/server-card.json', 'application/mcp-server-card+json'],
      ['/.well-known/ai-catalog.json', 'application/ai-catalog+json'],
    ] as const) {
      const r = get(path);
      expect(r.status, path).toBe(200);
      expect(r.headers.get('content-type'), path).toBe(`${type}; charset=utf-8`);
      expect(r.headers.get('access-control-allow-origin'), path).toBe('*');
      expect(r.headers.get('access-control-allow-methods'), path).toBe('GET');
      expect(r.headers.get('access-control-expose-headers'), path).toBe('ETag');
      expect(r.headers.get('cache-control'), path).toBe('public, max-age=3600');
      expect(r.headers.get('etag'), path).toMatch(/^"[0-9a-f]{8}"$/);
      expect(JSON.parse(await r.text()), path).toEqual(JSON.parse(DISCOVERY[path]!.body));
    }
  });

  it('the two card addresses serve the same card', () => {
    expect(DISCOVERY['/mcp/server-card']).toBe(DISCOVERY['/.well-known/mcp/server-card.json']);
    expect(JSON.parse(DISCOVERY['/mcp/server-card']!.body)).toEqual(serverCard(site));
  });

  it('answers 304 to a matching If-None-Match, and a preflight with 204', async () => {
    const etag = get('/mcp/server-card').headers.get('etag')!;
    const again = get('/mcp/server-card', { 'if-none-match': `W/${etag}` });
    expect(again.status).toBe(304);
    expect(await again.text()).toBe('');
    expect(get('/mcp/server-card', { 'if-none-match': '"00000000"' }).status).toBe(200);
    expect(get('/mcp/server-card', {}, 'OPTIONS').status).toBe(204);
    expect(get('/mcp/server-card', {}, 'POST').status).toBe(405);
    expect(await get('/mcp/server-card', {}, 'HEAD').text()).toBe('');
  });
});

describe('the GET page of /mcp', () => {
  const req = (method: string, accept?: string) =>
    new Request('https://geraltheart.com/mcp', { method, headers: accept ? { accept } : {} });

  it('is for every GET except an MCP client asking for a stream', () => {
    expect(isMcpInfoRequest(req('GET'), '/mcp')).toBe(true);
    expect(isMcpInfoRequest(req('GET', 'text/html'), '/mcp')).toBe(true);
    expect(isMcpInfoRequest(req('HEAD'), '/mcp')).toBe(true);
    expect(isMcpInfoRequest(req('GET', 'text/event-stream'), '/mcp')).toBe(false);
    expect(isMcpInfoRequest(req('GET', 'application/json, text/event-stream'), '/mcp')).toBe(false);
    expect(isMcpInfoRequest(req('POST'), '/mcp')).toBe(false);
  });

  it('says how to connect, and where the card and the profile are', () => {
    const md = mcpInfoMarkdown(site);
    for (const piece of [a.mcp, a.serverCard, a.aiCatalog, a.markdown, a.llms, 'tools/list']) expect(md).toContain(piece);
  });
});

describe('reading the Accept header', () => {
  it('prefers markdown only when it is named and rated at least as high as HTML', () => {
    expect(prefersMarkdown('text/markdown')).toBe(true);
    expect(prefersMarkdown('text/markdown, text/html')).toBe(true);
    expect(prefersMarkdown('text/markdown, text/html;q=0.9, */*;q=0.1')).toBe(true);
    expect(prefersMarkdown('text/x-markdown')).toBe(true);
    expect(prefersMarkdown('text/html, text/markdown;q=0.5')).toBe(false);
    expect(prefersMarkdown('text/markdown;q=0')).toBe(false);
    expect(prefersMarkdown('*/*')).toBe(false);
    expect(prefersMarkdown(null)).toBe(false);
    // What a browser sends.
    expect(prefersMarkdown('text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8')).toBe(false);
  });

  it('prefers HTML only when it is named and rated above markdown', () => {
    expect(prefersHtml('text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8')).toBe(true);
    expect(prefersHtml('text/markdown, text/html')).toBe(false);
    expect(prefersHtml('*/*')).toBe(false);
    expect(prefersHtml(null)).toBe(false);
  });
});
