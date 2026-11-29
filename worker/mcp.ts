/**
 * /mcp: the site's Model Context Protocol server. The protocol is in mcp/server.ts and the tools,
 * all read from content/site.ts, are in mcp/tools.ts. This file only joins them to the Worker:
 * it supplies the environment, the caller's address for rate limiting, and the function that sends
 * a meeting request, which is the one POST /api/meeting uses (submitMeetingRequest in meeting.ts).
 *
 * Like meeting.ts it names no Cloudflare types, so it can be tested in plain Node.
 */
import { site } from '../content/site';
import { submitMeetingRequest, type AppEnv } from './meeting';
import { createSiteMcp } from './mcp/tools';

const handler = createSiteMcp<AppEnv>(site, submitMeetingRequest);

export async function handleMcp(request: Request, env: AppEnv, _ctx?: unknown): Promise<Response> {
  return handler(request, { env, clientKey: request.headers.get('CF-Connecting-IP') });
}
