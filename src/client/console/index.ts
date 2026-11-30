/**
 * The console easter egg, for whoever opens the developer tools: the plate from the Work page drawn
 * in coloured cells, then who this is, the contact list and the commands, in the titled boxes of
 * the 2026 site. boot.ts imports this file when the browser is idle and calls init().
 *
 *   gh.work           every command hangs off one frozen object
 *   work              and is also a bare word, where the page leaves that name free
 *   open(gh.source)   each command prints for the reader and returns its link for code
 *
 * Commands are getters, so typing the name is enough. A getter that prints is never run by the
 * console's own lookahead (Chrome previews an expression only while it has no side effects), so
 * nothing appears until Enter is pressed.
 *
 * It stays out of the way: two prints per page load, no network requests, no changes to the page,
 * no errors where a console method is missing, and every name it adds to window can be reassigned
 * or redeclared.
 *
 * The types are written out here (not Window and Console) because the tests load this file
 * without the DOM library. The drawing characters are written as escapes because the content lint
 * (scripts/lint-content.ts) refuses them typed out, in code as in prose.
 */
import { REPO, data } from './data';

/** Loose on purpose: Console's own methods must fit it. */
type Print = (...args: any[]) => void;

export interface ConsoleLike {
  log?: Print;
  table?: Print;
  group?: Print;
  groupEnd?: Print;
}

export interface Host {
  location?: { origin?: string };
  [name: string]: unknown;
}

const NAMESPACE = 'gh';

/**
 * The inks of the boxes, one each in turn: the site's blue as it is, and its cyan, orange and
 * yellow at the same hue but darker. A border is printed on the console's own background, which is
 * white in a light theme and near black in a dark one, and the site's own cyan, orange and yellow
 * are too pale to read on white. Each of these has a contrast of 3:1 or more on both:
 * tests/console.test.ts reads the colours back from what is printed and checks.
 */
const INKS = ['#5b8def', '#1693bc', '#d96900', '#ad8200'] as const;

/**
 * A fixed-width font, for everything here: the plate, the boxes and the columns inside them.
 * Chrome's console prints in one already. Safari's prints messages in the system's proportional
 * font, where a space is narrower than a letter, so nothing lines up unless it asks. Both consoles
 * pass font-family through to a %c style.
 */
const MONO = 'font-family:Menlo,Consolas,monospace';

/** What lets a run of the plate paint a pixel past its cell; plate() says why. The second is for the last row. */
const BLEED = 'padding:1px 1px 1px 0;margin:-1px -1px -1px 0';
const BLEED_LAST = 'padding:1px 1px 0 0;margin:-1px -1px 0 0';

/** The plate is this many cells wide; data.art holds half of them. */
const COLUMNS = 60;

/**
 * The plate as one styled print: the format, then a style for each %c in it.
 *
 * A cell of a fixed-width font is about twice as tall as it is wide, so each cell carries two
 * pixels: the background is the upper one, and a lower half block in the text colour is the one
 * under it. Where both are the same colour the cell is a no-break space, which a console keeps at
 * the end of a line where it may drop an ordinary one. The upper half block would do as well on
 * paper, but in Menlo it stops a little short of the top of its cell and the background shows
 * above it as a hairline.
 *
 * Every cell sets its own background, the plate's paper included, so the picture is the same on a
 * light console and a dark one.
 *
 * Left alone, a console shows hairlines of its own background through the picture: between lines,
 * because a line is a little taller than the font's cell, and between runs, because a cell is not
 * a whole number of pixels wide. So each run is a pixel larger than its cell above, below and to
 * its right (the padding) and takes no more room for it (the margin, which is the same size and
 * negative), and each run paints over the edge of the one before. That holds for both ways a
 * console draws a styled run: Safari's as an inline span, Chrome's as an inline block. The last
 * row has no row below to cover the pixel under it, and does without. The size is 13px because the
 * font's cell is then at least as tall as a line of Chrome's console (seen in its developer tools)
 * and of Safari's (worked out from its stylesheet, not seen).
 */
function plate(): string[] {
  const { inks, half } = data.art;
  const width = COLUMNS / 2;
  const rows = half.length / COLUMNS;
  const ink = (row: number, col: number) => inks[parseInt(half[row * width + Math.min(col, COLUMNS - 1 - col)] as string, 36)];
  const styles: string[] = [];
  let format = '';
  for (let row = 0; row < rows; row++) {
    let last = '';
    for (let col = 0; col < COLUMNS; col++) {
      const top = ink(row * 2, col);
      const bottom = ink(row * 2 + 1, col);
      const style = `color:${bottom};background:${top};${MONO};font-size:13px;line-height:normal;${row < rows - 1 ? BLEED : BLEED_LAST}`;
      if (style !== last) {
        format += '%c';
        styles.push((last = style));
      }
      format += top === bottom ? '\u00a0' : '\u2584';
    }
    if (row < rows - 1) format += '\n';
  }
  return [format, ...styles];
}

/**
 * Titled boxes as one styled print, in the manner of the 2026 site: a double line 25 cells wide
 * with the title set into its top, a bar down the left, and no right-hand side, so a long line
 * runs past the corner and is never cut. The border takes an ink; the title and the text set only
 * their font and so keep the console's own colour, which reads on any theme.
 */
function boxes(sections: [title: string, lines: string[]][], first = 0): string[] {
  const styles: string[] = [];
  const format = sections
    .map(([title, lines], i) => {
      const edge = `color:${INKS[(first + i) % INKS.length]};font-weight:bold;${MONO}`;
      styles.push(edge, MONO, edge, ...lines.flatMap(() => [edge, MONO]), edge);
      return (
        `%c\u2554\u2550 %c${title} %c${'\u2550'.repeat(Math.max(1, 20 - title.length))}\u2557\n` +
        lines.map((line) => `%c\u2551 %c${line}\n`).join('') +
        `%c\u255a${'\u2550'.repeat(23)}\u255d`
      );
    })
    .join('\n\n');
  return [format, ...styles];
}

/** A label, an arrow and a value: the rows of a box, lined up. */
const pair = (label: string, value: string) => `${label.padEnd(15)}\u21d2 ${value}`;

/**
 * Names that are never taken as bare words even when window has no such property of its own.
 * Some browsers keep window's members on its prototype, and Safari's console helpers win over
 * page globals of the same name.
 */
const RESERVED = 'open close stop print find focus name status top parent self origin event history keys values dir table clear copy inspect profile debug'.split(' ');

/** Whether a command may also be a bare word on this window. */
export function canAlias(host: Host, name: string): boolean {
  return !Object.hasOwn(host, name) && !RESERVED.includes(name);
}

export function init(host: Host = globalThis as unknown as Host, con: ConsoleLike | undefined = globalThis.console): void {
  try {
    // Once per window, and never over a name that is already there.
    if (Object.hasOwn(host, NAMESPACE)) return;

    /** Prints with the method asked for, or with log where a console lacks it. Never throws. */
    const say = (method: keyof ConsoleLike, ...args: unknown[]) => {
      try {
        const print = con?.[method] ?? (method === 'groupEnd' ? undefined : con?.log);
        if (typeof print === 'function') print.apply(con, args);
      } catch {
        // A console that cannot print is not this page's problem.
      }
    };
    const url = (path: string) => (host.location?.origin || data.origin) + path;
    const aliased: string[] = [];
    const typed = (name: string) => (aliased.includes(name) ? name : `${NAMESPACE}.${name}`);

    /** The contact box: printed on load, and again by the contact command. */
    const contact = (): [string, string[]] => [
      'Contact',
      [pair('Email', data.email), pair('Meeting', url('/contact/')), pair('GitHub', data.github), pair('LinkedIn', data.linkedin)],
    ];

    const commands: Record<string, [about: string, run: () => string]> = {
      work: [
        'selected projects',
        () => {
          say('group', 'Selected work');
          for (const [name, stack, link, aside] of data.projects) say('log', `${name}: ${stack}\n${aside ? aside + '\n' : ''}${link}`);
          say('groupEnd');
          return url('/work/');
        },
      ],
      experience: [
        'roles and education',
        () => {
          say('table', data.history.map(([what, where, when]) => ({ what, where, when })));
          return url('/experience/');
        },
      ],
      contact: [
        'email and links',
        () => {
          say('log', ...boxes([contact()], 1));
          return data.email;
        },
      ],
      resume: [
        'the resume, on one page',
        () => {
          say('log', `The resume, on one page: ${url('/resume/')}`);
          return url('/resume/');
        },
      ],
      source: [
        'the code for this site',
        () => {
          say('log', `The code for this site: ${REPO}`);
          return REPO;
        },
      ],
      mcp: [
        'the MCP server, for agents',
        () => {
          const endpoint = url('/mcp');
          say(
            'log',
            `MCP server (Streamable HTTP): ${endpoint}\n\n` +
              `curl ${endpoint} -H 'content-type: application/json' -H 'accept: application/json, text/event-stream' ` +
              `-d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}'`,
          );
          return endpoint;
        },
      ],
      decode: [
        'a hint about what is hidden here',
        () => {
          say(
            'log',
            `Two things are hidden on the Work page: ${url('/work/')}\n` +
              `1. ${data.cipher[0]} ${data.cipher[1]} Or press ${data.cipher[2]}.\n` +
              `2. ${url(data.plate)} carries a message in its least significant bits.\n` +
              `   The ${data.projects[0]?.[0]} reads it: ${data.projects[0]?.[2]}`,
          );
          return url('/work/');
        },
      ],
    };

    const api: Record<string, string> = {};
    for (const [name, [, get]] of Object.entries(commands)) {
      Object.defineProperty(api, name, { get, enumerable: true });
      if (canAlias(host, name)) {
        Object.defineProperty(host, name, {
          get,
          // Assigning to the name takes it back: it becomes an ordinary property again.
          set: (value: unknown) => void Object.defineProperty(host, name, { value, writable: true, enumerable: true, configurable: true }),
          configurable: true,
        });
        aliased.push(name);
      }
    }
    Object.defineProperty(host, NAMESPACE, { value: Object.freeze(api), writable: true, configurable: true });

    say('log', ...plate());
    say(
      'log',
      ...boxes([
        [data.name, [data.line]],
        contact(),
        [
          'Commands',
          [
            ...Object.entries(commands).map(([name, [about]]) => pair(typed(name), about)),
            'Type one and press Enter. Each returns a value:',
            `open(${NAMESPACE}.source), copy(${NAMESPACE}.contact)`,
          ],
        ],
      ]),
    );
  } catch {
    // An easter egg must never be the reason a page logs an error.
  }
}
