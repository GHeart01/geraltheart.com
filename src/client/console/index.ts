/**
 * The console easter egg: a banner, and a few commands for whoever opens the developer tools.
 * boot.ts imports this file when the browser is idle and calls init().
 *
 *   gh.help           every command hangs off one frozen object
 *   help              and is also a bare word, where the page leaves that name free
 *   open(gh.source)   each command prints for the reader and returns its link for code
 *
 * Commands are getters, so typing the name is enough. A getter that prints is never run by the
 * console's own lookahead (Chrome previews an expression only while it has no side effects), so
 * nothing appears until Enter is pressed.
 *
 * It stays out of the way: one banner per page load, no network requests, no changes to the page,
 * no errors where a console method is missing, and every name it adds to window can be reassigned
 * or redeclared.
 *
 * The types are written out here (not Window and Console) because the tests load this file
 * without the DOM library.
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
 * The banner's four inks: the site's blue as it is, and its cyan, orange and yellow at the same hue
 * but darker. The banner is printed on the console's own background, which is white in a light
 * theme and near black in a dark one, and the site's own cyan, orange and yellow are too pale to
 * read on white. Each of these has a contrast of 3:1 or more on both: tests/console.test.ts reads
 * the colours back from what is printed and checks.
 */
const INKS = ['#5b8def', '#1693bc', '#d96900', '#ad8200'] as const;

/** The one place both colours are set: the word to type, in the site's ink on its yellow. */
const CHIP = 'color:#1a1c27;background:#ffcf3f';

/**
 * "GERALT HEART" in figlet's Small font, generated once (figlet 1.13.0, not a dependency).
 * One row per ink.
 */
const BANNER = [
  '  ___ ___ ___    _   _  _____   _  _ ___   _   ___ _____',
  ' / __| __| _ \\  /_\\ | ||_   _| | || | __| /_\\ | _ \\_   _|',
  '| (_ | _||   / / _ \\| |__| |   | __ | _| / _ \\|   / | |',
  ' \\___|___|_|_\\/_/ \\_\\____|_|   |_||_|___/_/ \\_\\_|_\\ |_|',
] as const;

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

    const commands: Record<string, [about: string, run: () => string]> = {
      help: [
        'this list',
        () => {
          const list = Object.entries(commands);
          say(
            'log',
            list.map(([name, [about]]) => typed(name).padEnd(14) + about).join('\n') +
              `\n\nEach returns a value: open(${NAMESPACE}.source), copy(${NAMESPACE}.contact)`,
          );
          return `${list.length} commands`;
        },
      ],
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
          say('log', `Email     ${data.email}\nMeeting   ${url('/contact/')}\nGitHub    ${data.github}\nLinkedIn  ${data.linkedin}`);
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

    say('log', BANNER.map((row) => `%c${row}`).join('\n'), ...INKS.map((ink) => `color:${ink};font-weight:bold`));
    say('log', `${data.name} · ${data.line}\nType %c ${typed('help')} %c and press Enter.`, CHIP, '');
  } catch {
    // An easter egg must never be the reason a page logs an error.
  }
}
