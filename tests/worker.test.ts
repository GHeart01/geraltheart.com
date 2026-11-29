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
      fetch: async (request: Request) => {
        assetRequests.push(new URL(request.url).pathname);
        return new Response(STATIC, { status: 200 });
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
    expect((await run('/mcp').response).status).toBe(405);
    expect(assetRequests).toEqual([]);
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
