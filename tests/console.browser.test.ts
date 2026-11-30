/**
 * The console easter egg in a real console: the built site in headless Chrome, read over the
 * DevTools protocol. It needs a local Chrome (see scripts/chrome.ts) and is skipped where there is
 * none. tests/console.test.ts covers the same code against a fake window.
 *
 *   CONSOLE_TRANSCRIPT=1 npx vitest run tests/console.browser.test.ts
 *
 * prints everything the console received, as text.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { site } from '../content/site';
import { DIST } from '../scripts/build';
import { chromePath, launchChrome, serveStatic, sleep, type Browser, type StaticServer } from '../scripts/chrome';
import { PUBLIC_EMAIL } from '../scripts/lint-content';

const COMMANDS = ['work', 'experience', 'contact', 'resume', 'source', 'mcp', 'decode'];

/** A value as the DevTools protocol describes it. */
interface Remote {
  type: string;
  subtype?: string;
  value?: unknown;
  description?: string;
  preview?: { properties: { name: string; value?: string; valuePreview?: { properties: { name: string; value?: string }[] } }[] };
}
interface Printed {
  type: string;
  args: Remote[];
}
interface Evaluated {
  result: Remote;
  exceptionDetails?: { text: string; exception?: { description?: string } };
}

/** One console call as text. A table becomes one line per row. */
function text(call: Printed): string {
  const parts = call.args.map((arg) => {
    if (arg.preview && arg.subtype === 'array') {
      return arg.preview.properties
        .map((row) => (row.valuePreview ? row.valuePreview.properties.map((cell) => cell.value).join(' | ') : String(row.value)))
        .join('\n');
    }
    return arg.value === undefined ? String(arg.description) : String(arg.value);
  });
  return `[${call.type}] ${parts.join('  ||  ')}`;
}

describe.skipIf(!chromePath())('console, in Chrome', { timeout: 60_000 }, () => {
  let server: StaticServer;
  let browser: Browser;
  let printed: Printed[] = [];
  let requests: string[] = [];
  let exceptions: string[] = [];
  const transcript: string[] = [];

  /** Opens a page and waits for the egg, which arrives when the browser is idle. */
  async function open(path: string): Promise<void> {
    printed = [];
    await browser.goto(server.origin + path);
    for (let waited = 0; waited < 10_000; waited += 100) {
      if (await browser.evaluate<boolean>(`Object.hasOwn(window, 'gh')`)) break;
      await sleep(100);
    }
    await sleep(200);
    transcript.push(`\n===== ${path} on load =====`, ...printed.map(text));
  }

  /** Types an expression into the console, as a person would, and returns what the console echoes. */
  async function type(expression: string): Promise<{ echo: Remote; printed: Printed[] }> {
    const from = printed.length;
    const reply = await browser.send<Evaluated>('Runtime.evaluate', {
      expression,
      includeCommandLineAPI: true,
      replMode: true,
      userGesture: true,
      generatePreview: true,
    });
    if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
    await sleep(50);
    const out = printed.slice(from);
    transcript.push(`\n> ${expression}`, ...out.map(text), `<- ${JSON.stringify(reply.result.value ?? reply.result.description)}`);
    return { echo: reply.result, printed: out };
  }

  beforeAll(async () => {
    server = await serveStatic(DIST);
    browser = await launchChrome();
    browser.onEvent((method, params) => {
      if (method === 'Runtime.consoleAPICalled') printed.push(params as unknown as Printed);
      if (method === 'Network.requestWillBeSent') requests.push((params as { request: { url: string } }).request.url);
      if (method === 'Runtime.exceptionThrown') exceptions.push(JSON.stringify(params));
    });
    await browser.viewport(1440, 900);
  }, 60_000);
  afterAll(async () => {
    if (process.env.CONSOLE_TRANSCRIPT) console.log(transcript.join('\n'));
    await browser?.close();
    await server?.close();
  });

  it('prints the plate and the lists once on load, and nothing else', async () => {
    await open('/');
    expect(printed.map((call) => call.type)).toEqual(['log', 'log']);

    // The plate: ten rows of sixty cells, each a no-break space or a lower half block, every run
    // with its own colours and a fixed-width font (Safari's console prints in a proportional one).
    const [plate, lists] = printed as [Printed, Printed];
    const rows = String(plate.args[0]?.value).replaceAll('%c', '').split('\n');
    expect(rows).toHaveLength(10);
    for (const row of rows) expect(row).toMatch(/^[\u00a0\u2584]{60}$/);
    expect(plate.args.length - 1).toBe(String(plate.args[0]?.value).split('%c').length - 1);
    for (const arg of plate.args.slice(1)) {
      expect(arg.value).toMatch(/^color:#[0-9a-f]{6};background:#[0-9a-f]{6};font-family:Menlo,Consolas,monospace;font-size:13px;line-height:normal;padding:1px 1px (1px|0) 0;margin:-1px -1px (-1px|0) 0$/);
    }

    // The lists: who this is, the contact list, then every command.
    const text = String(lists.args[0]?.value).replaceAll('%c', '');
    expect(text.split('\n')[0]).toBe(`\u2554\u2550 ${site.profile.name} ${'\u2550'.repeat(20 - site.profile.name.length)}\u2557`);
    expect(text).toContain(`\u2551 ${site.profile.role} · ${site.profile.location.display}\n`);
    expect(text).toContain(`\u2551 ${'Email'.padEnd(15)}\u21d2 ${PUBLIC_EMAIL}\n`);
    for (const name of COMMANDS) expect(text, name).toMatch(new RegExp(`^\u2551 ${name} +\u21d2 \\S`, 'm'));
    for (const arg of lists.args.slice(1)) expect(arg.value).toMatch(/(^|;)font-family:Menlo,Consolas,monospace$/);
    expect(exceptions).toEqual([]);

    // Later, still once.
    await sleep(1500);
    expect(printed).toHaveLength(2);
  });

  it('answers every command, as a bare word and under gh, with a string and no error', async () => {
    await open('/');
    requests = [];
    for (const name of COMMANDS) {
      const bare = await type(name);
      expect(bare.echo.type, name).toBe('string');
      expect(bare.printed.length, name).toBeGreaterThan(0);

      const spaced = await type(`gh.${name}`);
      expect(spaced.echo.value, name).toBe(bare.echo.value);
      expect(spaced.printed.map(text), name).toEqual(bare.printed.map(text));
    }
    expect(exceptions).toEqual([]);
    expect(requests).toEqual([]);
  });

  it('prints links for the address the page is on', async () => {
    await open('/');
    const work = await type('work');
    expect(work.echo.value).toBe(`${server.origin}/work/`);
    expect(work.printed.map((call) => call.type)).toEqual(['startGroup', 'log', 'log', 'log', 'log', 'endGroup']);

    const experience = await type('experience');
    expect(experience.printed.map((call) => call.type)).toEqual(['table']);
    const table = text(experience.printed[0] as Printed);
    for (const role of site.roles) expect(table).toContain(`${role.title} | ${role.org} | ${role.dates}`);

    const mcp = await type('mcp');
    expect(mcp.echo.value).toBe(`${server.origin}/mcp`);
    expect(text(mcp.printed[0] as Printed)).toContain(`curl ${server.origin}/mcp -H 'content-type: application/json'`);

    const contact = await type('copy(gh.contact)');
    expect(text(contact.printed[0] as Printed)).toContain(`${'Email'.padEnd(15)}\u21d2 ${PUBLIC_EMAIL}`);
  });

  it('is not run by the console while a name is only being typed', async () => {
    await open('/');
    // Chrome previews an expression as it is typed, and gives up on one that has a side effect.
    for (const expression of ['work', 'gh.resume', 'decode']) {
      const reply = await browser.send<Evaluated>('Runtime.evaluate', { expression, throwOnSideEffect: true, includeCommandLineAPI: true });
      expect(reply.exceptionDetails?.exception?.description, expression).toMatch(/side-effect/);
    }
    // Listing the object does not run the getters either.
    const listed = await browser.send<{ result: { name: string; get?: Remote; value?: Remote }[] }>('Runtime.getProperties', {
      objectId: (await browser.send<Evaluated & { result: { objectId: string } }>('Runtime.evaluate', { expression: 'gh' })).result.objectId,
      ownProperties: true,
    });
    expect(listed.result.filter((p) => p.get).map((p) => p.name)).toEqual(COMMANDS);
    await sleep(100);
    expect(printed).toHaveLength(2);
  });

  it('leaves the names it took free to reuse, and the page as it was', async () => {
    await open('/work/');
    expect(printed.map((call) => call.type)).toEqual(['log', 'log']);

    // On this page the bare word wins over the element with the same id; the element is untouched.
    const decode = await type('decode');
    expect(decode.echo.value).toBe(`${server.origin}/work/`);
    expect(text(decode.printed[0] as Printed)).toContain(`${server.origin}/plate.png carries a message in its least significant bits`);
    expect(await browser.evaluate(`document.getElementById('decode').tagName`)).toBe('BUTTON');
    expect(await browser.evaluate(`document.getElementById('cipher').hasAttribute('data-decoded')`)).toBe(false);

    const before = printed.length;
    expect((await type('work = 5; work')).echo.value).toBe(5);
    expect((await type('var source = "mine"; source')).echo.value).toBe('mine');
    expect((await type('let resume = 1; resume')).echo.value).toBe(1);
    expect(printed).toHaveLength(before);
    expect((await type('gh.work')).echo.value).toBe(`${server.origin}/work/`);
    expect((await type('Object.isFrozen(gh)')).echo.value).toBe(true);
    expect(exceptions).toEqual([]);
  });

  it('prints no email address but the public one', () => {
    const all = transcript.join('\n');
    expect(all).toContain(PUBLIC_EMAIL);
    expect([...new Set(all.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g))]).toEqual([PUBLIC_EMAIL]);
  });
});
