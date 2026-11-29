/**
 * POST /api/meeting: checks a meeting request and sends it to the owner as one email, with each
 * proposed time attached as a tentative calendar file. Nothing is ever sent to the visitor, so the
 * form cannot be used to mail anyone else. The /mcp tool request_meeting calls the same
 * submitMeetingRequest().
 *
 * The owner's inbox is the secret OWNER_INBOX. It is read here and nowhere else, and it is never
 * put in a response or a log line. Without it (or without the EMAIL binding) the answer is 503
 * "not_configured", and the page falls back to a prefilled email.
 *
 * This file names no Cloudflare types and does not import ./index, so its tests run in plain Node.
 */
import { site } from '../content/site';
import { icsFilename, meetingIcs } from '../shared/ics';
import {
  CONTACT_EMAIL,
  HONEYPOT_FIELD,
  meetingMailto,
  meetingSubject,
  meetingText,
  validateMeetingForm,
  validateMeetingRequest,
  type FieldError,
  type MeetingRequest,
  type MeetingValidation,
} from '../shared/meeting';
import { meetingResult, RESULT_SLOT, type MeetingResultView } from '../src/render/contact';

/** What the send_email binding's structured send() is given. */
export interface OutgoingMail {
  from: { email: string; name: string };
  to: string;
  replyTo: string;
  subject: string;
  text: string;
  attachments: { filename: string; type: string; disposition: 'attachment'; content: Uint8Array }[];
  headers: Record<string, string>;
}

interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

/** The parts of the Worker's environment this file uses. Every one may be absent. */
export interface AppEnv {
  /** Static files; used to fetch the contact page for the answer to a form posted without scripts. */
  ASSETS?: { fetch(input: string): Promise<Response> };
  /** send_email binding (wrangler.jsonc). */
  EMAIL?: { send(message: OutgoingMail): Promise<unknown> };
  /** ratelimits binding (wrangler.jsonc): a few requests a minute for one caller. */
  RL_MEETING?: RateLimiter;
  /** ratelimits binding (wrangler.jsonc): a ceiling for all callers together. */
  RL_MEETING_ALL?: RateLimiter;
  /** Secret: the verified address the requests are sent to. */
  OWNER_INBOX?: string;
}

export type MeetingResult =
  | { ok: true }
  | {
      ok: false;
      status: number;
      error: 'invalid' | 'rate_limited' | 'not_configured' | 'send_failed';
      errors?: { field: string; message: string }[];
    };

export interface MeetingMeta {
  source: 'form' | 'api' | 'mcp';
  /** Identifies the caller for rate limiting: the connecting address, or null when it is unknown. */
  clientKey: string | null;
}

/** A request body larger than this is refused unread. A full form is under 4 KB. */
export const MAX_BODY_BYTES = 16 * 1024;

const SOURCES: Record<MeetingMeta['source'], string> = {
  form: 'the form on the site',
  api: 'POST /api/meeting',
  mcp: 'the MCP server',
};

const encoder = new TextEncoder();

function json(body: unknown, status: number, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', ...headers },
  });
}

/**
 * The key a caller is counted under. An IPv4 address is one caller. An IPv6 address is cut to its
 * first 64 bits: one connection is usually given a whole /64, so the full address would give one
 * machine as many keys as it cares to use. An IPv4 address written inside an IPv6 one
 * (::ffff:192.0.2.1) counts as the IPv4 address. Anything that is not an address is used as it is.
 */
export function rateLimitKey(address: string | null): string {
  const text = (address ?? '').trim().toLowerCase();
  if (!text) return 'unknown';
  if (!text.includes(':')) return text;

  let source = text;
  // A dotted quad in the last 32 bits becomes two groups, like any others.
  const quad = /^(.*:)(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(source);
  if (quad) {
    const bytes = quad.slice(2).map(Number);
    if (bytes.some((b) => b > 255)) return text;
    const [a = 0, b = 0, c = 0, d = 0] = bytes;
    source = `${quad[1]}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const halves = source.split('::');
  if (halves.length > 2) return text;
  const parts = (half: string | undefined) => (half ? half.split(':') : []);
  const head = parts(halves[0]);
  const tail = parts(halves[1]);
  const missing = 8 - head.length - tail.length;
  if (halves.length === 2 ? missing < 1 : missing !== 0) return text;
  const groups = [...head, ...Array<string>(halves.length === 2 ? missing : 0).fill('0'), ...tail];
  if (!groups.every((g) => /^[0-9a-f]{1,4}$/.test(g))) return text;
  const n = groups.map((g) => parseInt(g, 16));

  if (n.slice(0, 5).every((g) => g === 0) && n[5] === 0xffff) {
    return `${(n[6] ?? 0) >> 8}.${(n[6] ?? 0) & 255}.${(n[7] ?? 0) >> 8}.${(n[7] ?? 0) & 255}`;
  }
  return `${n.slice(0, 4).map((g) => g.toString(16)).join(':')}::/64`;
}

/** The key of the limit that all callers share. */
const ALL_CALLERS = 'all';

/** Rate-limits and sends a request that has already been validated. Never throws. */
async function deliver(m: MeetingRequest, env: AppEnv, meta: MeetingMeta): Promise<MeetingResult> {
  const inbox = env.OWNER_INBOX?.trim();
  if (!env.EMAIL || !inbox) return { ok: false, status: 503, error: 'not_configured' };

  // Two limits: a few requests a minute for one caller, then a ceiling for everyone together, so
  // that a caller with many addresses still cannot fill the inbox. The shared limit is asked only
  // once the caller's own has let the request through; asked first, one refused caller would use
  // up the ceiling for everybody else. Without a binding (some local runs) that limit is skipped,
  // and a limiter that fails does not block.
  const limits: [RateLimiter | undefined, string][] = [
    [env.RL_MEETING, rateLimitKey(meta.clientKey)],
    [env.RL_MEETING_ALL, ALL_CALLERS],
  ];
  for (const [limiter, key] of limits) {
    if (!limiter) continue;
    try {
      const { success } = await limiter.limit({ key });
      if (!success) return { ok: false, status: 429, error: 'rate_limited' };
    } catch {
      console.error('meeting: rate limiter failed');
    }
  }

  const now = new Date();
  try {
    await env.EMAIL.send({
      from: { email: CONTACT_EMAIL, name: 'Meeting request' },
      to: inbox,
      // The plain address: the visitor's name is in the body, not in a header.
      replyTo: m.email,
      subject: meetingSubject(m),
      text: [
        meetingText(m),
        '',
        `Reply to this message to write to ${m.name}.`,
        'Each proposed time is attached as a tentative calendar file.',
        `Received through ${SOURCES[meta.source]}.`,
        '',
      ].join('\n'),
      attachments: m.times.map((_, i) => ({
        filename: icsFilename(i),
        type: 'text/calendar',
        disposition: 'attachment' as const,
        // Bytes, not a string: a string is documented as base64, and the local simulator does not decode it.
        content: encoder.encode(meetingIcs(m, i, now)),
      })),
      headers: { 'X-Meeting-Source': meta.source },
    });
    return { ok: true };
  } catch (error) {
    // The error's message can contain the recipient, so only its code or class is logged.
    const code = (error as { code?: unknown } | null)?.code;
    console.error('meeting: send failed', typeof code === 'string' ? code : error instanceof Error ? error.name : 'unknown');
    return { ok: false, status: 502, error: 'send_failed' };
  }
}

/** Validates and sends a request shaped as MeetingRequest. Used by this endpoint and by /mcp. */
export async function submitMeetingRequest(input: unknown, env: AppEnv, meta: MeetingMeta): Promise<MeetingResult> {
  const checked = validateMeetingRequest(input);
  if (!checked.ok) return { ok: false, status: 400, error: 'invalid', errors: checked.errors };
  return deliver(checked.value, env, meta);
}

/** The body as text, or null when it is longer than `max` bytes. */
async function readBody(request: Request, max: number): Promise<string | null> {
  if (Number(request.headers.get('content-length') ?? 0) > max) return null;
  const reader = request.body?.getReader();
  if (!reader) return '';
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    all.set(chunk, at);
    at += chunk.byteLength;
  }
  return new TextDecoder().decode(all);
}

/**
 * The inline style of the bare page below. Like the <noscript> style of the built pages
 * (NO_SCRIPT_STYLE in src/render/layout.ts) it is allowed by its hash in PAGE_CSP, so the two must
 * change together; tests/headers.test.ts computes both hashes and fails when they do not match.
 */
export const BARE_PAGE_STYLE = 'body{margin:0;padding:2rem;background:#f6f1e6;color:#1a1c27;font:1.125rem/1.6 Georgia,serif}a{color:#1b3fcf}';

/**
 * public/_headers gives every static file these headers, but Cloudflare does not apply that file
 * to what a Worker answers, so the one page this Worker returns carries them itself. The policy is
 * the one in _headers plus the hash of the bare page's style.
 */
export const PAGE_CSP =
  "default-src 'none'; script-src 'self'; " +
  "style-src 'self' 'sha256-UOZ+DooStk0wnOEvPmzHzz/eZlBab81JJCregiT/aqI=' 'sha256-saVCkSnF0wfpE6L9/Y0h1UW1DnJ7IuJ8e+2LrHbim7g='; " +
  "img-src 'self' data:; font-src 'self'; connect-src 'self'; manifest-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

export const PAGE_HEADERS: Record<string, string> = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'content-security-policy': PAGE_CSP,
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  // Never "no-referrer": with it a browser sends the form with "Origin: null".
  'referrer-policy': 'strict-origin-when-cross-origin',
  'cross-origin-opener-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
};

/** A page for a browser that posted the form itself, with scripts off. */
async function resultPage(request: Request, env: AppEnv, view: MeetingResultView, status: number): Promise<Response> {
  const block = meetingResult(site, view).value;
  let page: string | null = null;
  try {
    // The built contact page, in the site's look, with the outcome where the form was.
    const built = await env.ASSETS?.fetch(new URL(site.pages.contact.path, request.url).href);
    const text = built?.ok ? await built.text() : null;
    if (text?.includes(RESULT_SLOT)) page = text.replace(RESULT_SLOT, () => block);
  } catch {
    page = null;
  }
  // No static files to borrow from: a bare page that still says what happened.
  page ??= `<!doctype html>
<html lang="${site.lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>${site.pages.contact.title}</title>
<style>${BARE_PAGE_STYLE}</style>
</head>
<body>
<main>
${block}
</main>
</body>
</html>
`;
  return new Response(page, { status, headers: PAGE_HEADERS });
}

function isFilled(value: unknown): boolean {
  return typeof value === 'string' && value.trim() !== '';
}

/** The mailto link for a result page. Whatever the request holds, this cannot throw. */
function mailtoFor(m: MeetingRequest | null): string {
  if (m) {
    try {
      return meetingMailto(m);
    } catch {
      /* fall through to the plain address */
    }
  }
  return `mailto:${CONTACT_EMAIL}`;
}

/**
 * True when a browser says the POST comes from a page of this site, or when the caller is not a
 * browser at all.
 *
 * A browser states where a request comes from in two headers. Sec-Fetch-Site cannot be set by a
 * page's script, so where it is present it decides: "same-origin" (the form) and "none" (typed by
 * the user) pass, "same-site" and "cross-site" do not. Origin is then only checked for
 * consistency: it may be this site's or absent, or the string "null", which is what a browser
 * sends for its own form post when a referrer policy of no-referrer is in force.
 * A caller without Sec-Fetch-Site is an older browser or a program: its Origin, if it sends one,
 * must be this site's, whatever host that is (the real domain, workers.dev or localhost). A
 * program that sends neither header is let through: it cannot be riding on a visitor's browser.
 */
export function fromThisSite(request: Request): boolean {
  const origin = request.headers.get('origin');
  const fetchSite = request.headers.get('sec-fetch-site');
  const own = origin === null || origin === new URL(request.url).origin;
  if (fetchSite === null) return own;
  return (fetchSite === 'same-origin' || fetchSite === 'none') && (own || origin === 'null');
}

/** POST /api/meeting. Accepts JSON (a MeetingRequest) and a posted form. */
export async function handleMeeting(request: Request, env: AppEnv, _ctx?: unknown): Promise<Response> {
  if (request.method !== 'POST') return json({ ok: false, error: 'method_not_allowed' }, 405, { allow: 'POST' });

  const type = (request.headers.get('content-type') ?? '').split(';')[0]?.trim().toLowerCase();
  const isForm = type === 'application/x-www-form-urlencoded';
  // A form posted by the browser itself (scripts off) is answered with a page, anything else with
  // JSON. That goes for a refusal too: a person must not be left looking at {"ok":false}.
  const wantsPage = isForm && (request.headers.get('accept') ?? '').includes('text/html');
  const refuse = (error: string, status: number): Promise<Response> | Response =>
    wantsPage ? resultPage(request, env, { kind: 'unavailable', mailto: mailtoFor(null) }, status) : json({ ok: false, error }, status);

  if (!fromThisSite(request)) return refuse('forbidden', 403);
  if (!isForm && type !== 'application/json') return json({ ok: false, error: 'unsupported_media_type' }, 415);

  const body = await readBody(request, MAX_BODY_BYTES);
  if (body === null) return refuse('too_large', 413);

  const clientKey = request.headers.get('cf-connecting-ip');
  /** `m` is the request when there is one to offer as an email instead; the link is made only if a page needs it. */
  const answer = (result: MeetingResult, m: MeetingRequest | null): Promise<Response> | Response => {
    if (wantsPage) {
      if (result.ok) return resultPage(request, env, { kind: 'sent' }, 200);
      if (result.error === 'invalid') return resultPage(request, env, { kind: 'invalid', errors: result.errors ?? [] }, 400);
      return resultPage(request, env, { kind: 'unavailable', mailto: mailtoFor(m) }, result.status);
    }
    if (result.ok) return json({ ok: true }, 200);
    const { status, ...rest } = result;
    return json(rest, status, result.error === 'rate_limited' ? { 'retry-after': '60' } : {});
  };
  const invalid = (errors: FieldError[]): MeetingResult => ({ ok: false, status: 400, error: 'invalid', errors });

  let checked: MeetingValidation;
  let source: MeetingMeta['source'];
  if (isForm) {
    const fields = new URLSearchParams(body);
    // A filled honeypot is told it worked, and nothing is sent.
    if (isFilled(fields.get(HONEYPOT_FIELD))) return answer({ ok: true }, null);
    // Either the page's own fields (date1, time1 and so on), or the fields of a MeetingRequest with
    // "times" given once per proposed time, which is how a program posts a form.
    const asRequest = fields.has('times');
    const length = fields.get('lengthMinutes') ?? fields.get('length') ?? '';
    checked = asRequest
      ? validateMeetingRequest({
          name: fields.get('name'),
          email: fields.get('email'),
          topic: fields.get('topic'),
          lengthMinutes: /^\d{1,3}$/.test(length.trim()) ? Number(length) : null,
          timeZone: fields.get('timeZone') ?? fields.get('timezone'),
          times: fields.getAll('times'),
          note: fields.get('note'),
        })
      : validateMeetingForm((name) => fields.get(name));
    source = asRequest ? 'api' : 'form';
  } else {
    let input: unknown;
    try {
      input = JSON.parse(body);
    } catch {
      return answer(invalid([{ field: 'request', message: 'The body is not valid JSON.' }]), null);
    }
    if (typeof input === 'object' && input !== null && isFilled((input as Record<string, unknown>)[HONEYPOT_FIELD])) return answer({ ok: true }, null);
    checked = validateMeetingRequest(input);
    source = request.headers.get('origin') === null ? 'api' : 'form';
  }
  if (!checked.ok) return answer(invalid(checked.errors), null);
  // Nothing after this line may throw: the mail may already have gone, and an error here would
  // invite the caller to send it again.
  const result = await deliver(checked.value, env, { source, clientKey });
  return answer(result, checked.value);
}
