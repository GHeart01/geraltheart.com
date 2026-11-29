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
  it('sends /api/meeting to the meeting handler, which is not configured yet', async () => {
    const { response, assetRequests } = run('/api/meeting', { method: 'POST', body: 'name=a' });
    const r = await response;
    expect(r.status).toBe(503);
    expect(r.headers.get('content-type')).toContain('application/json');
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(await r.json()).toEqual({ error: 'not_configured' });
    expect(assetRequests).toEqual([]);
  });

  it('answers any other /api/ path with a JSON 404, never with a page', async () => {
    for (const path of ['/api/nothing', '/api/', '/api/meeting/extra']) {
      const { response, assetRequests } = run(path);
      const r = await response;
      expect(r.status, path).toBe(404);
      expect(await r.json()).toEqual({ error: 'not_found' });
      expect(assetRequests).toEqual([]);
    }
  });

  it('sends /mcp to the MCP handler, which is not written yet', async () => {
    const { response, assetRequests } = run('/mcp', { method: 'POST', body: '{}' });
    const r = await response;
    expect(r.status).toBe(501);
    expect(await r.json()).toEqual({ error: 'not_implemented' });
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
