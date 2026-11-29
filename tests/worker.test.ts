/**
 * The Worker's router. Type-checked with the Worker's own tsconfig (worker/tsconfig.json), because
 * it needs the Cloudflare types; the root tsconfig leaves this file out.
 */
import { describe, expect, it } from 'vitest';
import worker, { type Env } from '../worker/index';

const STATIC = 'served from dist';

function run(path: string, init?: RequestInit): { response: Promise<Response>; assetRequests: string[] } {
  const assetRequests: string[] = [];
  const env = {
    ASSETS: {
      fetch: async (input: Request | string) => {
        const pathname = new URL(typeof input === 'string' ? input : input.url).pathname;
        assetRequests.push(pathname);
        return new Response(pathname.endsWith('.md') ? `markdown of ${pathname}` : STATIC, { status: 200 });
      },
    },
  } as unknown as Env;
  const request = new Request(`https://geraltheart.com${path}`, init) as unknown as Parameters<typeof worker.fetch>[0];
  const response = Promise.resolve(worker.fetch(request, env, {} as ExecutionContext));
  return { response, assetRequests };
}

describe('worker router', () => {
  it('sends /api/meeting to the meeting handler (tests/meeting-handler.test.ts covers the handler)', async () => {
    const { response, assetRequests } = run('/api/meeting', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' });
    const r = await response;
    expect(r.status).toBe(400);
    expect(r.headers.get('content-type')).toContain('application/json');
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(await r.json()).toMatchObject({ ok: false, error: 'invalid' });
    expect(assetRequests).toEqual([]);
  });

  it('answers any other /api/ path with a JSON 404, never with a page', async () => {
    for (const path of ['/api/nothing', '/api/', '/api/meeting/extra']) {
      const { response, assetRequests } = run(path);
      const r = await response;
      expect(r.status, path).toBe(404);
      expect(await r.json()).toEqual({ error: 'not_found' });
      expect(r.headers.get('x-content-type-options')).toBe('nosniff');
      expect(assetRequests).toEqual([]);
    }
  });

  it('sends /mcp to the MCP handler (tests/mcp*.test.ts cover the handler)', async () => {
    const ping = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' };
    const { response, assetRequests } = run('/mcp', ping);
    const r = await response;
    expect(r.status).toBe(200);
    expect(await r.json()).toEqual({ jsonrpc: '2.0', id: 1, result: {} });
    // An MCP client asking for a server-sent stream is still refused, as the transport requires.
    const stream = await run('/mcp', { headers: { accept: 'text/event-stream' } }).response;
    expect(stream.status).toBe(405);
    expect(assetRequests).toEqual([]);
  });

  it('answers a plain GET of /mcp with what the endpoint is: markdown, or HTML for a browser', async () => {
    const md = await run('/mcp').response;
    expect(md.status).toBe(200);
    expect(md.headers.get('content-type')).toBe('text/markdown; charset=utf-8');
    const text = await md.text();
    expect(text.startsWith('# ')).toBe(true);
    for (const piece of ['https://geraltheart.com/mcp/server-card', 'tools/list', 'request_meeting']) expect(text).toContain(piece);

    const page = await run('/mcp', { headers: { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' } }).response;
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(page.headers.get('content-security-policy')).toContain("default-src 'none'");
    expect(await page.text()).toContain('<a href="https://geraltheart.com/mcp/server-card">');
  });

  it('serves the MCP Server Card and the AI Catalog without touching the static files', async () => {
    for (const path of ['/mcp/server-card', '/.well-known/mcp/server-card.json', '/.well-known/ai-catalog.json']) {
      const { response, assetRequests } = run(path);
      const r = await response;
      expect(r.status, path).toBe(200);
      expect(r.headers.get('access-control-allow-origin'), path).toBe('*');
      expect(assetRequests, path).toEqual([]);
    }
  });

  it("gives a page's markdown copy to a reader that asks for text/markdown, and the page to everyone else", async () => {
    for (const [path, copy] of [['/', '/index.md'], ['/work/', '/work/index.md'], ['/experience/', '/experience/index.md'], ['/contact/', '/contact/index.md'], ['/resume/', '/resume/index.md']] as const) {
      const md = run(path, { headers: { accept: 'text/markdown, text/html;q=0.9, */*;q=0.1' } });
      const r = await md.response;
      expect(r.status, path).toBe(200);
      expect(r.headers.get('content-type'), path).toBe('text/markdown; charset=utf-8');
      expect(r.headers.get('vary'), path).toBe('Accept');
      expect(r.headers.get('link'), path).toBe(`<https://geraltheart.com${path}>; rel="canonical"`);
      expect(await r.text(), path).toBe(`markdown of ${copy}`);
      expect(md.assetRequests, path).toEqual([copy]);

      const html = run(path, { headers: { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8' } });
      const h = await html.response;
      expect(await h.text(), path).toBe(STATIC);
      expect(h.headers.get('vary'), path).toBe('Accept');
      expect(h.headers.get('content-security-policy'), path).toContain("default-src 'none'");
      expect(html.assetRequests, path).toEqual([path]);
    }
  });

  it('hands every other path to the static assets unchanged', async () => {
    for (const path of ['/', '/work/', '/apiary', '/mcp/other', '/assets/site.css']) {
      const { response, assetRequests } = run(path);
      const r = await response;
      expect(r.status, path).toBe(200);
      expect(await r.text()).toBe(STATIC);
      expect(assetRequests).toEqual([path]);
    }
  });
});
