/**
 * Sending a meeting request from the page, and what the page offers when that cannot be done.
 * No DOM here: form.ts owns the form. It imports this file only when a page has the form, so the
 * validation and calendar code (re-exported below for it) stay out of every other page's script.
 */
import { icsFilename, meetingIcs } from '../../../shared/ics';
import { HONEYPOT_FIELD, meetingMailto, type FieldError, type MeetingRequest } from '../../../shared/meeting';

export { EMAIL_INVALID, formField, HONEYPOT_FIELD, isEmail, readMeetingForm, validateMeetingForm } from '../../../shared/meeting';
export { isTimeZone } from '../../../shared/time';

export type SubmitOutcome =
  | { kind: 'sent' }
  /** The server refused some fields; named as in MeetingRequest ("times[0]"). */
  | { kind: 'invalid'; errors: FieldError[] }
  /** Anything else: no network, no Worker, not configured, rate limited, a failed send. */
  | { kind: 'unavailable' };

const TIMEOUT_MS = 15_000;

function isFieldError(value: unknown): value is FieldError {
  const e = value as Partial<FieldError> | null;
  return typeof e?.field === 'string' && typeof e.message === 'string';
}

/**
 * Posts the request as JSON. Only a 2xx answer whose body says { ok: true } counts as sent, so a
 * static host that answers a POST with a page is not mistaken for the Worker.
 */
export async function submitMeeting(action: string, request: MeetingRequest, honeypot: string): Promise<SubmitOutcome> {
  const abort = new AbortController();
  const timer = setTimeout(() => abort.abort(), TIMEOUT_MS);
  try {
    const response = await fetch(action, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ ...request, [HONEYPOT_FIELD]: honeypot }),
      signal: abort.signal,
    });
    const body = (await response.json()) as { ok?: unknown; error?: unknown; errors?: unknown } | null;
    if (response.ok && body?.ok === true) return { kind: 'sent' };
    if (response.status === 400 && body?.error === 'invalid' && Array.isArray(body.errors)) {
      const errors = body.errors.filter(isFieldError);
      if (errors.length) return { kind: 'invalid', errors };
    }
  } catch {
    /* no network, a timeout, or an answer that is not JSON */
  } finally {
    clearTimeout(timer);
  }
  return { kind: 'unavailable' };
}

export interface Fallback {
  /** Opens the visitor's mail program with the request already written. */
  mailto: string;
  /** A calendar file for the first proposed time, made here in the browser, for the visitor's own calendar. */
  icsUrl: string;
  icsName: string;
  /** Frees the calendar file. */
  release(): void;
}

/**
 * The two things the page offers instead. Needs no server. `calendarTitle` is the event's title in
 * the calendar file: the visitor keeps that file (an email link cannot carry it), so the page
 * passes a title that names the owner.
 */
export function meetingFallback(request: MeetingRequest, calendarTitle?: string): Fallback {
  const icsUrl = URL.createObjectURL(new Blob([meetingIcs(request, 0, new Date(), calendarTitle)], { type: 'text/calendar' }));
  return { mailto: meetingMailto(request), icsUrl, icsName: icsFilename(0), release: () => URL.revokeObjectURL(icsUrl) };
}
