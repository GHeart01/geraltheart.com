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
import { ART_HEIGHT, ART_WIDTH, plateArt } from '../scripts/plate-art';
import { PUBLIC_EMAIL, lintText } from '../scripts/lint-content';
import { REPO, data } from '../src/client/console/data';
import { canAlias, init, type ConsoleLike, type Host } from '../src/client/console/index';

const COMMANDS = ['work', 'experience', 'contact', 'resume', 'source', 'mcp', 'decode'];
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

/**
 * A style that asks for a fixed-width font. Safari's console prints messages in the system's
 * proportional font, so anything drawn or lined up in columns has to ask.
 */
const MONOSPACE = /(?:^|;)font-family:[^;]*\bmonospace(?:;|$)/;

// The drawing characters, written as escapes because the content lint refuses them typed out:
// the lower half block and the no-break space of the plate, the double-line box, the arrow.
const LOWER = '\u2584';
const NBSP = '\u00a0';
const ARROW = '\u21d2';
const DRAWING = /[\u2550-\u255d\u2584\u21d2]/g;

/** A styled print as a reader sees it: the text with the %c marks taken out. */
const seen = (call: Call | undefined): string => String(call?.[1]).replaceAll('%c', '');
/** The styles of a styled print, one for each %c. */
function stylesOf(call: Call | undefined): string[] {
  const [, format, ...styles] = call as [string, string, ...string[]];
  expect(format.startsWith('%c')).toBe(true);
  expect(styles).toHaveLength(format.split('%c').length - 1);
  return styles;
}

// A titled box as the 2026 site drew it: 25 columns, no right-hand side, text free to run past it.
const boxTop = (title: string) => `\u2554\u2550 ${title} ${'\u2550'.repeat(20 - title.length)}\u2557`;
const BOX_BOTTOM = `\u255a${'\u2550'.repeat(23)}\u255d`;
const boxLine = (text: string) => `\u2551 ${text}`;
const boxPair = (label: string, value: string) => boxLine(`${label.padEnd(15)}${ARROW} ${value}`);
const contactBox = (origin: string) => [
  boxTop('Contact'),
  boxPair('Email', PUBLIC_EMAIL),
  boxPair('Meeting', `${origin}/contact/`),
  boxPair('GitHub', site.profile.github.href),
  boxPair('LinkedIn', site.profile.linkedin.href),
  BOX_BOTTOM,
];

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
      art: plateArt(),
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

  it('include the plate, drawn again from the drawing of public/plate.png', () => {
    expect(data.art).toEqual(plateArt());
    // The paper first, and the colour where the two centre vaults overprint among the rest.
    expect(data.art.inks[0]).toBe('#f6f1e6');
    expect(data.art.half).toHaveLength((ART_WIDTH / 2) * ART_HEIGHT);
  });

  it('keep the disclaimer on MakinoMCP', () => {
    expect(data.projects.find(([name]) => name === 'MakinoMCP')?.[3]).toBe('Not made or endorsed by Makino.');
  });
});

describe('console: on load', () => {
  it('prints the plate and the lists, once', () => {
    const host = fakeWindow();
    const { con, calls } = recorder();
    init(host, con);
    init(host, con);
    init(host, con);
    expect(calls).toHaveLength(2);
    expect(calls.every(([method]) => method === 'log')).toBe(true);
  });

  it('draws the plate pixel for pixel: two to a cell, on its own paper', () => {
    const { banner } = started();
    const styles = stylesOf(banner[0]);
    const runs = String(banner[0]?.[1]).split('%c').slice(1);

    // Read the picture back from what was printed.
    const top: string[][] = [[]];
    const bottom: string[][] = [[]];
    runs.forEach((run, i) => {
      const row = top.length;
      const style = /^color:(#[0-9a-f]{6});background:(#[0-9a-f]{6});font-family:[^;]*\bmonospace;font-size:13px;line-height:normal;padding:1px 1px (1px|0) 0;margin:-1px -1px (-1px|0) 0$/.exec(
        styles[i] ?? '',
      );
      expect(style, styles[i]).not.toBeNull();
      for (const char of run) {
        if (char === '\n') {
          top.push([]);
          bottom.push([]);
          continue;
        }
        // Every cell sets its background, so the plate looks the same on a light and a dark console.
        expect([NBSP, LOWER]).toContain(char);
        top.at(-1)?.push(style?.[2] ?? '');
        bottom.at(-1)?.push(char === LOWER ? (style?.[1] ?? '') : (style?.[2] ?? ''));
      }
      // Each run paints a pixel past its cell and takes no room for it, so that no line of the
      // console shows through; the last row has nothing below to cover that pixel, and does without.
      expect([style?.[3], style?.[4]], `run ${i}`).toEqual(row === ART_HEIGHT / 2 ? ['0', '0'] : ['1px', '-1px']);
    });

    const { inks, half } = plateArt();
    const pixel = (row: number, col: number) => inks[parseInt(half[row * (ART_WIDTH / 2) + Math.min(col, ART_WIDTH - 1 - col)] ?? '', 36)];
    expect(top).toHaveLength(ART_HEIGHT / 2);
    top.forEach((cells, row) => {
      expect(cells, `row ${row}`).toEqual(Array.from({ length: ART_WIDTH }, (_, col) => pixel(row * 2, col)));
      expect(bottom[row], `row ${row}`).toEqual(Array.from({ length: ART_WIDTH }, (_, col) => pixel(row * 2 + 1, col)));
    });
  });

  it('prints who this is, the contact list and every command, in titled boxes', () => {
    const { banner } = started();
    expect(seen(banner[1]).split('\n')).toEqual([
      boxTop(site.profile.name),
      boxLine(`${site.profile.role} · ${site.profile.location.display}`),
      BOX_BOTTOM,
      '',
      ...contactBox(ORIGIN),
      '',
      boxTop('Commands'),
      boxPair('work', 'selected projects'),
      boxPair('experience', 'roles and education'),
      boxPair('contact', 'email and links'),
      boxPair('resume', 'the resume, on one page'),
      boxPair('source', 'the code for this site'),
      boxPair('mcp', 'the MCP server, for agents'),
      boxPair('decode', 'a hint about what is hidden here'),
      boxLine('Type one and press Enter. Each returns a value:'),
      boxLine('open(gh.source), copy(gh.contact)'),
      BOX_BOTTOM,
    ]);
  });

  it('draws each box in an ink that reads on a light and on a dark console, and leaves the text to the console', () => {
    const { banner } = started();
    const styles = stylesOf(banner[1]);
    const inks = new Set<string>();
    for (const style of styles) {
      const border = /^color:(#[0-9a-f]{6});font-weight:bold;font-family:/.exec(style)?.[1];
      // Text sets a font and nothing else, so it takes the console's own colour.
      if (border) inks.add(border);
      else expect(style).toMatch(/^font-family:[^;]*\bmonospace$/);
    }
    expect(inks.size).toBe(3);
    // A border sets no background, so each ink is judged against the console's own.
    for (const ink of inks) for (const background of CONSOLES) expect(contrast(ink, background), `${ink} on ${background}`).toBeGreaterThanOrEqual(3);
  });

  it('asks for a fixed-width font in everything it draws, because Safari prints in a proportional one', () => {
    const { gh, calls, banner } = started();
    void gh.contact;
    expect(calls).toHaveLength(1);
    for (const call of [...banner, ...calls]) for (const style of stylesOf(call)) expect(style).toMatch(MONOSPACE);
  });

  it('has no help command: the list is printed on load', () => {
    const { host, gh } = started();
    expect('help' in gh).toBe(false);
    expect(Object.hasOwn(host, 'help')).toBe(false);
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
    expect(canAlias({}, 'work')).toBe(true);
    expect(canAlias({ work: undefined }, 'work')).toBe(false);
    for (const name of ['open', 'close', 'name', 'status', 'history', 'top', 'print', 'find', 'stop', 'copy', 'clear', 'table', 'dir', 'keys', 'values', 'inspect']) {
      expect(canAlias({}, name), name).toBe(false);
    }
  });

  it('skip a name the page already uses, and the list says how to reach that command', () => {
    const mine = () => 'the page owns this';
    const { host, gh, banner } = started({ resume: mine, work: 1 });
    expect(host.resume).toBe(mine);
    expect(host.work).toBe(1);

    const listing = seen(banner[1]).split('\n');
    expect(listing).toContain(boxPair('gh.work', 'selected projects'));
    expect(listing).toContain(boxPair('gh.resume', 'the resume, on one page'));
    expect(listing).toContain(boxPair('contact', 'email and links'));
    expect(gh.work).toBe(`${ORIGIN}/work/`);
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
    expect(delete host.resume).toBe(true);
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
    expect(calls).toHaveLength(1);
    expect(seen(calls[0]).split('\n')).toEqual(contactBox(ORIGIN));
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
    // The plate and the borders are drawing, not prose: the owner asked for them on 2026-11-29.
    expect(lintText('console.txt', text.replace(DRAWING, ''))).toEqual([]);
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
    // The plate and the code that draws it took this from 2200 on 2026-11-29.
    expect(bytes).toBeLessThanOrEqual(2700);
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
