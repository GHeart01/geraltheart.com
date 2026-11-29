/**
 * The Worker. Static files in dist/ are served by Cloudflare without running this code; wrangler.jsonc
 * sends only /api/* and /mcp here first.
 */
import { handleMcp } from './mcp';
import { handleMeeting } from './meeting';

/** The bindings in wrangler.jsonc, and the secret the owner sets. */
export interface Env {
  ASSETS: Fetcher;
  EMAIL: SendEmail;
  RL_MEETING: RateLimit;
  RL_MEETING_ALL: RateLimit;
  /** Secret, absent until the owner sets it: see wrangler.jsonc. */
  OWNER_INBOX?: string;
}

export function json(body: unknown, status: number, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
  });
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const { pathname } = new URL(request.url);
    if (pathname === '/api/meeting') return handleMeeting(request, env, ctx);
    if (pathname.startsWith('/api/')) return json({ error: 'not_found' }, 404);
    if (pathname === '/mcp') return handleMcp(request, env, ctx);
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
