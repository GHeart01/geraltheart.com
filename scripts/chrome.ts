/**
 * A local headless Chrome, driven over the DevTools protocol, and a static file server for dist/.
 * Used by scripts/render-public.ts (the resume PDF, the share image, the icons) and by
 * tests/browser.test.ts. Nothing here runs in the build or on Cloudflare.
 *
 * Chrome is looked for in CHROME_PATH and then in the usual install locations. chromePath()
 * returns null when there is none, and callers skip their work.
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { extname, join, normalize, sep } from 'node:path';

const CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
];

export function chromePath(): string | null {
  const fromEnv = process.env.CHROME_PATH;
  if (fromEnv) return existsSync(fromEnv) ? fromEnv : null;
  return CANDIDATES.find((p) => existsSync(p)) ?? null;
}

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.md': 'text/markdown; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.pdf': 'application/pdf',
};

export interface StaticServer {
  origin: string;
  close(): Promise<void>;
}

/** Serves a built site the way Cloudflare does: /work/ is work/index.html, a miss is 404.html. */
export async function serveStatic(dir: string): Promise<StaticServer> {
  const server = createServer((request, response) => {
    void (async () => {
      const path = decodeURIComponent(new URL(request.url ?? '/', 'http://local').pathname);
      let file = normalize(join(dir, path));
      if (file !== dir && !file.startsWith(dir + sep)) file = join(dir, '404.html');
      if (path.endsWith('/')) file = join(file, 'index.html');
      let status = 200;
      if (!existsSync(file) || !statSync(file).isFile()) {
        file = join(dir, '404.html');
        status = 404;
      }
      try {
        const body = await readFile(file);
        response.writeHead(status, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-store' });
        response.end(body);
      } catch {
        response.writeHead(404).end();
      }
    })();
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const { port } = server.address() as AddressInfo;
  return {
    origin: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => done());
      }),
  };
}

type Params = Record<string, unknown>;

export interface Browser {
  /** One DevTools protocol command. Rejects when Chrome answers with an error. */
  send<T = Record<string, unknown>>(method: string, params?: Params): Promise<T>;
  /** Evaluates an expression in the page and returns its value. Promises are awaited. */
  evaluate<T = unknown>(expression: string): Promise<T>;
  /** Sets the viewport. Below 641px it is a phone: mobile metrics and touch. */
  viewport(width: number, height: number): Promise<void>;
  /** Navigates, waits for the load event and for the fonts, then for `settle` milliseconds. */
  goto(url: string, settle?: number): Promise<void>;
  /** Calls the listener for every DevTools protocol event, such as Network.requestWillBeSent. */
  onEvent(listener: (method: string, params: Record<string, unknown>) => void): void;
  /** A PNG of the viewport, or of the whole page. */
  screenshot(fullPage?: boolean): Promise<Buffer>;
  close(): Promise<void>;
}

export const sleep = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export async function launchChrome(): Promise<Browser> {
  const path = chromePath();
  if (!path) throw new Error('No Chrome found. Set CHROME_PATH to a Chrome or Chromium binary.');
  const profile = mkdtempSync(join(tmpdir(), 'site-chrome-'));
  const chrome = spawn(
    path,
    [
      '--headless=new',
      '--disable-gpu',
      '--hide-scrollbars',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-component-update',
      '--disable-sync',
      '--disable-default-apps',
      '--disable-extensions',
      '--window-size=1440,900',
      '--remote-debugging-port=0',
      `--user-data-dir=${profile}`,
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  );
  const exited = new Promise<void>((done) => chrome.once('exit', () => done()));

  // Chrome prints the address of its DevTools endpoint on stderr once it is listening.
  const endpoint = await new Promise<string>((found, failed) => {
    let seen = '';
    const timer = setTimeout(() => failed(new Error('Chrome did not start within 20 s')), 20_000);
    chrome.stderr.on('data', (chunk: Buffer) => {
      seen += chunk.toString();
      const match = /DevTools listening on (ws:\/\/[^\s]+)/.exec(seen);
      if (match?.[1]) {
        clearTimeout(timer);
        found(match[1]);
      }
    });
    chrome.once('exit', () => {
      clearTimeout(timer);
      failed(new Error('Chrome exited before it was ready'));
    });
  });
  const targets = (await (await fetch(`http://${new URL(endpoint).host}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
  const page = targets.find((t) => t.type === 'page');
  if (!page) throw new Error('Chrome has no page target');

  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise<void>((open, failed) => {
    socket.addEventListener('open', () => open(), { once: true });
    socket.addEventListener('error', () => failed(new Error('could not connect to Chrome')), { once: true });
  });

  let nextId = 0;
  const pending = new Map<number, { done: (value: unknown) => void; failed: (error: Error) => void }>();
  let onLoad: (() => void) | null = null;
  const listeners: ((method: string, params: Record<string, unknown>) => void)[] = [];
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data)) as {
      id?: number;
      method?: string;
      params?: Record<string, unknown>;
      result?: unknown;
      error?: { message: string };
    };
    if (message.id !== undefined) {
      const waiter = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) waiter?.failed(new Error(message.error.message));
      else waiter?.done(message.result);
    } else if (message.method) {
      if (message.method === 'Page.loadEventFired') {
        onLoad?.();
        onLoad = null;
      }
      for (const listener of listeners) listener(message.method, message.params ?? {});
    }
  });

  const send = <T>(method: string, params: Params = {}) =>
    new Promise<T>((done, failed) => {
      const id = ++nextId;
      pending.set(id, { done: done as (value: unknown) => void, failed });
      socket.send(JSON.stringify({ id, method, params }));
    });

  const evaluate = async <T>(expression: string) => {
    const reply = await send<{ result: { value?: T }; exceptionDetails?: { text: string; exception?: { description?: string } } }>('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (reply.exceptionDetails) throw new Error(reply.exceptionDetails.exception?.description ?? reply.exceptionDetails.text);
    return reply.result.value as T;
  };

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Network.setCacheDisabled', { cacheDisabled: true });

  return {
    send,
    evaluate,
    onEvent: (listener) => void listeners.push(listener),
    async viewport(width, height) {
      const phone = width < 641;
      await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: phone });
      await send('Emulation.setTouchEmulationEnabled', { enabled: phone });
    },
    async goto(url, settle = 350) {
      const loaded = new Promise<void>((done) => {
        onLoad = done;
      });
      // A change of fragment alone is a navigation within the document: it has no loader and
      // fires no load event.
      const { loaderId } = await send<{ loaderId?: string }>('Page.navigate', { url });
      if (loaderId) await loaded;
      else onLoad = null;
      await evaluate('document.fonts.ready.then(() => 1)');
      await sleep(settle);
    },
    async screenshot(fullPage = false) {
      const params: Params = { format: 'png' };
      if (fullPage) {
        const size = await evaluate<{ w: number; h: number }>('({ w: innerWidth, h: document.documentElement.scrollHeight })');
        params.captureBeyondViewport = true;
        params.clip = { x: 0, y: 0, width: size.w, height: size.h, scale: 1 };
      }
      const shot = await send<{ data: string }>('Page.captureScreenshot', params);
      return Buffer.from(shot.data, 'base64');
    },
    async close() {
      socket.close();
      chrome.kill();
      await exited;
      rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
    },
  };
}

/**
 * Freezes every colour field at one end of its travel: 0 is the first keyframe, 1 the far end.
 * The fields start part-way through (negative delays) and alternate, so the delay is cleared and
 * the clock is set to the start of the first or of the second iteration.
 */
export const freezeFields = (phase: 0 | 1): string => `(() => {
  for (const a of document.getAnimations()) {
    a.pause();
    a.effect.updateTiming({ delay: 0 });
    a.currentTime = ${phase} * Number(a.effect.getComputedTiming().duration);
  }
  return document.getAnimations().length;
})()`;
