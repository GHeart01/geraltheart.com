/**
 * The security headers: public/_headers for the static files, and worker/meeting.ts for the one
 * page the Worker returns (Cloudflare does not apply _headers to a Worker's answers).
 *
 * The Content-Security-Policy allows the site's two inline styles by the hash of their exact text.
 * These tests compute each hash from the source string, so a change to either style fails here
 * until the policy carries the new value, which the failure message prints.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DIST } from '../scripts/build';
import { NO_SCRIPT_STYLE } from '../src/render/layout';
import { handleMcp } from '../worker/mcp';
import { BARE_PAGE_STYLE, PAGE_CSP, PAGE_HEADERS, handleMeeting } from '../worker/meeting';
import { SITE_HEADERS } from '../worker/pages';

const hash = (text: string) => `'sha256-${createHash('sha256').update(text, 'utf8').digest('base64')}'`;

/** The headers of one rule of a _headers file, names in lower case. */
function rule(file: string, path: string): Record<string, string> {
  const out: Record<string, string> = {};
  let inside = false;
  for (const line of file.split('\n')) {
    if (line.startsWith('#') || line.trim() === '') continue;
    if (!/^\s/.test(line)) {
      inside = line.trim() === path;
      continue;
    }
    if (!inside) continue;
    const colon = line.indexOf(':');
    out[line.slice(0, colon).trim().toLowerCase()] = line.slice(colon + 1).trim();
  }
  return out;
}

/** A policy as a map from directive to its sources. */
function directives(policy: string): Record<string, string[]> {
  return Object.fromEntries(
    policy
      .split(';')
      .map((d) => d.trim().split(/\s+/))
      .map(([name = '', ...sources]) => [name, sources]),
  );
}

const headersFile = readFileSync(join(DIST, '_headers'), 'utf8');
const all = rule(headersFile, '/*');
const policy = directives(all['content-security-policy'] ?? '');

const PAGES = ['index.html', 'work/index.html', 'experience/index.html', 'contact/index.html', 'resume/index.html', '404.html'];
const page = (file: string) => readFileSync(join(DIST, file), 'utf8');

describe('security headers of the static files (public/_headers)', () => {
  it('sets the six headers on every path', () => {
    expect(Object.keys(all).sort()).toEqual([
      'content-security-policy',
      'cross-origin-opener-policy',
      'permissions-policy',
      'referrer-policy',
      'x-content-type-options',
      'x-frame-options',
    ]);
    expect(all['x-content-type-options']).toBe('nosniff');
    expect(all['x-frame-options']).toBe('DENY');
    expect(all['cross-origin-opener-policy']).toBe('same-origin');
  });

  it('never asks for no-referrer, which makes a browser post the contact form with "Origin: null"', () => {
    expect(all['referrer-policy']).toBe('strict-origin-when-cross-origin');
    expect(headersFile).not.toMatch(/^\s+Referrer-Policy:\s*no-referrer\s*$/im);
  });

  it('allows nothing but this origin, the hashed inline style and data: images', () => {
    expect(policy).toEqual({
      'default-src': ["'none'"],
      'script-src': ["'self'"],
      'style-src': ["'self'", hash(NO_SCRIPT_STYLE)],
      'img-src': ["'self'", 'data:'],
      'font-src': ["'self'"],
      'connect-src': ["'self'"],
      'manifest-src': ["'self'"],
      'form-action': ["'self'"],
      'base-uri': ["'none'"],
      'frame-ancestors': ["'none'"],
    });
  });

  it('stays within what Cloudflare reads: 100 rules, 2,000 characters a line', () => {
    const lines = headersFile.split('\n');
    for (const line of lines) expect(line.length).toBeLessThan(2000);
    expect(lines.filter((l) => l !== '' && !l.startsWith('#') && !/^\s/.test(l)).length).toBeLessThanOrEqual(100);
  });

  it('keeps the cache rules for the hashed files, the grain tile and the plate', () => {
    expect(rule(headersFile, '/assets/*')).toEqual({ 'cache-control': 'public, max-age=31556952, immutable' });
    expect(rule(headersFile, '/grain.webp')).toEqual({ 'cache-control': 'public, max-age=31556952, immutable' });
    expect(rule(headersFile, '/plate.png')['cache-control']).toContain('no-transform');
  });
});

describe.each(PAGES)('what the policy has to allow on %s', (file) => {
  const html = page(file);

  it('has one inline style, the hashed one, and no style attribute', () => {
    const styles = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]);
    expect(styles).toEqual([NO_SCRIPT_STYLE]);
    expect(html).not.toMatch(/<[^>]+\sstyle\s*=/i);
  });

  it('has no inline script and no inline event handler', () => {
    const scripts = html.match(/<script\b[^>]*>/g) ?? [];
    for (const tag of scripts) expect(tag).toMatch(/type="application\/ld\+json"|\ssrc="\/assets\//);
    expect(html).not.toMatch(/<[^>]+\son[a-z]+\s*=/i);
    expect(html).not.toMatch(/javascript:/i);
  });

  it('loads every file from this origin', () => {
    for (const m of html.matchAll(/<(?:link|script|img|source|iframe|object|embed)\b[^>]*\s(?:href|src)="([^"]+)"/g)) {
      if (/rel="canonical"/.test(m[0])) continue;
      expect(m[1], m[0]).toMatch(/^\/(?!\/)/);
    }
    expect(html).not.toMatch(/<base\b/i);
    expect(html).not.toMatch(/<(iframe|object|embed)\b/i);
  });
});

describe('what the policy has to allow in the stylesheets', () => {
  it('finds only this origin and one data: image', () => {
    const dir = join(DIST, 'assets');
    for (const name of readdirSync(dir).filter((f) => f.endsWith('.css'))) {
      const urls = [...readFileSync(join(dir, name), 'utf8').matchAll(/url\(\s*["']?([^"')]+)/g)].map((m) => m[1] ?? '');
      for (const url of urls) expect(url, name).toMatch(/^(\.\/fonts\/|\/grain\.webp|data:image\/svg\+xml)/);
    }
  });
});

describe('security headers the Worker adds to a page it passes through (worker/pages.ts)', () => {
  it('are the "/*" rule of public/_headers, exactly', () => {
    expect(SITE_HEADERS).toEqual(all);
  });
});

describe('security headers of the page the Worker returns', () => {
  it('carries the same policy, plus the hash of the bare page’s own style', () => {
    expect(directives(PAGE_CSP)).toEqual({ ...policy, 'style-src': ["'self'", hash(NO_SCRIPT_STYLE), hash(BARE_PAGE_STYLE)] });
    expect(PAGE_HEADERS['content-security-policy']).toBe(PAGE_CSP);
  });

  it('carries every other header _headers sets, with the same value', () => {
    for (const [name, value] of Object.entries(all)) {
      if (name !== 'content-security-policy') expect(PAGE_HEADERS[name], name).toBe(value);
    }
  });

  it('uses the hashed style, and nothing else inline, in the bare page', async () => {
    const form = new URLSearchParams({ name: '' });
    const request = new Request('https://geraltheart.com/api/meeting', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'text/html' },
      body: form.toString(),
    });
    const response = await handleMeeting(request, {});
    const html = await response.text();
    expect(response.headers.get('content-security-policy')).toBe(PAGE_CSP);
    expect([...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1])).toEqual([BARE_PAGE_STYLE]);
    expect(html).not.toMatch(/<script\b|<[^>]+\sstyle\s*=|<[^>]+\son[a-z]+\s*=/i);
  });
});

describe('JSON answers', () => {
  it('tell the browser not to guess their type', async () => {
    const meeting = await handleMeeting(new Request('https://geraltheart.com/api/meeting', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' }), {});
    expect(meeting.headers.get('content-type')).toContain('application/json');
    expect(meeting.headers.get('x-content-type-options')).toBe('nosniff');
    expect((await handleMeeting(new Request('https://geraltheart.com/api/meeting'), {})).headers.get('x-content-type-options')).toBe('nosniff');

    const ping = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"jsonrpc":"2.0","id":1,"method":"ping"}' };
    const mcp = await handleMcp(new Request('https://geraltheart.com/mcp', ping), {});
    expect(mcp.status).toBe(200);
    expect(mcp.headers.get('x-content-type-options')).toBe('nosniff');
    const refused = await handleMcp(new Request('https://geraltheart.com/mcp', { ...ping, headers: { ...ping.headers, origin: 'https://evil.example' } }), {});
    expect(refused.status).toBe(403);
    expect(refused.headers.get('x-content-type-options')).toBe('nosniff');
    expect((await handleMcp(new Request('https://geraltheart.com/mcp'), {})).headers.get('x-content-type-options')).toBe('nosniff');
  });
});
