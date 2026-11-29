/**
 * PHASE 2 OWNER: scheduler
 *
 * Types shared by the meeting form in the browser and POST /api/meeting in the Worker. Validation
 * and the .ics writer will live beside this file. Nothing here may depend on the DOM or on
 * Cloudflare types.
 */
export type MeetingResult = { ok: true } | { ok: false; reason: string };
