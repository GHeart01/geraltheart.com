/**
 * request_meeting from end to end: a JSON-RPC call to the Worker's /mcp handler (worker/mcp.ts),
 * through the real submitMeetingRequest() of worker/meeting.ts, to a fake environment that records
 * the mail instead of sending it. Nothing leaves this process.
 */
import { describe, expect, it } from 'vitest';
import { site } from '../content/site';
import { handleMcp } from '../worker/mcp';
import type { AppEnv, OutgoingMail } from '../worker/meeting';

const ENDPOINT = `${site.origin}/mcp`;
// The only address that may appear in this repository stands in for both the visitor and the inbox.
const ADDRESS = site.profile.email;
const HOUR = 3_600_000;

/** An instant some hours from now, to the minute, with an offset: what the tool asks for. */
const inHours = (hours: number) => new Date(Math.ceil((Date.now() + hours * HOUR) / 60_000) * 60_000).toISOString().replace('.000Z', '+00:00');

interface Fake {
  env: AppEnv;
  sent: OutgoingMail[];
  limited: string[];
}

function fakeEnv(options: { inbox?: string | null; allow?: boolean; failSend?: boolean } = {}): Fake {
  const sent: OutgoingMail[] = [];
  const limited: string[] = [];
  const env: AppEnv = {
    EMAIL: {
      send: async (message) => {
        if (options.failSend) throw new Error(`could not deliver to ${ADDRESS}: secret detail`);
        sent.push(message);
      },
    },
    RL_MEETING: {
      limit: async ({ key }) => {
        limited.push(key);
        return { success: options.allow ?? true };
      },
    },
    ...(options.inbox === null ? {} : { OWNER_INBOX: options.inbox ?? ADDRESS }),
  };
  return { env, sent, limited };
}

const args = (change: Record<string, unknown> = {}) => ({
  name: 'A Visitor',
  email: ADDRESS,
  topic: site.meeting.topics[0],
  lengthMinutes: site.meeting.defaultLength,
  timeZone: 'America/Chicago',
  times: [inHours(48), inHours(72)],
  note: 'About the Work page.',
  ...change,
});

interface Result {
  status: number;
  isError: boolean;
  text: string;
  raw: string;
}

async function call(env: AppEnv, toolArgs: unknown, headers: Record<string, string> = {}): Promise<Result> {
  const request = new Request(ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '203.0.113.7', ...headers },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'request_meeting', arguments: toolArgs } }),
  });
  const response = await handleMcp(request, env);
  const raw = await response.text();
  const result = (JSON.parse(raw) as { result?: { isError?: boolean; content: { text: string }[] } }).result;
  return { status: response.status, isError: result?.isError === true, text: result?.content[0]?.text ?? '', raw };
}

describe('request_meeting through the Worker', () => {
  it('sends one email to the owner, with the visitor as Reply-To and a calendar file for each time', async () => {
    const fake = fakeEnv();
    const input = args();
    const r = await call(fake.env, input);
    expect(r.status).toBe(200);
    expect(r.isError).toBe(false);
    expect(r.text).toContain('was sent');
    expect(fake.sent).toHaveLength(1);
    const mail = fake.sent[0]!;
    expect(mail.to).toBe(ADDRESS);
    expect(mail.replyTo).toBe(input.email);
    expect(mail.from.email).toBe(site.profile.email);
    expect(mail.subject).toContain(input.name);
    for (const piece of [input.name, input.topic, `${input.lengthMinutes} minutes`, input.note, 'the MCP server']) expect(mail.text).toContain(piece);
    expect(mail.headers['X-Meeting-Source']).toBe('mcp');
    expect(mail.attachments).toHaveLength(input.times.length);
    for (const file of mail.attachments) {
      expect(file.type).toBe('text/calendar');
      expect(new TextDecoder().decode(file.content)).toContain('BEGIN:VCALENDAR');
    }
  });

  it('never tells the caller where the request went', async () => {
    // The inbox is a secret in production. Here it has to be the public address, so the check is
    // on the shape of the answer: it names no address at all.
    const r = await call(fakeEnv().env, args());
    expect(r.raw).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.-]+/);
  });

  it('counts the request against the connecting address', async () => {
    const fake = fakeEnv();
    await call(fake.env, args(), { 'CF-Connecting-IP': '198.51.100.4' });
    expect(fake.limited).toEqual(['198.51.100.4']);
  });

  it('refuses when the address has sent too many, and sends nothing', async () => {
    const fake = fakeEnv({ allow: false });
    const r = await call(fake.env, args());
    expect(r.isError).toBe(true);
    expect(r.text).toContain('too many requests');
    expect(fake.sent).toEqual([]);
  });

  it('says so when the server has no inbox or no mail binding, and offers the public address', async () => {
    for (const env of [fakeEnv({ inbox: null }).env, {} as AppEnv, { OWNER_INBOX: ADDRESS } as AppEnv]) {
      const r = await call(env, args());
      expect(r.status).toBe(200);
      expect(r.isError).toBe(true);
      expect(r.text).toContain('not set up');
      expect(r.text).toContain(site.profile.email);
    }
  });

  it('reports a failed send without passing on the error', async () => {
    const r = await call(fakeEnv({ failSend: true }).env, args());
    expect(r.isError).toBe(true);
    expect(r.text).toContain('could not be delivered');
    expect(r.raw).not.toContain('secret detail');
  });

  it('returns the meeting code\'s own field messages for values the schema cannot judge', async () => {
    const cases: [Record<string, unknown>, string][] = [
      [{ times: [inHours(-24)] }, 'times[0]: Choose a time in the future.'],
      [{ times: [inHours(24 * 200)] }, 'times[0]: Choose a time within the next'],
      [{ times: ['next Tuesday at noon'] }, 'times[0]: Give the time as an ISO 8601 instant'],
      [{ times: [inHours(48), inHours(48)] }, 'times[1]: This is the same as another proposed time.'],
      [{ email: 'not an address' }, 'email: Enter a valid email address.'],
      [{ timeZone: 'Mars/Olympus_Mons' }, 'timeZone: Give an IANA time zone'],
      [{ name: 'A\nB' }, 'name: Use a single line of plain text'],
    ];
    for (const [change, sentence] of cases) {
      const fake = fakeEnv();
      const r = await call(fake.env, args(change));
      expect(r.isError, sentence).toBe(true);
      expect(r.text).toContain(sentence);
      expect(r.text).toContain('not sent');
      expect(fake.sent).toEqual([]);
      expect(fake.limited).toEqual([]);
    }
  });

  it('accepts exactly the choices the form offers', async () => {
    for (const topic of site.meeting.topics) {
      for (const lengthMinutes of site.meeting.lengths) {
        const fake = fakeEnv();
        expect((await call(fake.env, args({ topic, lengthMinutes }))).isError).toBe(false);
        expect(fake.sent).toHaveLength(1);
      }
    }
  });

  it('refuses a browser on another site before the meeting code runs', async () => {
    const fake = fakeEnv();
    const request = new Request(ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://example.com' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'request_meeting', arguments: args() } }),
    });
    expect((await handleMcp(request, fake.env)).status).toBe(403);
    expect(fake.sent).toEqual([]);
    expect(fake.limited).toEqual([]);
  });
});
