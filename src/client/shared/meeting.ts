/**
 * PHASE 2 OWNER: scheduler
 *
 * STUB. Nothing is sent. The scheduler work replaces the body of submitMeeting() with the POST to
 * /api/meeting and the mailto fallback described in docs/design.md. form.ts only depends on the
 * signature below: it shows the form's "sent" text when ok is true and its "unavailable" text
 * otherwise.
 */
import type { MeetingResult } from '../../../shared/meeting';

export async function submitMeeting(_form: FormData): Promise<MeetingResult> {
  return { ok: false, reason: 'not_implemented' };
}
