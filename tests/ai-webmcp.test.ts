/**
 * WebMCP on the meeting form (src/client/shared/webmcp.ts), in a real browser. Needs a local Chrome
 * and is skipped where there is none.
 *
 * Chrome only has document.modelContext (navigator.modelContext in its first builds) behind an origin trial or a flag, and this harness starts a
 * stock Chrome. So the first test shows that nothing happens there, and the others put a stand-in
 * for the API in the page before its scripts run: an object that records what registerTool() is
 * given. That is a test double, not a polyfill; the site ships none. The tool the page registers is
 * then called the way a browser agent would call it, against the real form and the real form code.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { site } from '../content/site';
import { DIST } from '../scripts/build';
import { chromePath, launchChrome, serveStatic, type Browser, type StaticServer } from '../scripts/chrome';
import { HONEYPOT_FIELD } from '../shared/meeting';

/** The same stand-in under the name of the first builds of the origin trial, navigator.modelContext. */
const NAVIGATOR_STAND_IN = `
  window.__tools = [];
  Object.defineProperty(Navigator.prototype, 'modelContext', {
    configurable: true,
    get() {
      return {
        registerTool(tool, options) { window.__tools.push({ tool, options }); return Promise.resolve(); },
      };
    },
  });
`;

const STAND_IN = `
  window.__tools = [];
  Object.defineProperty(Document.prototype, 'modelContext', {
    configurable: true,
    get() {
      return {
        registerTool(tool, options) { window.__tools.push({ tool, options }); return Promise.resolve(); },
      };
    },
  });
`;

/** Replaces fetch in the page with one that records each call and answers as the Worker would. */
const stubFetch = (status: number, body: unknown) => `
  window.__posts = [];
  window.fetch = async (url, init) => {
    window.__posts.push({ url: String(url), method: init && init.method, type: init && init.headers && init.headers['content-type'], body: JSON.parse(init.body) });
    return new Response(${JSON.stringify(JSON.stringify(body))}, { status: ${status}, headers: { 'content-type': 'application/json' } });
  };
`;

const run = (input: unknown) => `window.__tools[0].tool.execute(${JSON.stringify(input)}, { signal: new AbortController().signal })`;

/** A date some days from now, as the page's date fields take it, in this machine's own zone. */
function dayFromNow(days: number): string {
  const d = new Date(Date.now() + days * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const FIELDS = ['name', 'email', 'topic', 'length', 'date1', 'time1', 'date2', 'time2', 'date3', 'time3', 'note'];

describe.skipIf(!chromePath())('WebMCP in Chrome', { timeout: 60_000 }, () => {
  let server: StaticServer;
  let browser: Browser;
  let standIn: string | null = null;
  const requests: string[] = [];
  const url = (path: string) => server.origin + path;
  const chunkRequests = () => requests.filter((r) => /\/assets\/webmcp-[^/]+\.js$/.test(r));

  async function open(path: string, withApi: boolean, source = STAND_IN): Promise<void> {
    if (standIn) await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: standIn });
    standIn = withApi ? (await browser.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', { source })).identifier : null;
    requests.length = 0;
    await browser.goto(url(path));
    if (withApi && path === '/contact/') {
      await browser.evaluate(`new Promise((done) => { const t = Date.now(); (function wait() { window.__tools.length || Date.now() - t > 3000 ? done(1) : setTimeout(wait, 20); })(); })`);
    }
  }

  beforeAll(async () => {
    server = await serveStatic(DIST);
    browser = await launchChrome();
    browser.onEvent((method, params) => {
      if (method === 'Network.requestWillBeSent') requests.push((params.request as { url: string }).url);
    });
    await browser.viewport(1440, 900);
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
    await server?.close();
  });

  it('costs nothing where the API is absent: the file is not even requested', async () => {
    await open('/contact/', false);
    expect(await browser.evaluate(`'modelContext' in document`)).toBe(false);
    expect(requests.some((r) => /\/assets\/boot-[^/]+\.js$/.test(r))).toBe(true);
    expect(chunkRequests()).toEqual([]);
  });

  it('is loaded only on the page that has the form', async () => {
    for (const path of ['/', '/work/', '/experience/', '/resume/']) {
      await open(path, true);
      expect(await browser.evaluate(`'modelContext' in document`)).toBe(true);
      expect(chunkRequests(), path).toEqual([]);
      expect(await browser.evaluate(`window.__tools.length`)).toBe(0);
    }
    await open('/contact/', true);
    expect(chunkRequests()).toHaveLength(1);
    expect(await browser.evaluate(`window.__tools.length`)).toBe(1);
  });

  it('also registers under the earlier name, navigator.modelContext', async () => {
    await open('/contact/', true, NAVIGATOR_STAND_IN);
    expect(await browser.evaluate(`'modelContext' in document`)).toBe(false);
    expect(chunkRequests()).toHaveLength(1);
    expect(await browser.evaluate(`window.__tools.length`)).toBe(1);
    expect(await browser.evaluate(`window.__tools[0].tool.name`)).toBe('request_meeting');
  });

  it('registers one tool, request_meeting, whose parameters are the fields a visitor sees', async () => {
    await open('/contact/', true);
    const tool = await browser.evaluate<{
      name: string;
      title: string;
      description: string;
      inputSchema: { type: string; properties: Record<string, { type: string; description: string; enum?: string[] }>; required: string[]; additionalProperties: boolean };
      annotations: Record<string, boolean>;
      execute: string;
      signal: boolean;
    }>(`(() => { const { tool, options } = window.__tools[0]; return { ...tool, execute: typeof tool.execute, signal: options.signal instanceof AbortSignal }; })()`);

    expect(tool.name).toBe('request_meeting');
    expect(tool.name).toMatch(/^[A-Za-z0-9_.-]{1,128}$/);
    expect(tool.title).toBe('Request a meeting');
    expect(tool.description).toContain('sends it');
    expect(tool.execute).toBe('function');
    expect(tool.signal).toBe(true);
    expect(tool.annotations).toEqual({ readOnlyHint: false, consequentialHint: true });

    const schema = tool.inputSchema;
    expect(schema.type).toBe('object');
    expect(schema.additionalProperties).toBe(false);
    expect(Object.keys(schema.properties)).toEqual(FIELDS);
    // Not the honeypot, and not the hidden time zone field.
    expect(Object.keys(schema.properties)).not.toContain(HONEYPOT_FIELD);
    expect(Object.keys(schema.properties)).not.toContain('timezone');
    expect(schema.required).toEqual(['name', 'email', 'topic', 'length', 'date1', 'time1']);
    expect(schema.properties.topic?.enum).toEqual(site.meeting.topics);
    expect(schema.properties.length?.enum).toEqual(site.meeting.lengths.map(String));
    expect(schema.properties.time1?.enum?.[0]).toBe(site.meeting.startRange[0]);
    expect(schema.properties.time1?.enum?.at(-1)).toBe(site.meeting.startRange[1]);
    expect(schema.properties.time1?.enum).not.toContain('');
    for (const field of FIELDS) {
      expect(schema.properties[field]?.type).toBe('string');
      expect(schema.properties[field]?.description.length).toBeGreaterThan(15);
    }
  });

  it('fills the form and sends it through the form code: one JSON POST to /api/meeting', async () => {
    await open('/contact/', true);
    await browser.evaluate(stubFetch(200, { ok: true }));
    const input = {
      name: 'A Visitor',
      email: site.profile.email,
      topic: site.meeting.topics[1],
      length: '45',
      date1: dayFromNow(3),
      time1: '10:00',
      date2: dayFromNow(4),
      time2: '14:30',
      note: 'About the Work page.',
    };
    const result = await browser.evaluate<string>(run(input));
    expect(result).toBe(site.meeting.sent);

    const posts = await browser.evaluate<{ url: string; method: string; type: string; body: Record<string, unknown> }[]>(`window.__posts`);
    expect(posts).toHaveLength(1);
    const post = posts[0]!;
    expect(new URL(post.url).pathname).toBe('/api/meeting');
    expect(post.method).toBe('POST');
    expect(post.type).toBe('application/json');
    expect(post.body).toMatchObject({ name: input.name, email: input.email, topic: input.topic, lengthMinutes: 45, note: input.note, [HONEYPOT_FIELD]: '' });
    expect(typeof post.body.timeZone).toBe('string');
    const times = post.body.times as string[];
    expect(times).toHaveLength(2);
    expect(times[0]).toMatch(new RegExp(`^${input.date1}T10:00`));
    expect(times[1]).toMatch(new RegExp(`^${input.date2}T14:30`));
    // The page shows the same outcome a visitor would see.
    expect(await browser.evaluate(`document.getElementById('sent').textContent`)).toBe(site.meeting.sent);
  });

  it('shows the second and third rows when it fills them', async () => {
    await open('/contact/', true);
    await browser.evaluate(stubFetch(400, { ok: false, error: 'invalid', errors: [{ field: 'name', message: 'Enter your name.' }] }));
    const hidden = `[...document.querySelectorAll('#request .time')].map((row) => row.hidden)`;
    expect(await browser.evaluate(hidden)).toEqual([false, true, true]);
    await browser.evaluate(run({ name: 'A Visitor', email: site.profile.email, date1: dayFromNow(3), time1: '10:00', date2: dayFromNow(4), time2: '11:00', date3: dayFromNow(5), time3: '12:00' }));
    expect(await browser.evaluate(hidden)).toEqual([false, false, false]);
    expect(await browser.evaluate(`document.getElementById('add-time').hidden`)).toBe(true);
  });

  it('returns what the form says when a field is missing or wrong, and sends nothing', async () => {
    await open('/contact/', true);
    await browser.evaluate(stubFetch(200, { ok: true }));

    const missing = await browser.evaluate<string>(run({ name: 'A Visitor', email: site.profile.email }));
    expect(missing.startsWith(site.meeting.invalid)).toBe(true);
    expect(missing).toContain('"date1": ');
    expect(missing).toContain('"time1": ');

    const email = await browser.evaluate<string>(run({ email: 'not an address', date1: dayFromNow(3), time1: '10:00' }));
    expect(email.startsWith(site.meeting.invalid)).toBe(true);
    expect(email).toContain('"email": ');
    expect(email).not.toContain('"date1"');

    const past = await browser.evaluate<string>(run({ email: site.profile.email, date1: dayFromNow(-2), time1: '10:00' }));
    expect(past).toContain('"date1": ');

    expect(await browser.evaluate(`window.__posts.length`)).toBe(0);
  });

  it('refuses a value a field cannot hold, before anything is submitted', async () => {
    await open('/contact/', true);
    await browser.evaluate(stubFetch(200, { ok: true }));
    const topic = await browser.evaluate<string>(run({ name: 'A Visitor', email: site.profile.email, topic: 'Selling you something', date1: dayFromNow(3), time1: '10:00' }));
    expect(topic).toContain('Nothing was sent. "topic" cannot be "Selling you something".');
    for (const choice of site.meeting.topics) expect(topic).toContain(choice);
    // The field keeps the choice it had; a select given an unknown value would otherwise be left empty.
    expect(await browser.evaluate(`document.getElementById('request').elements.topic.value`)).toBe(site.meeting.topics[0]);
    const time = await browser.evaluate<string>(run({ time1: '03:15' }));
    expect(time).toContain('Nothing was sent. "time1" cannot be "03:15".');
    const date = await browser.evaluate<string>(run({ date1: 'next Tuesday' }));
    expect(date).toContain('Nothing was sent. "date1" cannot be "next Tuesday".');
    expect(await browser.evaluate(`window.__posts.length`)).toBe(0);
    expect(await browser.evaluate(`document.getElementById('sent').textContent`)).toBe('');
  });

  it('never writes to the honeypot, whatever it is given', async () => {
    await open('/contact/', true);
    await browser.evaluate(stubFetch(200, { ok: true }));
    const input = { name: 'A Visitor', email: site.profile.email, date1: dayFromNow(3), time1: '10:00', [HONEYPOT_FIELD]: 'filled in', timezone: 'Mars/Olympus_Mons' };
    expect(await browser.evaluate<string>(run(input))).toBe(site.meeting.sent);
    const body = await browser.evaluate<Record<string, unknown>>(`window.__posts[0].body`);
    expect(body[HONEYPOT_FIELD]).toBe('');
    expect(body.timeZone).not.toBe('Mars/Olympus_Mons');
  });

  it('reports the page\'s own sentence when the request cannot be sent', async () => {
    // No stub: the static test server has no /api/meeting, as a host without the Worker would not.
    await open('/contact/', true);
    const result = await browser.evaluate<string>(run({ name: 'A Visitor', email: site.profile.email, date1: dayFromNow(3), time1: '10:00' }));
    expect(result).toBe(site.meeting.unavailable);
    expect(await browser.evaluate(`document.getElementById('fallback').hidden`)).toBe(false);
  });
});
