/**
 * The meeting form in a real browser, served as static files with no Worker behind it: the page a
 * visitor gets when the API is missing. It must still check the fields and offer the request as a
 * prefilled email and a calendar file. Needs a local Chrome (scripts/chrome.ts); skipped without.
 *
 * The sending path itself needs the Worker and its email binding, which only `wrangler dev` or
 * Cloudflare provide; tests/meeting-handler.test.ts covers it with a fake environment.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { site } from '../content/site';
import { DIST } from '../scripts/build';
import { chromePath, launchChrome, serveStatic, sleep, type Browser, type StaticServer } from '../scripts/chrome';
import { CONTACT_EMAIL, HONEYPOT_FIELD } from '../shared/meeting';

const VISITOR = ['ada', 'example.org'].join('@');
/** A local calendar date some days from now, as a date field holds it. */
const day = (n: number) => {
  const d = new Date(Date.now() + n * 86_400_000);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
/** Sets fields by name, as typing would: with the events the form listens for. */
const fill = (values: Record<string, string>) => `(() => {
  const form = document.getElementById('request');
  for (const [name, value] of Object.entries(${JSON.stringify(values)})) {
    const control = form.elements.namedItem(name);
    control.value = value;
    control.dispatchEvent(new Event('input', { bubbles: true }));
    control.dispatchEvent(new Event('change', { bubbles: true }));
  }
})()`;
const marked = `[...document.querySelectorAll('#request [aria-invalid="true"]')].map((el) => ({ id: el.id, describedBy: el.getAttribute('aria-describedby'), says: document.getElementById(el.getAttribute('aria-describedby'))?.textContent }))`;
const status = `document.getElementById('sent').textContent`;

describe.skipIf(!chromePath())('the meeting form in Chrome, with no Worker', { timeout: 60_000 }, () => {
  let server: StaticServer;
  let browser: Browser;
  const posts: number[] = [];
  const elsewhere: string[] = [];

  const until = async (expression: string) => {
    for (let i = 0; i < 200; i++) {
      if (await browser.evaluate<boolean>(expression)) return;
      await sleep(25);
    }
    throw new Error(`never true: ${expression}`);
  };
  const open = async (width: number, height: number) => {
    await browser.viewport(width, height);
    await browser.goto(server.origin + site.pages.contact.path);
    // The script that checks and sends arrives in its own file; it switches the browser's bubbles off.
    await until(`document.getElementById('request').noValidate`);
  };

  beforeAll(async () => {
    server = await serveStatic(DIST);
    browser = await launchChrome();
    browser.onEvent((method, params) => {
      const p = params as { request?: { url: string }; response?: { url: string; status: number } };
      if (method === 'Network.requestWillBeSent' && p.request && !/^(blob:|data:)/.test(p.request.url) && !p.request.url.startsWith(server.origin)) elsewhere.push(p.request.url);
      if (method === 'Network.responseReceived' && p.response?.url.endsWith('/api/meeting')) posts.push(p.response.status);
    });
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
    await server?.close();
  });

  it('is one centred column: heading, rule and form, on a desktop and on a phone', async () => {
    for (const [width, height] of [[1440, 900], [390, 844]] as const) {
      await open(width, height);
      const boxes = await browser.evaluate<{ left: number; right: number }[]>(
        `['.page--meeting .title', '.page--meeting .register', '#request'].map((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { left: r.left, right: r.right }; })`,
      );
      for (const box of boxes) {
        expect(box.left, `${width}`).toBeCloseTo(boxes[0]?.left ?? -1, 1);
        expect(box.right, `${width}`).toBeCloseTo(boxes[0]?.right ?? -1, 1);
        expect(box.left + box.right, `${width}`).toBeCloseTo(width, 0);
      }
      expect(await browser.evaluate(`getComputedStyle(document.querySelector('.page--meeting .title')).textAlign`)).toBe('center');
    }
    // The sentence the owner removed is gone, and nothing else sits above the form.
    expect(await browser.evaluate(`document.querySelector('.row--form').firstElementChild.id`)).toBe('request');
    expect(await browser.evaluate(`document.querySelector('main .lead')`)).toBeNull();
  });

  it('keeps the honeypot out of sight and out of the tab order', async () => {
    await open(1440, 900);
    const trap = await browser.evaluate<{ shown: number; tabIndex: number; hidden: string | null; autocomplete: string }>(
      `(() => { const i = document.querySelector('#request [name=${HONEYPOT_FIELD}]'); return { shown: i.getClientRects().length, tabIndex: i.tabIndex, hidden: i.closest('[aria-hidden]')?.getAttribute('aria-hidden') ?? null, autocomplete: i.autocomplete }; })()`,
    );
    expect(trap).toEqual({ shown: 0, tabIndex: -1, hidden: 'true', autocomplete: 'off' });
    // Tabbing from the email field goes to the topic, not to it.
    expect(await browser.evaluate(`(() => { const all = [...document.querySelectorAll('#request input, #request select, #request textarea, #request button')].filter((el) => el.tabIndex >= 0 && el.getClientRects().length); return all.map((el) => el.name || el.id).slice(0, 3); })()`)).toEqual(['name', 'email', 'topic']);
  });

  it('warns about an address that cannot be one as soon as the visitor leaves the field', async () => {
    await open(1440, 900);
    posts.length = 0;
    // Headless Chrome does not send focus events to a window that is not in front, so the blur is
    // dispatched by hand; the field's own listener is what is under test.
    const leave = `document.getElementById('f-email').dispatchEvent(new FocusEvent('blur'))`;
    const warning = `(() => { const n = document.getElementById('f-email-error'); return n ? { says: n.textContent, role: n.getAttribute('role'), colour: getComputedStyle(n).color } : null; })()`;

    // An empty field says nothing yet: that is for sending.
    await browser.evaluate(leave);
    expect(await browser.evaluate(warning)).toBeNull();

    for (const bad of ['ada', 'ada@', 'ada@example', 'ada example.org', 'ada@@example.org', 'ada@exa mple.org']) {
      await browser.evaluate(fill({ email: bad }));
      await browser.evaluate(leave);
      expect(await browser.evaluate(warning), bad).toMatchObject({ says: 'Enter a valid email address.', role: 'alert' });
      expect(await browser.evaluate(`document.getElementById('f-email').getAttribute('aria-invalid')`), bad).toBe('true');
    }
    // Leaving it twice does not stack a second warning.
    await browser.evaluate(leave);
    expect(await browser.evaluate(`document.querySelectorAll('#f-email-error').length`)).toBe(1);
    // The warning is not ink-coloured text only: it is a dark red that still reads on the paper.
    expect((await browser.evaluate<{ colour: string }>(warning)).colour).toBe('rgb(168, 38, 28)');

    // Typing clears it, and a good address leaves the field clean.
    await browser.evaluate(fill({ email: VISITOR }));
    expect(await browser.evaluate(warning)).toBeNull();
    await browser.evaluate(leave);
    expect(await browser.evaluate(warning)).toBeNull();
    expect(await browser.evaluate(`document.getElementById('f-email').hasAttribute('aria-invalid')`)).toBe(false);
    expect(posts).toEqual([]);
  });

  it('marks each field that is wrong, says why beside it, and moves to the first', async () => {
    await open(1440, 900);
    posts.length = 0;
    await browser.evaluate(`document.querySelector('#request .btn').click()`);
    expect(await browser.evaluate(marked)).toEqual([
      { id: 'f-name', describedBy: 'f-name-error', says: 'Enter your name.' },
      { id: 'f-email', describedBy: 'f-email-error', says: 'Enter your email address.' },
      { id: 'f-d1', describedBy: 'f-d1-error', says: 'Choose a date.' },
      { id: 'f-t1', describedBy: 'f-t1-error', says: 'Choose a start time.' },
    ]);
    expect(await browser.evaluate(`document.activeElement.id`)).toBe('f-name');
    expect(await browser.evaluate(status)).toBe(site.meeting.invalid);
    expect(await browser.evaluate(`document.getElementById('sent').getAttribute('role')`)).toBe('status');
    expect(await browser.evaluate(`document.getElementById('fallback').hidden`)).toBe(true);
    expect(posts).toEqual([]);

    // Correcting a field clears its mark; the others keep theirs.
    await browser.evaluate(fill({ name: 'Ada Lovelace' }));
    expect(await browser.evaluate(`[...document.querySelectorAll('#request [aria-invalid]')].map((el) => el.id)`)).toEqual(['f-email', 'f-d1', 'f-t1']);
    expect(await browser.evaluate(`document.getElementById('f-name-error')`)).toBeNull();

    // A second submit starts again: a bad address and a past date, and the focus goes to the address.
    await browser.evaluate(fill({ email: 'ada at example', date1: '2020-01-01', time1: '09:00' }));
    await browser.evaluate(`document.querySelector('#request .btn').click()`);
    expect(await browser.evaluate(marked)).toEqual([
      { id: 'f-email', describedBy: 'f-email-error', says: 'Enter a valid email address.' },
      { id: 'f-d1', describedBy: 'f-d1-error', says: 'Choose a time in the future.' },
    ]);
    expect(await browser.evaluate(`document.activeElement.id`)).toBe('f-email');
    expect(posts).toEqual([]);
  });

  it('offers a prefilled email and a calendar file when the request cannot be sent', async () => {
    await open(390, 844);
    posts.length = 0;
    await browser.evaluate(`document.getElementById('add-time').click()`);
    await browser.evaluate(fill({ name: 'Ada Lovelace', email: VISITOR, topic: String(site.meeting.topics[1]), length: '45', date1: day(5), time1: '09:00', date2: day(6), time2: '14:30', note: 'Line one\nLine two; with, punctuation & more' }));

    const sending = await browser.evaluate<{ status: string; disabled: boolean }>(
      `(() => { const b = document.querySelector('#request .btn'); b.focus(); b.click(); return { status: ${status}, disabled: b.disabled }; })()`,
    );
    expect(sending).toEqual({ status: site.meeting.sending, disabled: true });
    await until(`!document.querySelector('#request .btn').disabled`);

    // The static host has no /api/meeting: it answers with its 404 page.
    expect(posts).toEqual([404]);
    expect(await browser.evaluate(status)).toBe(site.meeting.unavailable);
    expect(await browser.evaluate(`document.activeElement === document.querySelector('#request .btn')`)).toBe(true);
    // What the visitor typed is still there, to be sent another way.
    expect(await browser.evaluate(`document.getElementById('request').elements.namedItem('name').value`)).toBe('Ada Lovelace');

    const links = await browser.evaluate<{ text: string; href: string; download: string | null; height: number }[]>(
      `[...document.querySelectorAll('#fallback a')].map((a) => ({ text: a.textContent, href: a.getAttribute('href'), download: a.getAttribute('download'), height: a.getBoundingClientRect().height }))`,
    );
    expect(links.map((l) => l.text)).toEqual([site.meeting.byEmail, site.meeting.calendarFile]);
    for (const l of links) expect(l.height).toBeGreaterThanOrEqual(44);

    const [mail, file] = links as [(typeof links)[number], (typeof links)[number]];
    expect(mail.href.startsWith(`mailto:${CONTACT_EMAIL}?subject=`)).toBe(true);
    const query = new URLSearchParams(mail.href.slice(mail.href.indexOf('?') + 1).replace(/\+/g, '%2B'));
    expect(query.get('subject')).toBe(`Meeting request: Ada Lovelace, ${site.meeting.topics[1]}`);
    const body = query.get('body') ?? '';
    expect(body.split('\r\n').slice(0, 7)).toEqual(['Meeting request from Ada Lovelace', `Email: ${VISITOR}`, '', `Topic: ${site.meeting.topics[1]}`, 'Length: 45 minutes', '', 'Proposed times:']);
    expect(body).toMatch(/\r\n1\. .+ \(America\/Chicago\)\r\n/);
    expect(body).toContain('\r\nNote:\r\nLine one\r\nLine two; with, punctuation & more');

    // The calendar file is made in the page: read it back from its blob: address.
    expect(file.href).toMatch(/^blob:/);
    expect(file.download).toBe('proposed-time-1.ics');
    const ics = await browser.evaluate<{ type: string | null; text: string }>(`fetch(document.getElementById('fallback-ics').href).then(async (r) => ({ type: r.headers.get('content-type'), text: await r.text() }))`);
    expect(ics.type).toBe('text/calendar');
    expect(ics.text.startsWith('BEGIN:VCALENDAR\r\n') && ics.text.endsWith('END:VCALENDAR\r\n')).toBe(true);
    expect(ics.text).toContain('\r\nSTATUS:TENTATIVE\r\n');
    expect(ics.text).not.toMatch(/METHOD|ORGANIZER|ATTENDEE/);
    // The visitor keeps this file, so its event is titled for the visitor's calendar.
    expect(ics.text).toContain(`\r\nSUMMARY:${site.meeting.calendarTitle}\r\n`);
    // 09:00 on the browser's own clock, and 45 minutes long.
    const zone = await browser.evaluate<string>(`Intl.DateTimeFormat().resolvedOptions().timeZone`);
    expect(await browser.evaluate(`document.getElementById('tz').value`)).toBe(zone);
    const start = /DTSTART:(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)00Z/.exec(ics.text);
    const end = /DTEND:(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)00Z/.exec(ics.text);
    const utc = (m: RegExpExecArray | null) => (m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5])) : NaN);
    expect(new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(utc(start)).replace(/,/, '')).toBe(`${day(5)} 09:00`);
    expect(utc(end) - utc(start)).toBe(45 * 60_000);

    // Sending again withdraws the offer until the new answer is in.
    await browser.evaluate(fill({ name: '' }));
    await browser.evaluate(`document.querySelector('#request .btn').click()`);
    expect(await browser.evaluate(`document.getElementById('fallback').hidden`)).toBe(true);
    expect(elsewhere).toEqual([]);
  });

  describe('with the answer of /api/meeting supplied by the test', () => {
    // Chrome hands each POST to the test, which answers in the Worker's place.
    let reply: { status: number; body: unknown } | null = null;
    const received: { headers: Record<string, string>; body: Record<string, unknown> }[] = [];

    beforeAll(async () => {
      browser.onEvent((method, params) => {
        if (method !== 'Fetch.requestPaused') return;
        const p = params as { requestId: string; request: { headers: Record<string, string>; postData?: string } };
        if (!reply) return void browser.send('Fetch.continueRequest', { requestId: p.requestId });
        received.push({ headers: Object.fromEntries(Object.entries(p.request.headers).map(([k, v]) => [k.toLowerCase(), v])), body: JSON.parse(p.request.postData ?? '{}') as Record<string, unknown> });
        void browser.send('Fetch.fulfillRequest', {
          requestId: p.requestId,
          responseCode: reply.status,
          responseHeaders: [{ name: 'content-type', value: 'application/json; charset=utf-8' }],
          body: Buffer.from(JSON.stringify(reply.body)).toString('base64'),
        });
      });
      await browser.send('Fetch.enable', { patterns: [{ urlPattern: '*/api/meeting', requestStage: 'Request' }] });
    });
    afterAll(async () => {
      reply = null;
      await browser.send('Fetch.disable');
    });

    const sendWith = async (answer: { status: number; body: unknown }, values: Record<string, string>) => {
      reply = answer;
      received.length = 0;
      await browser.evaluate(fill(values));
      await browser.evaluate(`document.querySelector('#request .btn').click()`);
      await until(`!document.querySelector('#request .btn').disabled && ${status} !== ${JSON.stringify(site.meeting.sending)}`);
    };
    const complete = () => ({ name: 'Ada Lovelace', email: VISITOR, date1: day(5), time1: '09:00', date2: '', time2: '', date3: day(7), time3: '16:30', note: '' });

    it('posts the request as JSON and confirms it once the Worker says it was sent', async () => {
      await open(1440, 900);
      await sendWith({ status: 200, body: { ok: true } }, complete());
      expect(received).toHaveLength(1);
      const sent = received[0] as (typeof received)[number];
      expect(sent.headers['content-type']).toBe('application/json');
      expect(sent.headers.accept).toBe('application/json');
      const zone = await browser.evaluate<string>(`Intl.DateTimeFormat().resolvedOptions().timeZone`);
      expect(sent.body).toMatchObject({ name: 'Ada Lovelace', email: VISITOR, topic: site.meeting.topics[0], lengthMinutes: site.meeting.defaultLength, timeZone: zone, [HONEYPOT_FIELD]: '' });
      const times = sent.body.times as string[];
      expect(times).toHaveLength(2);
      expect(times[0]).toMatch(new RegExp(`^${day(5)}T09:00:00[+-]\\d\\d:\\d\\d$`));
      expect(times[1]).toMatch(new RegExp(`^${day(7)}T16:30:00[+-]\\d\\d:\\d\\d$`));
      expect('note' in sent.body).toBe(false);

      expect(await browser.evaluate(status)).toBe(site.meeting.sent);
      expect(await browser.evaluate(`document.getElementById('fallback').hidden`)).toBe(true);
      // The form is cleared, but still knows the visitor's zone.
      expect(await browser.evaluate(`[document.getElementById('f-name').value, document.getElementById('f-d1').value, document.getElementById('tz').value]`)).toEqual(['', '', zone]);
    });

    it('puts a field the Worker refused on the row it came from', async () => {
      await open(1440, 900);
      // Rows 1 and 3 are filled, so the second proposed time is the third row.
      await sendWith({ status: 400, body: { ok: false, error: 'invalid', errors: [{ field: 'times[1]', message: 'Choose a time in the future.' }, { field: 'name', message: 'Use 120 characters or fewer.' }] } }, complete());
      expect(await browser.evaluate(marked)).toEqual([
        { id: 'f-name', describedBy: 'f-name-error', says: 'Use 120 characters or fewer.' },
        { id: 'f-d3', describedBy: 'f-d3-error', says: 'Choose a time in the future.' },
      ]);
      expect(await browser.evaluate(`document.activeElement.id`)).toBe('f-name');
      expect(await browser.evaluate(status)).toBe(site.meeting.invalid);
      expect(await browser.evaluate(`getComputedStyle(document.getElementById('f-d3').closest('.time')).display`)).toBe('grid');
      expect(await browser.evaluate(`document.getElementById('fallback').hidden`)).toBe(true);
    });

    it('falls back when the Worker refuses something the visitor cannot correct, and on every failure to send', async () => {
      const answers = [
        { status: 400, body: { ok: false, error: 'invalid', errors: [{ field: 'timeZone', message: 'Give an IANA time zone, such as America/Chicago.' }] } },
        { status: 503, body: { ok: false, error: 'not_configured' } },
        { status: 429, body: { ok: false, error: 'rate_limited' } },
        { status: 502, body: { ok: false, error: 'send_failed' } },
      ];
      await open(1440, 900);
      for (const answer of answers) {
        await sendWith(answer, complete());
        expect(await browser.evaluate(status), `${answer.status}`).toBe(site.meeting.unavailable);
        expect(await browser.evaluate(`document.getElementById('fallback').hidden`), `${answer.status}`).toBe(false);
        expect(await browser.evaluate<string>(`document.getElementById('fallback-mail').getAttribute('href')`)).toContain(encodeURIComponent('Meeting request from Ada Lovelace'));
        expect(await browser.evaluate(marked)).toEqual([]);
      }
    });
  });

  it('reads the times as Central when the browser does not know its own zone', async () => {
    const { identifier } = await browser.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', {
      source: `(() => { const real = Intl.DateTimeFormat.prototype.resolvedOptions; Intl.DateTimeFormat.prototype.resolvedOptions = function () { return { ...real.call(this), timeZone: 'Etc/Unknown' }; }; })()`,
    });
    try {
      await open(1440, 900);
      expect(await browser.evaluate(`document.getElementById('tz').value`)).toBe('');
      expect(await browser.evaluate(`document.getElementById('tz-line').textContent`)).toBe(site.meeting.zoneFallback);
      await browser.evaluate(fill({ name: 'Ada Lovelace', email: VISITOR, date1: day(5), time1: '09:00' }));
      await browser.evaluate(`document.querySelector('#request .btn').click()`);
      await until(`!document.getElementById('fallback').hidden`);
      expect(decodeURIComponent(await browser.evaluate<string>(`document.getElementById('fallback-mail').getAttribute('href')`))).toMatch(/\r\n1\. .+ 9:00 AM C[SD]T \(America\/Chicago\)$/);
    } finally {
      await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
    }
  });

  it('with scripts off, says the times are Central, sends no zone, and leaves checking to the browser', async () => {
    await browser.send('Emulation.setScriptExecutionDisabled', { value: true });
    try {
      await browser.viewport(1440, 900);
      await browser.goto(server.origin + site.pages.contact.path);
      expect(await browser.evaluate(`document.getElementById('tz-line').textContent`)).toBe(site.meeting.zoneFallback);
      expect(await browser.evaluate(`document.getElementById('tz').value`)).toBe('');
      const form = await browser.evaluate<{ noValidate: boolean; action: string; method: string; fallback: string; valid: boolean }>(
        `(() => { const f = document.getElementById('request'); return { noValidate: f.noValidate, action: f.getAttribute('action'), method: f.method, fallback: getComputedStyle(document.getElementById('fallback')).display, valid: f.checkValidity() }; })()`,
      );
      expect(form).toEqual({ noValidate: false, action: '/api/meeting', method: 'post', fallback: 'none', valid: false });
    } finally {
      await browser.send('Emulation.setScriptExecutionDisabled', { value: false });
    }
  });
});
