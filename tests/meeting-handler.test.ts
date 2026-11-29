/**
 * POST /api/meeting (worker/meeting.ts) against a fake environment: a spy for the send_email
 * binding and a fake rate limiter. No wrangler, no network, no mail.
 *
 * No address is written out in this file (the content lint reads tests too): each is joined from
 * its halves.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { site } from '../content/site';
import { CONTACT_EMAIL, HONEYPOT_FIELD, MEETING_TOPICS, meetingMailto, meetingSubject, meetingText, OWNER_TIME_ZONE, type MeetingRequest } from '../shared/meeting';
import { utcStamp } from '../shared/ics';
import { parseInstant, wallTimeToIso } from '../shared/time';
import { RESULT_SLOT } from '../src/render/contact';
import { handleMeeting, MAX_BODY_BYTES, PAGE_HEADERS, rateLimitKey, submitMeetingRequest, type AppEnv, type OutgoingMail } from '../worker/meeting';

const at = (local: string, domain: string) => [local, domain].join('@');
const OWNER = at('private.inbox', 'example.net');
const VISITOR = at('ada', 'example.org');
const DAY = 86_400_000;
const HOST = 'https://geraltheart.com';
const ADDRESS = '203.0.113.7';

/** A whole number of minutes, a few days from now: the handler measures against the real clock. */
const inDays = (days: number) => new Date(Math.floor((Date.now() + days * DAY) / 60_000) * 60_000).toISOString();
/** A calendar date a few days from now, as the date field of the form gives it. */
const dateInDays = (days: number) => new Date(Date.now() + days * DAY).toISOString().slice(0, 10);

const body = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  name: 'Ada Lovelace',
  email: VISITOR,
  topic: MEETING_TOPICS[0],
  lengthMinutes: 30,
  timeZone: 'Europe/Berlin',
  times: [inDays(3), inDays(4)],
  note: 'Looking forward to it.',
  ...over,
});

interface Fake {
  env: AppEnv;
  sent: OutgoingMail[];
  /** The keys the per-caller limiter was asked about. */
  limited: string[];
  /** The keys the limiter that all callers share was asked about. */
  limitedAll: string[];
}

type Limiter = 'allow' | 'deny' | 'throw' | 'none';

function fake(options: { inbox?: string | null; email?: boolean; limiter?: Limiter; ceiling?: Limiter; sendError?: Error; page?: string | null } = {}): Fake {
  const sent: OutgoingMail[] = [];
  const limited: string[] = [];
  const limitedAll: string[] = [];
  const env: AppEnv = {};
  if (options.inbox !== null) env.OWNER_INBOX = options.inbox ?? OWNER;
  if (options.email !== false) {
    env.EMAIL = {
      send: async (message) => {
        sent.push(message);
        if (options.sendError) throw options.sendError;
        return { messageId: 'fake' };
      },
    };
  }
  if (options.limiter !== 'none') {
    env.RL_MEETING = {
      limit: async ({ key }) => {
        limited.push(key);
        if (options.limiter === 'throw') throw new Error('limiter down');
        return { success: options.limiter !== 'deny' };
      },
    };
  }
  if (options.ceiling !== 'none') {
    env.RL_MEETING_ALL = {
      limit: async ({ key }) => {
        limitedAll.push(key);
        if (options.ceiling === 'throw') throw new Error('limiter down');
        return { success: options.ceiling !== 'deny' };
      },
    };
  }
  if (options.page !== undefined && options.page !== null) {
    const page = options.page;
    env.ASSETS = { fetch: async () => new Response(page, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' } }) };
  }
  return { env, sent, limited, limitedAll };
}

function post(payload: unknown, headers: Record<string, string> = {}, url = `${HOST}/api/meeting`): Request {
  const isForm = payload instanceof URLSearchParams;
  return new Request(url, {
    method: 'POST',
    headers: {
      'content-type': isForm ? 'application/x-www-form-urlencoded' : 'application/json',
      'cf-connecting-ip': ADDRESS,
      ...headers,
    },
    body: isForm ? payload.toString() : typeof payload === 'string' ? payload : JSON.stringify(payload),
  });
}

const formFields = (over: Record<string, string> = {}) =>
  new URLSearchParams({
    name: 'Ada Lovelace',
    email: VISITOR,
    topic: String(MEETING_TOPICS[1]),
    length: '45',
    timezone: 'Europe/Berlin',
    date1: dateInDays(5),
    time1: '09:00',
    date2: '',
    time2: '',
    date3: dateInDays(6),
    time3: '16:30',
    note: '',
    [HONEYPOT_FIELD]: '',
    ...over,
  });

const BROWSER = { accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8', origin: HOST, 'sec-fetch-site': 'same-origin' };
const decode = (bytes: Uint8Array) => new TextDecoder('utf-8', { fatal: true }).decode(bytes);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('a valid request', () => {
  it('sends exactly one email: to the owner, from the public address, replies to the visitor', async () => {
    const { env, sent, limited } = fake();
    const input = body();
    const response = await handleMeeting(post(input, { origin: HOST }), env);

    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ ok: true });

    expect(sent).toHaveLength(1);
    const mail = sent[0] as OutgoingMail;
    expect(mail.to).toBe(OWNER);
    expect(mail.from).toEqual({ email: CONTACT_EMAIL, name: 'Meeting request' });
    expect(mail.replyTo).toBe(VISITOR);
    expect(Object.keys(mail).sort()).toEqual(['attachments', 'from', 'headers', 'replyTo', 'subject', 'text', 'to']);
    expect(mail.headers).toEqual({ 'X-Meeting-Source': 'form' });
    expect(limited).toEqual([ADDRESS]);

    const request = input as unknown as MeetingRequest;
    expect(mail.subject).toBe(meetingSubject(request));
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(mail.text.startsWith(meetingText(request))).toBe(true);
    expect(mail.text).toContain(`Email: ${VISITOR}`);
    expect(mail.text).toContain('Looking forward to it.');
    // Each time in the owner's zone and in the visitor's.
    const zones = mail.text.split('\n').filter((line) => /\((America\/Chicago|Europe\/Berlin)\)$/.test(line));
    expect(zones.map((line) => line.slice(line.lastIndexOf('(')))).toEqual([`(${OWNER_TIME_ZONE})`, '(Europe/Berlin)', `(${OWNER_TIME_ZONE})`, '(Europe/Berlin)']);
    expect(mail.text).toContain('Received through the form on the site.');
    expect(mail.text).not.toContain(OWNER);
  });

  it('attaches one tentative calendar file per proposed time, as bytes', async () => {
    const { env, sent } = fake();
    const input = body({ times: [inDays(3), inDays(4), inDays(5)] });
    await handleMeeting(post(input), env);
    const { attachments } = sent[0] as OutgoingMail;

    expect(attachments.map((a) => a.filename)).toEqual(['proposed-time-1.ics', 'proposed-time-2.ics', 'proposed-time-3.ics']);
    (input.times as string[]).forEach((time, i) => {
      const a = attachments[i] as OutgoingMail['attachments'][number];
      expect(a.type).toBe('text/calendar');
      expect(a.disposition).toBe('attachment');
      expect(a.content).toBeInstanceOf(Uint8Array);
      const ics = decode(a.content);
      const start = parseInstant(time) as number;
      expect(ics).toContain(`\r\nDTSTART:${utcStamp(start)}\r\n`);
      expect(ics).toContain(`\r\nDTEND:${utcStamp(start + 30 * 60_000)}\r\n`);
      expect(ics).toContain('\r\nSTATUS:TENTATIVE\r\n');
      expect(ics).not.toMatch(/METHOD|ORGANIZER|ATTENDEE/);
      expect(ics.startsWith('BEGIN:VCALENDAR\r\n') && ics.endsWith('END:VCALENDAR\r\n')).toBe(true);
    });
  });

  it('says which way the request came in', async () => {
    const api = fake();
    await handleMeeting(post(body()), api.env);
    expect(api.sent[0]?.headers).toEqual({ 'X-Meeting-Source': 'api' });
    expect(api.sent[0]?.text).toContain('Received through POST /api/meeting.');

    const mcp = fake();
    expect(await submitMeetingRequest(body(), mcp.env, { source: 'mcp', clientKey: 'k1' })).toEqual({ ok: true });
    expect(mcp.sent).toHaveLength(1);
    expect(mcp.sent[0]?.headers).toEqual({ 'X-Meeting-Source': 'mcp' });
    expect(mcp.limited).toEqual(['k1']);
  });

  it('leaves the note out of the mail when there is none', async () => {
    const { env, sent } = fake();
    await handleMeeting(post(body({ note: '' })), env);
    expect(sent[0]?.text).not.toContain('Note:');
  });
});

describe('the honeypot', () => {
  it('answers a filled honeypot as if it had worked, and sends nothing', async () => {
    for (const payload of [body({ [HONEYPOT_FIELD]: 'https://spam.example' }), formFields({ [HONEYPOT_FIELD]: 'x' })]) {
      const { env, sent, limited } = fake();
      const response = await handleMeeting(post(payload), env);
      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ ok: true });
      expect(sent).toEqual([]);
      expect(limited).toEqual([]);
    }
  });

  it('answers it the same way when the rest is not even valid, or nothing is configured', async () => {
    const { env, sent } = fake({ inbox: null });
    const response = await handleMeeting(post({ [HONEYPOT_FIELD]: 'x' }), env);
    expect(response.status).toBe(200);
    expect(sent).toEqual([]);
  });

  it('gives a browser the same page a real request gets', async () => {
    const real = fake();
    const trap = fake();
    const a = await handleMeeting(post(formFields(), BROWSER), real.env);
    const b = await handleMeeting(post(formFields({ [HONEYPOT_FIELD]: 'x' }), BROWSER), trap.env);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(await b.text()).toBe(await a.text());
    expect(real.sent).toHaveLength(1);
    expect(trap.sent).toEqual([]);
  });

  it('ignores an empty or blank honeypot', async () => {
    const { env, sent } = fake();
    await handleMeeting(post(body({ [HONEYPOT_FIELD]: '  ' })), env);
    expect(sent).toHaveLength(1);
  });
});

describe('a request that is not valid', () => {
  it('answers 400 with the fields at fault, and sends nothing', async () => {
    const { env, sent, limited } = fake();
    const response = await handleMeeting(post(body({ name: '', email: 'not-an-address', times: ['2020-01-01T00:00:00Z'] })), env);
    expect(response.status).toBe(400);
    const answer = (await response.json()) as { ok: boolean; error: string; errors: { field: string; message: string }[]; status?: number };
    expect(answer.ok).toBe(false);
    expect(answer.error).toBe('invalid');
    expect(answer.status).toBeUndefined();
    expect(answer.errors.map((e) => e.field)).toEqual(['name', 'email', 'times[0]']);
    for (const e of answer.errors) expect(e.message.length).toBeGreaterThan(5);
    expect(sent).toEqual([]);
    // A refused request does not use up the visitor's allowance.
    expect(limited).toEqual([]);
  });

  it('answers 400 for a body that is not JSON', async () => {
    const { env, sent } = fake();
    const response = await handleMeeting(post('{"name": '), env);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ ok: false, error: 'invalid', errors: [{ field: 'request', message: 'The body is not valid JSON.' }] });
    expect(sent).toEqual([]);
  });

  it('refuses half a surrogate pair before anything is sent, with 400 and never a crash', async () => {
    // encodeURIComponent throws on such a string. The mail used to go out first and the request
    // then failed with a 500, which invites the caller to send it again.
    const lone = [String.fromCharCode(0xd800), String.fromCharCode(0xdfff)];
    for (const half of lone) {
      for (const [field, value] of [
        ['name', `Ada ${half} Lovelace`],
        ['note', `See you ${half} then`],
        ['timeZone', `Europe/Berlin${half}`],
      ] as const) {
        for (const headers of [{}, { origin: HOST, 'sec-fetch-site': 'same-origin' }] as Record<string, string>[]) {
          const { env, sent, limited } = fake();
          const response = await handleMeeting(post(body({ [field]: value }), headers), env);
          expect(response.status, field).toBe(400);
          const answer = (await response.json()) as { errors: { field: string }[] };
          expect(answer.errors.map((e) => e.field)).toEqual([field]);
          expect(sent).toEqual([]);
          expect(limited).toEqual([]);
        }
      }
    }
    // A complete pair is an ordinary character.
    const { env, sent } = fake();
    const response = await handleMeeting(post(body({ name: `Ada ${String.fromCodePoint(0x1d4d0)}`, note: String.fromCodePoint(0x1d4d1) })), env);
    expect(response.status).toBe(200);
    expect(sent).toHaveLength(1);
  });

  it('refuses invisible formatting characters in a name, which would disguise the subject line', async () => {
    const hidden = [0x202e, 0x202c, 0x2066, 0x2069, 0x200e, 0x200f, 0x200b, 0xfeff, 0x00ad, 0x2060, 0x061c];
    for (const code of hidden) {
      const { env, sent } = fake();
      const response = await handleMeeting(post(body({ name: `Ada${String.fromCodePoint(code)}Lovelace` })), env);
      expect(response.status, code.toString(16)).toBe(400);
      expect(((await response.json()) as { errors: { field: string }[] }).errors.map((e) => e.field)).toEqual(['name']);
      expect(sent).toEqual([]);
    }
    // The zero-width non-joiner and joiner are part of how some names are written.
    for (const code of [0x200c, 0x200d]) {
      const { env, sent } = fake();
      const name = `\u0645\u06cc${String.fromCodePoint(code)}\u0646\u0627`;
      const response = await handleMeeting(post(body({ name })), env);
      expect(response.status, code.toString(16)).toBe(200);
      expect(sent[0]?.subject).toContain(name);
    }
  });

  it('refuses every attempt to put a line break in a header', async () => {
    const injected = `\r\nBcc: ${at('eve', 'example.org')}`;
    const attempts: [string, Record<string, unknown>][] = [
      ['name', { name: `Ada${injected}` }],
      ['name', { name: 'Ada\nSubject: other' }],
      ['name', { name: 'Ada\r' }],
      ['email', { email: `${VISITOR}${injected}` }],
      ['email', { email: `${VISITOR}\n` }],
      ['email', { email: `${VISITOR}, ${at('eve', 'example.org')}` }],
      ['email', { email: `Eve <${at('eve', 'example.org')}>` }],
      ['topic', { topic: `${MEETING_TOPICS[0]}${injected}` }],
      ['timeZone', { timeZone: `Europe/Berlin${injected}` }],
      ['times[0]', { times: [`${inDays(3)}${injected}`] }],
    ];
    for (const [field, over] of attempts) {
      const { env, sent } = fake();
      const response = await handleMeeting(post(body(over)), env);
      expect(response.status, field).toBe(400);
      const answer = (await response.json()) as { errors: { field: string }[] };
      expect(answer.errors.map((e) => e.field), field).toEqual([field]);
      expect(sent, field).toEqual([]);
    }
    // The same through the form's own fields.
    const { env, sent } = fake();
    const response = await handleMeeting(post(formFields({ name: `Ada${injected}` })), env);
    expect(response.status).toBe(400);
    expect(sent).toEqual([]);
  });

  it('keeps a multi-line note in the body, never in a header', async () => {
    const { env, sent } = fake();
    const note = `First line\r\nBcc: ${at('eve', 'example.org')}\nSubject: other`;
    const response = await handleMeeting(post(body({ note })), env);
    expect(response.status).toBe(200);
    const mail = sent[0] as OutgoingMail;
    expect(mail.subject).not.toMatch(/[\r\n]/);
    expect(JSON.stringify([mail.to, mail.from, mail.replyTo, mail.headers])).not.toContain('Bcc');
    expect(mail.text).toContain('First line\nBcc: ');
  });
});

describe('when it cannot send', () => {
  it('answers 503 not_configured without the secret, and does not throw', async () => {
    for (const options of [{ inbox: null }, { inbox: '' }, { inbox: '   ' }, { email: false }] as const) {
      const { env, sent, limited } = fake(options);
      const response = await handleMeeting(post(body()), env);
      expect(response.status).toBe(503);
      expect(await response.json()).toEqual({ ok: false, error: 'not_configured' });
      expect(sent).toEqual([]);
      expect(limited).toEqual([]);
    }
    expect(await submitMeetingRequest(body(), {}, { source: 'mcp', clientKey: null })).toEqual({ ok: false, status: 503, error: 'not_configured' });
  });

  it('still says what is wrong with a request when nothing is configured', async () => {
    const response = await handleMeeting(post(body({ name: '' })), {});
    expect(response.status).toBe(400);
  });

  it('answers 429 when the rate limiter says no', async () => {
    const { env, sent, limited } = fake({ limiter: 'deny' });
    const response = await handleMeeting(post(body()), env);
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('60');
    expect(await response.json()).toEqual({ ok: false, error: 'rate_limited' });
    expect(sent).toEqual([]);
    expect(limited).toEqual([ADDRESS]);
  });

  it('limits by client address, with one shared bucket when the address is unknown', async () => {
    const { env, limited } = fake();
    await handleMeeting(post(body(), { 'cf-connecting-ip': '198.51.100.9' }), env);
    const anonymous = post(body());
    anonymous.headers.delete('cf-connecting-ip');
    await handleMeeting(anonymous, env);
    expect(limited).toEqual(['198.51.100.9', 'unknown']);
  });

  it('counts every address of one IPv6 /64 as the same caller', async () => {
    const { env, limited } = fake();
    const network = '2001:db8:aaaa:bbbb';
    for (const host of [':1:2:3:4', '::1', ':ffff:ffff:ffff:ffff', ':0:0:0:9', ':a::']) {
      await handleMeeting(post(body(), { 'cf-connecting-ip': `${network}${host}` }), env);
    }
    await handleMeeting(post(body(), { 'cf-connecting-ip': '2001:db8:aaaa:bbbc::1' }), env);
    expect(limited).toEqual([...Array<string>(5).fill(`${network}::/64`), '2001:db8:aaaa:bbbc::/64']);
  });

  it('reduces an address to the key it is counted under', () => {
    const cases: [string | null, string][] = [
      [null, 'unknown'],
      ['', 'unknown'],
      ['203.0.113.7', '203.0.113.7'],
      ['2001:db8:aaaa:bbbb:1:2:3:4', '2001:db8:aaaa:bbbb::/64'],
      ['2001:DB8:AAAA:BBBB::', '2001:db8:aaaa:bbbb::/64'],
      ['2001:0db8:00aa:000b:0:0:0:1', '2001:db8:aa:b::/64'],
      ['2001:db8::1', '2001:db8:0:0::/64'],
      ['::1', '0:0:0:0::/64'],
      ['fe80::1:2:3:4', 'fe80:0:0:0::/64'],
      // An IPv4 address inside an IPv6 one is that IPv4 caller, however it is written.
      ['::ffff:203.0.113.7', '203.0.113.7'],
      ['::ffff:cb00:7107', '203.0.113.7'],
      ['0:0:0:0:0:ffff:203.0.113.7', '203.0.113.7'],
      ['64:ff9b::203.0.113.7', '64:ff9b:0:0::/64'],
      // Not an address: used whole, so that it still limits whoever sends it.
      ['2001:db8:::1', '2001:db8:::1'],
      ['1:2:3:4:5:6:7:8:9', '1:2:3:4:5:6:7:8:9'],
      ['2001:db8::zz', '2001:db8::zz'],
      ['::ffff:300.1.1.1', '::ffff:300.1.1.1'],
    ];
    for (const [address, key] of cases) expect(rateLimitKey(address), String(address)).toBe(key);
  });

  it('answers 429 when all callers together have sent too many, whoever asks', async () => {
    const { env, sent, limited, limitedAll } = fake({ ceiling: 'deny' });
    const response = await handleMeeting(post(body()), env);
    expect(response.status).toBe(429);
    expect(response.headers.get('retry-after')).toBe('60');
    expect(await response.json()).toEqual({ ok: false, error: 'rate_limited' });
    expect(sent).toEqual([]);
    expect(limited).toEqual([ADDRESS]);
    expect(limitedAll).toEqual(['all']);

    // The tool of /mcp goes through the same two limits.
    const viaMcp = fake({ ceiling: 'deny' });
    expect(await submitMeetingRequest(body(), viaMcp.env, { source: 'mcp', clientKey: ADDRESS })).toMatchObject({ ok: false, status: 429, error: 'rate_limited' });
    expect(viaMcp.limitedAll).toEqual(['all']);
  });

  it('asks the shared limit only for a request the caller\u2019s own limit let through', async () => {
    // Asked first, one refused caller would use up the ceiling for everybody else.
    const refused = fake({ limiter: 'deny' });
    await handleMeeting(post(body()), refused.env);
    expect(refused.limitedAll).toEqual([]);

    const allowed = fake();
    await handleMeeting(post(body(), { 'cf-connecting-ip': '198.51.100.9' }), allowed.env);
    await handleMeeting(post(body(), { 'cf-connecting-ip': '2001:db8::5' }), allowed.env);
    expect(allowed.limitedAll).toEqual(['all', 'all']);
    expect(allowed.sent).toHaveLength(2);

    // Nothing is counted for a request that is refused before it could be sent.
    const invalid = fake();
    await handleMeeting(post(body({ name: '' })), invalid.env);
    expect([invalid.limited, invalid.limitedAll]).toEqual([[], []]);
  });

  it('sends without a limiter binding, and when a limiter itself fails', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const cases: [Limiter, Limiter][] = [
      ['none', 'none'],
      ['throw', 'allow'],
      ['allow', 'throw'],
      ['none', 'allow'],
    ];
    for (const [limiter, ceiling] of cases) {
      const { env, sent } = fake({ limiter, ceiling });
      const response = await handleMeeting(post(body()), env);
      expect(response.status, `${limiter}/${ceiling}`).toBe(200);
      expect(sent, `${limiter}/${ceiling}`).toHaveLength(1);
    }
    expect(error).toHaveBeenCalledTimes(2);
    // A caller's own limit that fails does not excuse it from the shared one.
    const { env, sent } = fake({ limiter: 'throw', ceiling: 'deny' });
    expect((await handleMeeting(post(body()), env)).status).toBe(429);
    expect(sent).toEqual([]);
  });

  it('answers 502 send_failed when the binding throws, and logs only the error code', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const failure = Object.assign(new Error(`recipient ${OWNER} is not a verified destination address`), { code: 'E_RECIPIENT_PLAN_RESTRICTED' });
    const { env, sent } = fake({ sendError: failure });
    const response = await handleMeeting(post(body()), env);
    expect(response.status).toBe(502);
    expect(await response.clone().json()).toEqual({ ok: false, error: 'send_failed' });
    expect(sent).toHaveLength(1);
    expect(error).toHaveBeenCalledWith('meeting: send failed', 'E_RECIPIENT_PLAN_RESTRICTED');
    expect(JSON.stringify(error.mock.calls)).not.toContain(OWNER);

    const plain = fake({ sendError: new TypeError(`bad recipient ${OWNER}`) });
    await handleMeeting(post(body()), plain.env);
    expect(error).toHaveBeenLastCalledWith('meeting: send failed', 'TypeError');
    expect(JSON.stringify(error.mock.calls)).not.toContain(OWNER);
  });
});

describe('where a request may come from', () => {
  it('refuses a browser on another origin', async () => {
    const refused: Record<string, string>[] = [
      { origin: 'https://evil.example' },
      { origin: 'https://www.geraltheart.com' },
      { origin: 'http://geraltheart.com' },
      { origin: 'null' },
      { origin: HOST, 'sec-fetch-site': 'cross-site' },
      { 'sec-fetch-site': 'cross-site' },
      { 'sec-fetch-site': 'same-site' },
      { origin: 'null', 'sec-fetch-site': 'cross-site' },
      { origin: 'null', 'sec-fetch-site': 'same-site' },
      { origin: 'https://evil.example', 'sec-fetch-site': 'same-origin' },
      { origin: 'https://evil.example', 'sec-fetch-site': 'none' },
    ];
    for (const headers of refused) {
      for (const payload of [body(), formFields()]) {
        const { env, sent, limited } = fake();
        const response = await handleMeeting(post(payload, headers), env);
        expect(response.status, JSON.stringify(headers)).toBe(403);
        expect(await response.json()).toEqual({ ok: false, error: 'forbidden' });
        expect(response.headers.get('access-control-allow-origin')).toBeNull();
        expect(sent).toEqual([]);
        expect(limited).toEqual([]);
      }
    }
  });

  it('accepts the page itself on whatever host serves it, with no host written in the code', async () => {
    for (const origin of [HOST, 'https://geraltheart-com.example-account.workers.dev', 'http://localhost:8799', 'http://127.0.0.1:8799']) {
      const { env, sent } = fake();
      const response = await handleMeeting(post(body(), { origin, 'sec-fetch-site': 'same-origin' }, `${origin}/api/meeting`), env);
      expect(response.status, origin).toBe(200);
      expect(sent, origin).toHaveLength(1);
    }
  });

  it('accepts the browser\u2019s own form post when a referrer policy has blanked its Origin', async () => {
    // With "Referrer-Policy: no-referrer" in force Chrome posts the form with "Origin: null".
    // Sec-Fetch-Site, which a page cannot set, still says where the post comes from.
    for (const fetchSite of ['same-origin', 'none']) {
      for (const payload of [body(), formFields()]) {
        const { env, sent } = fake();
        const response = await handleMeeting(post(payload, { origin: 'null', 'sec-fetch-site': fetchSite }), env);
        expect(response.status, fetchSite).toBe(200);
        expect(sent, fetchSite).toHaveLength(1);
      }
    }
  });

  it('accepts a program that sends no Origin at all', async () => {
    const { env, sent } = fake();
    const response = await handleMeeting(post(body()), env);
    expect(response.status).toBe(200);
    expect(sent).toHaveLength(1);
  });

  it('answers only POST, only JSON or a form, and only a small body', async () => {
    const { env, sent } = fake();
    for (const method of ['GET', 'HEAD', 'PUT', 'DELETE', 'OPTIONS']) {
      const response = await handleMeeting(new Request(`${HOST}/api/meeting`, { method }), env);
      expect(response.status, method).toBe(405);
      expect(response.headers.get('allow')).toBe('POST');
    }
    const text = await handleMeeting(new Request(`${HOST}/api/meeting`, { method: 'POST', body: JSON.stringify(body()) }), env);
    expect(text.status).toBe(415);
    const multipart = await handleMeeting(post(JSON.stringify(body()), { 'content-type': 'multipart/form-data; boundary=x' }), env);
    expect(multipart.status).toBe(415);

    const big = await handleMeeting(post(body({ note: 'x'.repeat(MAX_BODY_BYTES) })), env);
    expect(big.status).toBe(413);
    expect(await big.json()).toEqual({ ok: false, error: 'too_large' });
    // A body that is larger than its Content-Length claims is still counted as it is read.
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (let i = 0; i < 5; i++) controller.enqueue(new Uint8Array(MAX_BODY_BYTES / 4).fill(32));
        controller.close();
      },
    });
    const streamed = await handleMeeting(
      new Request(`${HOST}/api/meeting`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: stream, duplex: 'half' } as RequestInit),
      env,
    );
    expect(streamed.status).toBe(413);
    expect(sent).toEqual([]);
  });

  it('accepts a content type with a charset', async () => {
    const { env, sent } = fake();
    const response = await handleMeeting(post(body(), { 'content-type': 'Application/JSON; charset=utf-8' }), env);
    expect(response.status).toBe(200);
    expect(sent).toHaveLength(1);
  });
});

describe('a posted form (application/x-www-form-urlencoded)', () => {
  it('reads the page\u2019s own fields and sends the same mail', async () => {
    const { env, sent } = fake();
    const fields = formFields({ note: 'From the form' });
    const response = await handleMeeting(post(fields), env);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(await response.json()).toEqual({ ok: true });

    expect(sent).toHaveLength(1);
    const mail = sent[0] as OutgoingMail;
    expect(mail.to).toBe(OWNER);
    expect(mail.replyTo).toBe(VISITOR);
    expect(mail.headers).toEqual({ 'X-Meeting-Source': 'form' });
    expect(mail.subject).toBe(`Meeting request: Ada Lovelace, ${MEETING_TOPICS[1]}`);
    expect(mail.text).toContain('Length: 45 minutes');
    expect(mail.text).toContain('From the form');

    // Rows 1 and 3 were filled: two attachments, at 09:00 and 16:30 on Berlin's clock.
    const expected = [wallTimeToIso(dateInDays(5), '09:00', 'Europe/Berlin'), wallTimeToIso(dateInDays(6), '16:30', 'Europe/Berlin')].map((iso) => parseInstant(iso ?? '') as number);
    expect(mail.attachments).toHaveLength(2);
    mail.attachments.forEach((a, i) => {
      expect(decode(a.content)).toContain(`\r\nDTSTART:${utcStamp(expected[i] as number)}\r\n`);
      expect(decode(a.content)).toContain(`\r\nDTEND:${utcStamp((expected[i] as number) + 45 * 60_000)}\r\n`);
    });
  });

  it('reads the times in the owner\u2019s zone when the form names none, as it does with scripts off', async () => {
    const { env, sent } = fake();
    const response = await handleMeeting(post(formFields({ timezone: '', date3: '', time3: '' })), env);
    expect(response.status).toBe(200);
    const mail = sent[0] as OutgoingMail;
    const start = parseInstant(wallTimeToIso(dateInDays(5), '09:00', OWNER_TIME_ZONE) ?? '') as number;
    expect(mail.attachments).toHaveLength(1);
    expect(decode((mail.attachments[0] as OutgoingMail['attachments'][number]).content)).toContain(`\r\nDTSTART:${utcStamp(start)}\r\n`);
    // One zone, so each time is listed once.
    expect(mail.text.split('\n').filter((line) => line.endsWith(`(${OWNER_TIME_ZONE})`))).toHaveLength(1);
    expect(mail.text).toMatch(/1\. .*9:00 AM C[SD]T \(America\/Chicago\)/);
  });

  it('names what is wrong by form field', async () => {
    const { env, sent } = fake();
    const response = await handleMeeting(post(formFields({ email: 'nope', time1: '', date3: '2020-01-01' })), env);
    expect(response.status).toBe(400);
    const answer = (await response.json()) as { error: string; errors: { field: string }[] };
    expect(answer.error).toBe('invalid');
    expect(answer.errors.map((e) => e.field).sort()).toEqual(['date3', 'email', 'time1']);
    expect(sent).toEqual([]);
  });

  it('also takes the fields of a MeetingRequest, with "times" once per time', async () => {
    const { env, sent } = fake();
    const fields = new URLSearchParams({ name: 'Ada Lovelace', email: VISITOR, topic: String(MEETING_TOPICS[0]), lengthMinutes: '15', timeZone: 'UTC' });
    const times = [inDays(2), inDays(3)];
    for (const time of times) fields.append('times', time);
    const response = await handleMeeting(post(fields), env);
    expect(response.status).toBe(200);
    const mail = sent[0] as OutgoingMail;
    expect(mail.headers).toEqual({ 'X-Meeting-Source': 'api' });
    expect(mail.attachments).toHaveLength(2);
    expect(decode((mail.attachments[1] as OutgoingMail['attachments'][number]).content)).toContain(`DTSTART:${utcStamp(parseInstant(times[1] as string) as number)}`);

    const bad = await handleMeeting(post(new URLSearchParams({ name: 'Ada', times: 'noon' })), env);
    expect(bad.status).toBe(400);
    expect(((await bad.json()) as { errors: { field: string }[] }).errors.map((e) => e.field)).toEqual(['email', 'topic', 'lengthMinutes', 'timeZone', 'times[0]']);
  });
});

describe('a form posted by the browser itself (scripts off)', () => {
  const PAGE = `<!doctype html><html><head><title>Contact</title><link rel="stylesheet" href="/assets/site.css"></head><body><main>\n${RESULT_SLOT}\n<form id="request"></form></main></body></html>`;

  it('answers with the contact page, the outcome where the form was', async () => {
    const { env, sent } = fake({ page: PAGE });
    const asked: string[] = [];
    const assets = env.ASSETS as NonNullable<AppEnv['ASSETS']>;
    env.ASSETS = { fetch: async (input) => (asked.push(input), assets.fetch(input)) };

    const response = await handleMeeting(post(formFields(), BROWSER), env);
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(asked).toEqual([`${HOST}${site.pages.contact.path}`]);
    const html = await response.text();
    expect(html).not.toContain(RESULT_SLOT);
    expect(html).toContain('<link rel="stylesheet" href="/assets/site.css">');
    expect(html).toContain(`<div class="result" id="result" role="status">`);
    expect(html).toContain(`<p class="result__head">${site.meeting.sent}</p>`);
    // The block comes immediately before the form, which the stylesheet then hides.
    expect(html).toMatch(/<\/div>\n<form id="request">/);
    expect(sent).toHaveLength(1);
  });

  it('lists what to correct, with the label of each field, and answers 400', async () => {
    const { env, sent } = fake({ page: PAGE });
    const response = await handleMeeting(post(formFields({ name: '', date1: '2020-01-01', time3: '' }), BROWSER), env);
    expect(response.status).toBe(400);
    const html = await response.text();
    expect(html).toContain(`<p class="result__head">${site.meeting.notSent}</p>`);
    expect(html).toContain(`<li>${site.meeting.name}: Enter your name.</li>`);
    expect(html).toContain(`<li>${site.meeting.dateLabels[0]}: Choose a time in the future.</li>`);
    expect(html).toContain(`<li>${site.meeting.startLabel}, ${site.meeting.timeSuffixes[2]}: Choose a start time.</li>`);
    expect(html).toContain(site.meeting.goBack);
    expect(sent).toEqual([]);
  });

  it('offers the request as a prefilled email when it cannot be sent', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const cases: [Parameters<typeof fake>[0], number][] = [
      [{ inbox: null }, 503],
      [{ limiter: 'deny' }, 429],
      [{ sendError: new Error(`cannot reach ${OWNER}`) }, 502],
    ];
    for (const [options, status] of cases) {
      const { env } = fake({ ...options, page: PAGE });
      const fields = formFields({ name: 'Ada <b>"Lovelace"</b> & co', date3: '', time3: '', note: 'a&b <script>alert(1)</script>' });
      const response = await handleMeeting(post(fields, BROWSER), env);
      expect(response.status).toBe(status);
      const html = await response.text();
      expect(html).toContain(`<p class="result__head">${site.meeting.unavailable}</p>`);
      const href = /<a href="(mailto:[^"]*)">/.exec(html)?.[1] ?? '';
      const iso = wallTimeToIso(dateInDays(5), '09:00', 'Europe/Berlin') as string;
      const expected = meetingMailto({ name: 'Ada <b>"Lovelace"</b> & co', email: VISITOR, topic: String(MEETING_TOPICS[1]), lengthMinutes: 45, timeZone: 'Europe/Berlin', times: [iso], note: 'a&b <script>alert(1)</script>' });
      expect(href.replace(/&amp;/g, '&')).toBe(expected);
      expect(href.startsWith(`mailto:${CONTACT_EMAIL}?subject=`)).toBe(true);
      // Nothing the visitor typed reaches the page as markup.
      expect(html).not.toContain('<script>');
      expect(html).not.toContain('<b>');
      expect(html).not.toContain(OWNER);
    }
  });

  it('answers with a bare page when there are no static files to borrow from', async () => {
    const broken: AppEnv['ASSETS'][] = [
      undefined,
      { fetch: async () => new Response('not found', { status: 404 }) },
      { fetch: async () => new Response('<html>no slot here</html>') },
      { fetch: async () => Promise.reject(new Error('assets down')) },
    ];
    for (const assets of broken) {
      const { env, sent } = fake();
      if (assets) env.ASSETS = assets;
      const response = await handleMeeting(post(formFields(), BROWSER), env);
      expect(response.status).toBe(200);
      expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
      const html = await response.text();
      expect(html.startsWith('<!doctype html>')).toBe(true);
      expect(html).toContain(`<title>${site.pages.contact.title}</title>`);
      expect(html).toContain(`<p class="result__head">${site.meeting.sent}</p>`);
      expect(html).toContain(`<a href="${site.pages.contact.path}">${site.meeting.again}</a>`);
      expect(sent).toHaveLength(1);
    }
  });

  it('answers a refusal with a page too, never with raw JSON', async () => {
    const refusals: [string, Request, number][] = [
      ['another origin', post(formFields(), { ...BROWSER, origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' }), 403],
      ['too large', post(formFields({ note: 'x'.repeat(MAX_BODY_BYTES) }), BROWSER), 413],
    ];
    for (const [what, request, status] of refusals) {
      const { env, sent } = fake({ page: PAGE });
      const response = await handleMeeting(request, env);
      expect(response.status, what).toBe(status);
      expect(response.headers.get('content-type'), what).toBe('text/html; charset=utf-8');
      const html = await response.text();
      expect(html).toContain(`<p class="result__head">${site.meeting.unavailable}</p>`);
      expect(html).toContain(`<a href="mailto:${CONTACT_EMAIL}">${site.meeting.byEmail}</a>`);
      expect(html).toContain('<link rel="stylesheet" href="/assets/site.css">');
      expect(sent).toEqual([]);
    }
  });

  it('gives every page it returns the security headers, which _headers cannot add for a Worker', async () => {
    const pages: [Parameters<typeof fake>[0], Request][] = [
      [{ page: PAGE }, post(formFields(), BROWSER)],
      [{}, post(formFields(), BROWSER)],
      [{ page: PAGE }, post(formFields({ name: '' }), BROWSER)],
      [{ page: PAGE, inbox: null }, post(formFields(), BROWSER)],
      [{ page: PAGE }, post(formFields(), { ...BROWSER, 'sec-fetch-site': 'cross-site' })],
    ];
    for (const [options, request] of pages) {
      const response = await handleMeeting(request, fake(options).env);
      expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
      for (const [name, value] of Object.entries(PAGE_HEADERS)) expect(response.headers.get(name), name).toBe(value);
      expect(response.headers.get('referrer-policy')).not.toBe('no-referrer');
    }
  });

  it('answers a program that posts a form with JSON, not a page', async () => {
    const { env } = fake({ page: PAGE });
    for (const accept of ['*/*', 'application/json', undefined]) {
      const response = await handleMeeting(post(formFields(), accept ? { accept } : {}), env);
      expect(response.headers.get('content-type'), String(accept)).toBe('application/json; charset=utf-8');
    }
  });
});

describe('the owner\u2019s address', () => {
  it('never appears in any response, whatever happens', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const leaky = Object.assign(new Error(`E_RECIPIENT_NOT_ALLOWED: ${OWNER}`), { code: 'E_RECIPIENT_NOT_ALLOWED' });
    const environments: Parameters<typeof fake>[0][] = [{}, { limiter: 'deny' }, { sendError: leaky }, { email: false }, { limiter: 'throw' }];
    const requests: (() => Request)[] = [
      () => post(body()),
      () => post(body({ name: '' })),
      () => post(body({ [HONEYPOT_FIELD]: 'x' })),
      () => post(body({ email: OWNER })),
      () => post('not json'),
      () => post(formFields()),
      () => post(formFields(), BROWSER),
      () => post(formFields({ email: 'nope' }), BROWSER),
      () => post(body(), { origin: 'https://evil.example' }),
      () => new Request(`${HOST}/api/meeting`),
    ];
    let checked = 0;
    for (const options of environments) {
      for (const page of [undefined, `<main>${RESULT_SLOT}</main>`]) {
        for (const make of requests) {
          const request = make();
          const visitorIsOwner = (await request.clone().text()).includes(OWNER);
          const { env } = fake({ ...options, page });
          const response = await handleMeeting(request, env);
          const text = await response.text();
          const headers = JSON.stringify([...response.headers]);
          // A visitor who types the owner's address as their own gets it back in the mailto text
          // they wrote themselves; that is the one case where it may appear.
          if (!visitorIsOwner) expect(text).not.toContain(OWNER);
          expect(headers).not.toContain(OWNER);
          expect(text).not.toContain('private.inbox');
          checked++;
        }
      }
    }
    expect(checked).toBe(environments.length * 2 * requests.length);
  });
});
