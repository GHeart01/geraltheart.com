/**
 * PHASE 2 OWNER: scheduler
 *
 * STUB for POST /api/meeting. It sends nothing and answers 503 until the scheduler work adds
 * validation, rate limiting and the send_email binding (see docs/design.md, "Meeting scheduler").
 */
import { json, type Env } from './index';

export async function handleMeeting(_request: Request, _env: Env, _ctx: ExecutionContext): Promise<Response> {
  return json({ error: 'not_configured' }, 503);
}
