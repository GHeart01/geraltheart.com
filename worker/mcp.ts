/**
 * PHASE 2 OWNER: mcp
 *
 * STUB for /mcp. Answers 501 until the MCP server (profile, projects, experience and
 * request_meeting, read from content/site.ts) is written.
 */
import { json, type Env } from './index';

export async function handleMcp(_request: Request, _env: Env, _ctx: ExecutionContext): Promise<Response> {
  return json({ error: 'not_implemented' }, 501);
}
