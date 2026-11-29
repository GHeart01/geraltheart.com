/**
 * The console easter egg, run against a fake window and a fake console. What it does in a real
 * console is in tests/console.browser.test.ts.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { site } from '../content/site';
import { DIST } from '../scripts/build';
import { PUBLIC_EMAIL, lintText } from '../scripts/lint-content';
import { REPO, data } from '../src/client/console/data';
import { canAlias, init, type ConsoleLike, type Host } from '../src/client/console/index';

const COMMANDS = ['help', 'work', 'experience', 'contact', 'resume', 'source', 'mcp', 'decode'];
const ORIGIN = 'https://example.test';

type Call = [method: string, ...args: unknown[]];

/** A console that records what it is asked to print. */
function recorder(methods: (keyof ConsoleLike)[] = ['log', 'table', 'group', 'groupEnd']) {
  const calls: Call[] = [];
  const con: ConsoleLike = {};
  for (const method of methods) con[method] = (...args: unknown[]) => void calls.push([method, ...args]);
  return { con, calls };
}

/** A window with nothing on it but its address. */
const fakeWindow = (extra: Record<string, unknown> = {}): Host => ({ location: { origin: ORIGIN }, ...extra });

/** Starts the egg on a fresh window and forgets the banner, so `calls` holds only what commands print. */
function started(extra: Record<string, unknown> = {}) {
  const host = fakeWindow(extra);
  const { con, calls } = recorder();
  init(host, con);
  const banner = calls.splice(0);
  const gh = host.gh as Record<string, string>;
  return { host, gh, calls, banner };
}

/** Every piece of text in a set of console calls, tables included. */
const textOf = (calls: Call[]) => JSON.stringify(calls);

// WCAG relative luminance and contrast ratio.
const channel = (c: number) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
const luminance = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  return 0.2126 * channel(n >> 16) + 0.7152 * channel((n >> 8) & 255) + 0.0722 * channel(n & 255);
};
const contrast = (a: string, b: string) => {
  const [hi = 0, lo = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
/**
 * Console backgrounds. The first three are white and what Chrome's developer tools computed for
 * their own console on 2026-11-29: rgb(253, 252, 251) in the light theme and rgb(40, 40, 40) in the
 * dark one. The last two stand for the dark themes of Firefox and Safari and were not measured.
 */
const CONSOLES = ['#ffffff', '#fdfcfb', '#282828', '#232327', '#363636'];

describe('console: the facts it prints', () => {
  it('are the ones in content/site.ts', () => {
    const { profile, projects, roles, education, cipher } = site;
    expect(data).toEqual({
      origin: site.origin,
      name: profile.name,
      line: `${profile.role} · ${profile.location.display}`,
      email: profile.email,
      github: profile.github.href,
      linkedin: profile.linkedin.href,
      projects: projects.map((p) => [p.name, p.stack.join(', '), p.links[0]?.href, ...(p.aside ? [p.aside] : [])]),
      history: [...roles.map((r) => [r.title, r.org, r.dates]), ...education.map((e) => [e.degree, e.school, e.dates])],
      cipher: [cipher.caption, cipher.pointerHint, cipher.button],
      plate: cipher.imageLink.href,
    });
  });

  it('name the decoder first, because the decode command points at it', () => {
    expect(data.projects[0]?.[0]).toBe('Steganography Decoder');
    expect(data.projects[0]?.[2]).toBe(site.cipher.decoderLink.href);
  });

  it('use the public email address and no other', () => {
    expect(data.email).toBe(PUBLIC_EMAIL);
    expect(REPO).toMatch(/^https:\/\/github\.com\/GHeart01\//);
  });

  it('keep the disclaimer on MakinoMCP', () => {
    expect(data.projects.find(([name]) => name === 'MakinoMCP')?.[3]).toBe('Not made or endorsed by Makino.');
  });
});

describe('console: on load', () => {
  it('prints the banner, who this is and the hint, once', () => {
    const host = fakeWindow();
    const { con, calls } = recorder();
    init(host, con);
    init(host, con);
    init(host, con);
    expect(calls).toHaveLength(2);
    expect(calls.every(([method]) => method === 'log')).toBe(true);

    const [, art, ...styles] = calls[0] as [string, string, ...string[]];
    const rows = art.split('\n');
    expect(rows).toHaveLength(4);
    expect(rows.every((row) => row.startsWith('%c'))).toBe(true);
    expect(Math.max(...rows.map((row) => row.length))).toBeLessThanOrEqual(60);
    expect(styles).toHaveLength(4);

    const [, hint, ...chip] = calls[1] as [string, string, ...string[]];
    expect(hint).toBe(`${site.profile.name} · ${site.profile.role} · ${site.profile.location.display}\nType %c help %c and press Enter.`);
    expect(chip).toHaveLength(2);
    expect(chip[1]).toBe('');
  });

  it('prints the banner in four inks that read on a light and on a dark console', () => {
    const { banner } = started();
    const styles = (banner[0] as string[]).slice(2);
    const inks = styles.map((style) => /^color:(#[0-9a-f]{6});font-weight:bold$/.exec(style)?.[1] ?? '');
    expect(new Set(inks).size).toBe(4);
    // The banner sets no background, so each ink is judged against the console's own.
    for (const ink of inks) for (const background of CONSOLES) expect(contrast(ink, background), `${ink} on ${background}`).toBeGreaterThanOrEqual(3);

    // The word to type sets both colours, so it reads the same everywhere.
    const chip = /^color:(#[0-9a-f]{6});background:(#[0-9a-f]{6})$/.exec(String(banner[1]?.[2]));
    expect(contrast(chip?.[1] ?? '', chip?.[2] ?? '')).toBeGreaterThanOrEqual(7);
  });

  it('puts one frozen object on the window, and a bare word for each command', () => {
    const { host, gh } = started();
    expect(Object.isFrozen(gh)).toBe(true);
    expect(Object.keys(gh)).toEqual(COMMANDS);
    expect(Object.keys(host)).toEqual(['location']);
    for (const name of COMMANDS) expect(typeof Object.getOwnPropertyDescriptor(host, name)?.get).toBe('function');
  });

  it('does nothing at all where the namespace is already taken', () => {
    const host = fakeWindow({ gh: 'something else' });
    const { con, calls } = recorder();
    init(host, con);
    expect(calls).toEqual([]);
    expect(host.gh).toBe('something else');
    expect(Object.getOwnPropertyNames(host).sort()).toEqual(['gh', 'location']);
  });
});

describe('console: bare words', () => {
  it('are refused for names the window has and for names browsers or consoles use', () => {
    expect(canAlias({}, 'help')).toBe(true);
    expect(canAlias({ help: undefined }, 'help')).toBe(false);
    for (const name of ['open', 'close', 'name', 'status', 'history', 'top', 'print', 'find', 'stop', 'copy', 'clear', 'table', 'dir', 'keys', 'values', 'inspect']) {
      expect(canAlias({}, name), name).toBe(false);
    }
  });

  it('skip a name the page already uses, and the help says how to reach that command', () => {
    const mine = () => 'the page owns this';
    const { host, gh, calls, banner } = started({ help: mine, work: 1 });
    expect(host.help).toBe(mine);
    expect(host.work).toBe(1);
    expect(String(banner[1]?.[1])).toContain('Type %c gh.help %c');

    expect(gh.help).toBe('8 commands');
    const listing = String(calls[0]?.[1]);
    expect(listing).toMatch(/^gh\.help +this list$/m);
    expect(listing).toMatch(/^gh\.work +selected projects$/m);
    expect(listing).toMatch(/^contact +email and links$/m);
  });

  it('take a name that is only inherited, such as an element with that id', () => {
    // On the Work page window.decode is the Decode button, through the window's prototype chain.
    const host = Object.create({ decode: 'an element' }) as Host;
    const { con } = recorder();
    init(host, con);
    expect(Object.hasOwn(host, 'decode')).toBe(true);
    expect(typeof host.decode).toBe('string');
  });

  it('can be assigned to, which turns the name back into an ordinary property', () => {
    const { host, gh, calls } = started();
    host.work = 42;
    expect(host.work).toBe(42);
    expect(Object.getOwnPropertyDescriptor(host, 'work')).toEqual({ value: 42, writable: true, enumerable: true, configurable: true });
    expect(calls).toEqual([]);
    // The command is still there under the namespace.
    expect(gh.work).toBe(`${ORIGIN}/work/`);
    expect(delete host.help).toBe(true);
  });
});

describe('console: commands', () => {
  it('each print something and return a short string, never undefined', () => {
    const { host, gh, calls } = started();
    for (const name of COMMANDS) {
      const before = calls.length;
      const value = gh[name];
      expect(typeof value, name).toBe('string');
      expect(String(value).length, name).toBeGreaterThan(0);
      expect(String(value).length, name).toBeLessThanOrEqual(80);
      expect(calls.length, name).toBeGreaterThan(before);
      // The bare word is the same command.
      expect(host[name], name).toBe(value);
    }
  });

  it('list themselves under help', () => {
    const { gh, calls } = started();
    expect(gh.help).toBe('8 commands');
    const listing = String(calls[0]?.[1]);
    for (const name of COMMANDS) expect(listing).toMatch(new RegExp(`^${name} +\\S`, 'm'));
  });

  it('print the projects as one group, with the Makino disclaimer', () => {
    const { gh, calls } = started();
    expect(gh.work).toBe(`${ORIGIN}/work/`);
    expect(calls.map(([method]) => method)).toEqual(['group', 'log', 'log', 'log', 'log', 'groupEnd']);
    const text = textOf(calls);
    for (const project of site.projects) {
      expect(text).toContain(project.name);
      expect(text).toContain(project.links[0]?.href);
    }
    expect(String(calls[2]?.[1])).toBe('MakinoMCP: .NET, MCP, SQL Server, GitHub Actions\nNot made or endorsed by Makino.\nhttps://gheart01.github.io/Machine_Companion/');
  });

  it('print roles and education as a table', () => {
    const { gh, calls } = started();
    expect(gh.experience).toBe(`${ORIGIN}/experience/`);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.[0]).toBe('table');
    const rows = calls[0]?.[1] as Record<string, string>[];
    expect(rows).toHaveLength(site.roles.length + site.education.length);
    expect(rows[0]).toEqual({ what: site.roles[0]?.title, where: site.roles[0]?.org, when: site.roles[0]?.dates });
  });

  it('print the public email, the form and the two profiles for contact', () => {
    const { gh, calls } = started();
    expect(gh.contact).toBe(PUBLIC_EMAIL);
    expect(String(calls[0]?.[1]).split('\n')).toEqual([
      `Email     ${PUBLIC_EMAIL}`,
      `Meeting   ${ORIGIN}/contact/`,
      `GitHub    ${site.profile.github.href}`,
      `LinkedIn  ${site.profile.linkedin.href}`,
    ]);
  });

  it('point at the resume page and the repository', () => {
    const { gh, calls } = started();
    expect(gh.resume).toBe(`${ORIGIN}/resume/`);
    expect(gh.source).toBe(REPO);
    expect(textOf(calls)).toContain(`${ORIGIN}/resume/`);
    expect(textOf(calls)).toContain(REPO);
  });

  it('print the MCP endpoint and one curl line that is a valid JSON-RPC request', () => {
    const { gh, calls } = started();
    expect(gh.mcp).toBe(`${ORIGIN}/mcp`);
    const text = String(calls[0]?.[1]);
    const curl = text.split('\n').filter((line) => line.startsWith('curl '));
    expect(curl).toHaveLength(1);
    expect(curl[0]).toContain(`curl ${ORIGIN}/mcp `);
    expect(curl[0]).toContain(`-H 'content-type: application/json'`);
    expect(curl[0]).toContain(`-H 'accept: application/json, text/event-stream'`);
    const body = /-d '([^']+)'$/.exec(curl[0] ?? '')?.[1] ?? '';
    expect(JSON.parse(body)).toEqual({ jsonrpc: '2.0', id: 1, method: 'tools/list' });
  });

  it('hint at both hidden messages for decode', () => {
    const { gh, calls } = started();
    expect(gh.decode).toBe(`${ORIGIN}/work/`);
    const text = String(calls[0]?.[1]);
    expect(text).toContain(site.cipher.caption);
    expect(text).toContain(`press ${site.cipher.button}`);
    expect(text).toContain(`${ORIGIN}${site.cipher.imageLink.href} carries a message in its least significant bits`);
    expect(text).toContain(`The ${site.projects[0]?.name} reads it: ${site.cipher.decoderLink.href}`);
    // A hint, not the answer.
    expect(text).not.toContain(site.cipher.note);
  });

  it('use the public address where the window has none', () => {
    const host: Host = {};
    const { con } = recorder();
    init(host, con);
    expect((host.gh as Record<string, string>).resume).toBe(`${site.origin}/resume/`);
  });
});

describe('console: safe and quiet', () => {
  const throwing = () => {
    throw new Error('this console is broken');
  };
  const consoles: [string, ConsoleLike | undefined][] = [
    ['no console', undefined],
    ['an empty console', {}],
    ['a console with log only', recorder(['log']).con],
    ['a console without log', recorder(['table', 'group', 'groupEnd']).con],
    ['a console whose methods throw', { log: throwing, table: throwing, group: throwing, groupEnd: throwing }],
    ['a console whose methods are not functions', { log: 1, table: 'x' } as unknown as ConsoleLike],
  ];

  it.each(consoles)('starts and runs every command with %s', (_label, con) => {
    const host = fakeWindow();
    expect(() => init(host, con)).not.toThrow();
    const gh = host.gh as Record<string, string>;
    for (const name of COMMANDS) {
      expect(typeof gh[name], name).toBe('string');
      expect(typeof host[name], name).toBe('string');
    }
  });

  it('falls back to log where table or group is missing', () => {
    const host = fakeWindow();
    const { con, calls } = recorder(['log']);
    init(host, con);
    calls.splice(0);
    const gh = host.gh as Record<string, string>;
    void gh.experience;
    void gh.work;
    expect(calls.every(([method]) => method === 'log')).toBe(true);
    expect(Array.isArray(calls[0]?.[1])).toBe(true);
    expect(calls[1]?.[1]).toBe('Selected work');
    expect(calls).toHaveLength(1 + 1 + site.projects.length);
  });

  it('does not throw on a window that cannot take new properties', () => {
    const { con, calls } = recorder();
    expect(() => init(Object.freeze(fakeWindow()), con)).not.toThrow();
    expect(calls).toEqual([]);
  });

  it('prints no email address but the public one, and nothing the content lint refuses', () => {
    const { host, gh, calls, banner } = started();
    const returned = COMMANDS.map((name) => gh[name]);
    void COMMANDS.map((name) => host[name]);

    // Everything printed, as the lines a reader sees.
    const strings: string[] = [];
    const collect = (value: unknown): void => {
      if (typeof value === 'string') strings.push(value);
      else if (value && typeof value === 'object') Object.values(value).forEach(collect);
    };
    collect([banner, calls, returned]);
    const text = strings.join('\n');
    expect(text.split('\n').length).toBeGreaterThan(60);

    expect([...new Set(text.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g))]).toEqual([PUBLIC_EMAIL]);
    // The rules of scripts/lint-content.ts for prose: phone numbers, other addresses, em dashes and
    // decorative symbols, model numbers, headcounts.
    expect(lintText('console.txt', text)).toEqual([]);
  });

  it('touches nothing on the window but its own names', () => {
    const host = fakeWindow();
    const seen: string[] = [];
    const watched = new Proxy(host, {
      get(target, key, receiver) {
        if (typeof key === 'string') seen.push(key);
        return Reflect.get(target, key, receiver);
      },
    });
    const { con } = recorder();
    init(watched, con);
    for (const name of COMMANDS) void (watched.gh as Record<string, string>)[name];
    // location is read for the links. Nothing else: no fetch, no document, no storage.
    expect([...new Set(seen)].sort()).toEqual(['gh', 'location']);
  });
});

describe('console: the built file', () => {
  const dir = join(DIST, 'assets');
  const files = readdirSync(dir).filter((f) => /^console-[A-Z0-9]+\.js$/.test(f));

  it('is one small file of its own', () => {
    expect(files).toHaveLength(1);
    const bytes = gzipSync(readFileSync(join(dir, files[0] ?? '')), { level: 9 }).length;
    expect(bytes).toBeGreaterThan(500);
    expect(bytes).toBeLessThanOrEqual(2200);
  });

  it('asks for nothing over the network and imports nothing', () => {
    const js = readFileSync(join(dir, files[0] ?? ''), 'utf8');
    expect(js).not.toMatch(/\bfetch\b|XMLHttpRequest|sendBeacon|WebSocket|EventSource|\bimport\b|document\.|localStorage|cookie/);
    expect(js).toMatch(/export\{[^}]*\binit\b[^}]*\}/);
  });

  it('is loaded by the boot file, and only when the browser is idle', () => {
    const boot = readdirSync(dir).find((f) => /^boot-[A-Z0-9]+\.js$/.test(f)) ?? '';
    const js = readFileSync(join(dir, boot), 'utf8');
    expect(js).toContain(`import("./${files[0]}")`);
    expect(js).toMatch(/requestIdleCallback/);
  });
});
