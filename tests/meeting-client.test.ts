/**
 * The page's side of sending a request (src/client/shared/meeting.ts): which answers count as
 * sent, which as "correct these fields", and that everything else leads to the fallback. The form
 * itself is driven in a real browser; see the report of the headless Chrome runs.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { site } from '../content/site';
import { meetingIcs } from '../shared/ics';
import { CONTACT_EMAIL, HONEYPOT_FIELD, MEETING_TOPICS, meetingMailto, type MeetingRequest } from '../shared/meeting';
import { meetingFallback, submitMeeting } from '../src/client/shared/meeting';

const request: MeetingRequest = {
  name: 'Ada Lovelace',
  email: ['ada', 'example.org'].join('@'),
  topic: String(MEETING_TOPICS[0]),
  lengthMinutes: 30,
  timeZone: 'Europe/Berlin',
  times: ['2026-12-08T16:00:00+01:00', '2026-12-09T17:30:00+01:00'],
};

const answer = (body: unknown, status = 200, type = 'application/json') =>
  new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': type } });

function stubFetch(respond: () => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return respond();
  });
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('submitMeeting', () => {
  it('posts the request as JSON, with the honeypot, and counts { ok: true } as sent', async () => {
    const calls = stubFetch(() => answer({ ok: true }));
    expect(await submitMeeting('/api/meeting', request, '')).toEqual({ kind: 'sent' });
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/meeting');
    expect(calls[0]?.init.method).toBe('POST');
    expect(calls[0]?.init.headers).toEqual({ 'content-type': 'application/json', accept: 'application/json' });
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ ...request, [HONEYPOT_FIELD]: '' });
  });

  it('passes on the fields the server refused', async () => {
    const errors = [{ field: 'times[0]', message: 'Choose a time in the future.' }];
    stubFetch(() => answer({ ok: false, error: 'invalid', errors: [...errors, { nonsense: true }] }, 400));
    expect(await submitMeeting('/api/meeting', request, '')).toEqual({ kind: 'invalid', errors });
  });

  it.each([
    ['503 not_configured', () => answer({ ok: false, error: 'not_configured' }, 503)],
    ['429 rate_limited', () => answer({ ok: false, error: 'rate_limited' }, 429)],
    ['502 send_failed', () => answer({ ok: false, error: 'send_failed' }, 502)],
    ['403 forbidden', () => answer({ ok: false, error: 'forbidden' }, 403)],
    ['a 404 page from a static host', () => answer('<!doctype html><title>Not found</title>', 404, 'text/html')],
    ['a 405 with no body', () => new Response(null, { status: 405 })],
    ['a 200 page from a host that answers every POST', () => answer('<!doctype html><title>Home</title>', 200, 'text/html')],
    ['a 200 that does not say ok', () => answer({ status: 'fine' })],
    ['a 200 that says ok is false', () => answer({ ok: false })],
    ['a 400 with no field errors', () => answer({ ok: false, error: 'invalid', errors: [] }, 400)],
    ['a 400 that is something else', () => answer({ message: 'Bad Request' }, 400)],
    ['JSON null', () => answer('null')],
    ['a network error', () => Promise.reject(new TypeError('Failed to fetch'))],
  ])('falls back on %s', async (_name, respond) => {
    stubFetch(respond);
    expect(await submitMeeting('/api/meeting', request, '')).toEqual({ kind: 'unavailable' });
  });

  it('gives up on an answer that never comes', async () => {
    vi.useFakeTimers();
    try {
      vi.stubGlobal('fetch', (_url: string, init: RequestInit) => new Promise((_resolve, reject) => init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')))));
      const outcome = submitMeeting('/api/meeting', request, '');
      await vi.advanceTimersByTimeAsync(15_000);
      expect(await outcome).toEqual({ kind: 'unavailable' });
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('meetingFallback', () => {
  it('offers a prefilled email to the public address and a calendar file for the first time', async () => {
    const fallback = meetingFallback(request);
    try {
      expect(fallback.mailto).toBe(meetingMailto(request));
      expect(fallback.mailto.startsWith(`mailto:${CONTACT_EMAIL}?`)).toBe(true);
      expect(fallback.icsName).toBe('proposed-time-1.ics');
      expect(fallback.icsUrl).toMatch(/^blob:/);
      const file = await fetch(fallback.icsUrl);
      expect(file.headers.get('content-type')).toBe('text/calendar');
      const text = await file.text();
      const strip = (ics: string) => ics.replace(/DTSTAMP:\d{8}T\d{6}Z/, 'DTSTAMP:');
      expect(strip(text)).toBe(strip(meetingIcs(request, 0)));
      expect(text).toContain(`\r\nSUMMARY:Meeting request: ${request.name}\\, ${request.topic}\r\n`);
      expect(text).toContain('\r\nDTSTART:20261208T150000Z\r\n');
      expect(text).toContain('\r\nSTATUS:TENTATIVE\r\n');
    } finally {
      fallback.release();
    }
  });

  it('titles the calendar file for the visitor, who is the one that keeps it', async () => {
    // An email link cannot carry a file, so the owner never sees this one. Titled as the owner's
    // copy is, it would put an event named after the visitor in the visitor's own calendar.
    const fallback = meetingFallback(request, site.meeting.calendarTitle);
    try {
      const text = await (await fetch(fallback.icsUrl)).text();
      expect(text).toContain(`\r\nSUMMARY:${site.meeting.calendarTitle}\r\n`);
      expect(text).not.toContain(`SUMMARY:Meeting request`);
      expect(site.meeting.calendarTitle).toContain(site.profile.name);
      expect(site.meeting.calendarTitle).not.toMatch(/[,;\\]/);
      const strip = (ics: string) => ics.replace(/DTSTAMP:\d{8}T\d{6}Z/, 'DTSTAMP:').replace(/SUMMARY:[^\r]*/, 'SUMMARY:');
      expect(strip(text)).toBe(strip(meetingIcs(request, 0)));
    } finally {
      fallback.release();
    }
  });
});
