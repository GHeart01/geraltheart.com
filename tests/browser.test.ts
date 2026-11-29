/**
 * Smoke test in a real browser: the behaviour the other tests cannot see, because it only exists
 * once the scripts and stylesheets run together. It needs a local Chrome (see scripts/chrome.ts)
 * and is skipped where there is none, such as Cloudflare's build image.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { site } from '../content/site';
import { DIST } from '../scripts/build';
import { chromePath, launchChrome, serveStatic, type Browser, type StaticServer } from '../scripts/chrome';

const fields = `document.getAnimations().map((a) => a.playState)`;
const display = (selector: string) => `[...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => getComputedStyle(e).display)`;

describe.skipIf(!chromePath())('in Chrome', { timeout: 60_000 }, () => {
  let server: StaticServer;
  let browser: Browser;
  const url = (path: string) => server.origin + path;

  beforeAll(async () => {
    server = await serveStatic(DIST);
    browser = await launchChrome();
    await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
    await server?.close();
  });

  it('pauses and resumes every field with the pause control, and remembers the choice', async () => {
    await browser.viewport(1440, 900);
    await browser.goto(url('/'));
    await browser.evaluate(`localStorage.clear()`);
    await browser.goto(url('/'));
    expect(await browser.evaluate(fields)).toEqual(Array(6).fill('running'));
    expect(await browser.evaluate(`document.querySelector('.motion').textContent`)).toBe(site.labels.pauseMotion);

    await browser.evaluate(`document.querySelector('.motion').click()`);
    expect(await browser.evaluate(fields)).toEqual(Array(6).fill('paused'));
    expect(await browser.evaluate(`document.documentElement.getAttribute('data-motion')`)).toBe('off');
    expect(await browser.evaluate(`document.querySelector('.motion').textContent`)).toBe(site.labels.playMotion);
    expect(await browser.evaluate(`document.querySelector('.motion').hasAttribute('aria-pressed')`)).toBe(false);

    // The stored choice is applied by the first script, before DOMContentLoaded.
    const probe = await browser.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', {
      source: `document.addEventListener('DOMContentLoaded', () => { window.__atReady = document.documentElement.getAttribute('data-motion'); });`,
    });
    await browser.goto(url('/work/'));
    await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: probe.identifier });
    expect(await browser.evaluate(`window.__atReady`)).toBe('off');
    expect(await browser.evaluate(fields)).toEqual(Array(6).fill('paused'));
    expect(await browser.evaluate(`document.querySelector('.motion').title`)).toBe(site.labels.playMotion);

    // Resumed: the band in view runs again. The one at the foot of the page is off screen, and a
    // plate out of view stays paused.
    await browser.evaluate(`document.querySelector('.motion').click()`);
    const band = (name: string) => `[...document.querySelectorAll('.band--${name} > i')].flatMap((e) => e.getAnimations().map((a) => a.playState))`;
    expect(await browser.evaluate(band('top'))).toEqual(Array(3).fill('running'));
    expect(await browser.evaluate(band('bot'))).toEqual(Array(3).fill('paused'));
    expect(await browser.evaluate(`document.documentElement.hasAttribute('data-motion')`)).toBe(false);
    expect(await browser.evaluate(`localStorage.getItem('motion')`)).toBe('on');
    await browser.evaluate(`localStorage.clear()`);
  });

  it('holds the fields still when the page loads in a hidden tab', async () => {
    const probe = await browser.send<{ identifier: string }>('Page.addScriptToEvaluateOnNewDocument', {
      source: `Object.defineProperty(Document.prototype, 'hidden', { get: () => true });`,
    });
    await browser.viewport(1440, 900);
    await browser.goto(url('/'));
    await browser.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: probe.identifier });
    expect(await browser.evaluate(`document.documentElement.hasAttribute('data-hidden')`)).toBe(true);
    expect(await browser.evaluate(fields)).toEqual(Array(6).fill('paused'));
  });

  it('moves two fields on a phone and none under reduced motion', async () => {
    await browser.viewport(390, 844);
    await browser.goto(url('/'));
    expect(await browser.evaluate(`innerWidth`)).toBe(390);
    expect(await browser.evaluate(fields)).toEqual(['running', 'running']);

    await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    try {
      for (const [w, h] of [[390, 844], [1440, 900]] as const) {
        await browser.viewport(w, h);
        await browser.goto(url('/'));
        expect(await browser.evaluate(fields), `${w}`).toEqual([]);
        expect(await browser.evaluate(display('.motion')), `${w}`).toEqual(['none']);
      }
    } finally {
      await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'no-preference' }] });
    }
  });

  it('decodes the cipher plate from the button and from #decoded, and announces the note', async () => {
    const state = `(() => {
      const box = document.getElementById('cipher');
      return {
        decoded: box.dataset.decoded ?? null,
        pressed: document.getElementById('decode').getAttribute('aria-pressed'),
        status: document.getElementById('cipher-status').textContent,
        sheet: getComputedStyle(box.querySelector('.cipher__sheet')).transform,
      };
    })()`;
    await browser.viewport(1440, 900);
    await browser.goto(url('/work/'));
    expect(await browser.evaluate(state)).toMatchObject({ decoded: null, pressed: 'false', status: '' });

    await browser.goto(url('/'));
    await browser.goto(url('/work/#decoded'), 900);
    expect(await browser.evaluate(state)).toEqual({ decoded: 'true', pressed: 'true', status: site.cipher.note, sheet: 'matrix(1, 0, 0, 1, 0, 0)' });

    await browser.evaluate(`document.getElementById('decode').click()`);
    expect(await browser.evaluate(state)).toMatchObject({ decoded: 'false', pressed: 'false', status: '' });
    await browser.evaluate(`document.getElementById('decode').click()`);
    expect(await browser.evaluate(state)).toMatchObject({ decoded: 'true', pressed: 'true', status: site.cipher.note });
  });

  it('shows the lens hint only where the lens is wired, and loads the desktop file only there', async () => {
    const lens = `({
      wired: document.getElementById('cipher').hasAttribute('data-lens'),
      hint: getComputedStyle(document.querySelector('.only-pointer')).display,
      desktopFile: performance.getEntriesByType('resource').some((r) => /\\/desktop-[A-Z0-9]+\\.js$/.test(r.name)),
      // the console file arrives when the browser is idle, on every device; it is not counted
      chunks: performance.getEntriesByType('resource').filter((r) => r.name.endsWith('.js') && !/\\/console-/.test(r.name)).length,
    })`;
    await browser.viewport(1440, 900);
    await browser.goto(url('/work/'));
    expect(await browser.evaluate(lens)).toEqual({ wired: true, hint: 'inline', desktopFile: true, chunks: 2 });

    // A real mouse move across the plate opens the sheet under the pointer.
    const box = await browser.evaluate<{ x: number; y: number }>(`(() => {
      const e = document.getElementById('cipher'); e.scrollIntoView({ block: 'center' });
      const r = e.getBoundingClientRect(); return { x: r.left, y: r.top };
    })()`);
    for (const dx of [200, 240, 270]) {
      await browser.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(box.x + dx), y: Math.round(box.y + 40), pointerType: 'mouse' });
      await new Promise((r) => setTimeout(r, 80));
    }
    expect(await browser.evaluate(`document.getElementById('cipher').style.getPropertyValue('--x')`)).toBe('270px');

    await browser.viewport(390, 844);
    await browser.goto(url('/work/'));
    expect(await browser.evaluate(lens)).toEqual({ wired: false, hint: 'none', desktopFile: false, chunks: 1 });

    // Loaded narrow and then widened: the stylesheet changes, the script does not, and the hint stays away.
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 1200, height: 800, deviceScaleFactor: 1, mobile: false });
    await browser.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    expect(await browser.evaluate(`innerWidth`)).toBe(1200);
    expect(await browser.evaluate(lens)).toMatchObject({ wired: false, hint: 'none' });
  });

  it('requires a date and a start time, offers no past date, and reveals the other two rows', async () => {
    await browser.viewport(1440, 900);
    await browser.goto(url('/contact/'));
    const today = await browser.evaluate<string>(
      `(() => { const d = new Date(); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-'); })()`,
    );
    expect(await browser.evaluate(`[...document.querySelectorAll('input[type=date]')].map((i) => i.min)`)).toEqual([today, today, today]);
    const valid = (date: string, time: string) => `(() => {
      const f = document.getElementById('request');
      f.elements.name.value = 'A'; f.elements.email.value = ${JSON.stringify(site.profile.email)};
      f.elements.date1.value = ${JSON.stringify(date)}; f.elements.time1.value = ${JSON.stringify(time)};
      return f.checkValidity();
    })()`;
    expect(await browser.evaluate(valid('2099-01-01', ''))).toBe(false);
    expect(await browser.evaluate(valid('2020-01-01', '09:00'))).toBe(false);
    expect(await browser.evaluate(valid('2099-01-01', '09:00'))).toBe(true);

    expect(await browser.evaluate(display('.time'))).toEqual(['grid', 'none', 'none']);
    await browser.evaluate(`document.getElementById('add-time').click(); document.getElementById('add-time').click()`);
    expect(await browser.evaluate(display('.time'))).toEqual(['grid', 'grid', 'grid']);
    expect(await browser.evaluate(display('#add-time'))).toEqual(['none']);
  });

  it('works with JavaScript off: no dead buttons, three time rows, still fields', async () => {
    await browser.send('Emulation.setScriptExecutionDisabled', { value: true });
    try {
      await browser.viewport(1440, 900);
      await browser.goto(url('/contact/'));
      expect(await browser.evaluate(display('.time'))).toEqual(['grid', 'grid', 'grid']);
      expect(await browser.evaluate(display('#add-time, .motion'))).toEqual(['none', 'none']);
      expect(await browser.evaluate(fields)).toEqual([]);

      await browser.goto(url('/work/'));
      expect(await browser.evaluate(display('.decode, .motion, .only-pointer'))).toEqual(['none', 'none', 'none']);
      expect(await browser.evaluate(`document.querySelector('.cipher__note').textContent`)).toBe(site.cipher.note);

      for (const [w, h] of [[1440, 900], [390, 844]] as const) {
        await browser.viewport(w, h);
        await browser.goto(url('/'));
        expect(await browser.evaluate(display('.motion')), `${w}`).toEqual(['none']);
        expect(await browser.evaluate(fields), `${w}`).toEqual([]);
        expect(await browser.evaluate(`document.querySelectorAll('.tip').length`)).toBe(6);
      }
    } finally {
      await browser.send('Emulation.setScriptExecutionDisabled', { value: false });
    }
  });
});
