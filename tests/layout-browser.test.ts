/**
 * Layout and device checks that only a browser can make: measured sizes, what a tap lands on, what
 * is downloaded, and what a contrast theme leaves visible. Each one is a defect a review found.
 * Needs a local Chrome (see scripts/chrome.ts) and is skipped where there is none.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DIST } from '../scripts/build';
import { chromePath, launchChrome, serveStatic, sleep, type Browser, type StaticServer } from '../scripts/chrome';

describe.skipIf(!chromePath())('layout in Chrome', { timeout: 60_000 }, () => {
  let server: StaticServer;
  let browser: Browser;
  const url = (path: string) => server.origin + path;

  beforeAll(async () => {
    server = await serveStatic(DIST);
    browser = await launchChrome();
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
    await server?.close();
  });

  it('keeps the whole note inside the cipher plate, down to the narrowest desktop and phone widths', async () => {
    // At 641px the plate is 321px wide; at the full 22px the last letters of the note were cut off.
    const slack = `(() => {
      const range = document.createRange();
      range.selectNodeContents(document.querySelector('.cipher__note'));
      return document.getElementById('cipher').getBoundingClientRect().right - range.getBoundingClientRect().right;
    })()`;
    for (const width of [320, 390, 640, 641, 653, 700, 1024]) {
      await browser.viewport(width, 800);
      await browser.goto(url('/work/'), 100);
      expect(await browser.evaluate<number>(slack), `${width}px`).toBeGreaterThan(8);
    }
    // from about 710px up the note is the size the look was approved at
    expect(await browser.evaluate(`getComputedStyle(document.querySelector('.cipher__note')).fontSize`)).toBe('22px');
  });

  it('gives the two links under the plate 44px to tap on a phone, without covering anything else that takes a tap', async () => {
    // Samples points and asks the browser what a tap there would reach.
    const taps = `(() => {
      const links = [...document.querySelectorAll('.cipher__caption a')];
      links[0].scrollIntoView({ block: 'center' });
      const misses = (el, rects) => {
        let n = 0;
        for (const q of rects) for (let x = q.left + 1.5; x < q.right - 1.5; x += 3) for (let y = q.top + 1.5; y < q.bottom - 1.5; y += 2) if (document.elementFromPoint(x, y) !== el) n++;
        return n;
      };
      const text = (el) => { const r = document.createRange(); r.selectNodeContents(el); return [...r.getClientRects()]; };
      return {
        count: links.length,
        heights: links.flatMap((l) => [...l.getClientRects()].map((q) => q.height)),
        // every letter of a link belongs to that link, not to the other one's padding
        letters: links.map((l) => misses(l, text(l))),
        decode: misses(document.getElementById('decode'), [document.getElementById('decode').getBoundingClientRect()]),
        below: [...document.querySelectorAll('.cipher-fig ~ .links a')].map((a) => misses(a, [a.getBoundingClientRect()])),
      };
    })()`;
    for (const width of [320, 360, 390, 430, 480, 600, 640]) {
      await browser.viewport(width, 844);
      await browser.goto(url('/work/'), 100);
      const t = await browser.evaluate<{ count: number; heights: number[]; letters: number[]; decode: number; below: number[] }>(taps);
      expect(t.count).toBe(2);
      for (const h of t.heights) expect(h, `${width}px`).toBeGreaterThanOrEqual(44);
      expect(t.letters, `${width}px`).toEqual([0, 0]);
      expect(t.decode, `${width}px`).toBe(0);
      expect(t.below, `${width}px`).toEqual([0, 0]);
    }
  });

  it('marks the letters of a focused caption link on a phone, not the padded area around them', async () => {
    // The padding that makes the tap area reaches over the line above; a focus ring drawn round it
    // would circle words that are not part of the link.
    await browser.send('Emulation.setDeviceMetricsOverride', { width: 390, height: 700, deviceScaleFactor: 1, mobile: false });
    await browser.goto(url('/work/'), 100);
    for (const index of [0, 1]) {
      await browser.evaluate(`document.getElementById('decode').focus(); 1`);
      for (let tab = 0; tab <= index; tab++) {
        for (const type of ['keyDown', 'keyUp']) await browser.send('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 });
      }
      const focus = await browser.evaluate<{ link: boolean; visible: boolean; outline: string; width: string; clip: string; background: string; color: string }>(`(() => {
        const a = document.activeElement;
        const s = getComputedStyle(a);
        return { link: a === document.querySelectorAll('.cipher__caption a')[${index}], visible: a.matches(':focus-visible'), outline: s.outlineColor, width: s.outlineWidth, clip: s.backgroundClip, background: s.backgroundColor, color: s.color };
      })()`);
      expect(focus).toMatchObject({ link: true, visible: true, outline: 'rgba(0, 0, 0, 0)', width: '2px', clip: 'content-box' });
      expect(focus.background).not.toBe('rgba(0, 0, 0, 0)');
      expect(focus.color).not.toBe(focus.background);
    }
  });

  it('keeps the navigation, the footer address and the wordmark on a phone screen when the text size is doubled', async () => {
    // Not browser zoom (which reflows): a default font size of 200%. The page cannot be scrolled
    // sideways, so anything that leaves the screen is lost.
    const outside = (selector: string) => `(() => {
      const width = document.documentElement.clientWidth;
      const out = [];
      for (const el of document.querySelectorAll(${JSON.stringify(selector)})) {
        const range = document.createRange();
        range.selectNodeContents(el);
        for (const q of range.getClientRects()) if (q.width && (q.left < -0.5 || q.right > width + 0.5)) out.push(el.textContent.trim() + ' ' + Math.round(q.left) + '..' + Math.round(q.right));
      }
      return { out, scrollWidth: document.documentElement.scrollWidth, width };
    })()`;
    await browser.viewport(390, 844);
    for (const path of ['/work/', '/experience/', '/contact/', '/resume/']) {
      await browser.goto(url(path), 100);
      await browser.evaluate(`document.documentElement.style.fontSize = '200%'; 1`);
      await sleep(80);
      const r = await browser.evaluate<{ out: string[]; scrollWidth: number; width: number }>(outside('.site__mark, .site__nav a, .foot__bar p, .foot__bar a, .name, .links a'));
      expect(r.out, path).toEqual([]);
      expect(r.scrollWidth, path).toBe(r.width);
    }
    await browser.goto(url('/'), 100);
    await browser.evaluate(`document.documentElement.style.fontSize = '200%'; 1`);
    await sleep(80);
    expect((await browser.evaluate<{ out: string[] }>(outside('.wordmark span'))).out).toEqual([]);
    // at the default size the cap on the wordmark changes nothing
    await browser.goto(url('/'), 100);
    expect(await browser.evaluate(`getComputedStyle(document.querySelector('.wordmark')).fontSize`)).toBe(`${Math.min(40, Math.max(32, 390 * 0.0925))}px`);
  });

  it('downloads the serif only on pages that set text in it', async () => {
    const fonts: string[] = [];
    browser.onEvent((method, params) => {
      const requested = (params as { request?: { url?: string } }).request?.url ?? '';
      if (method === 'Network.requestWillBeSent' && requested.endsWith('.woff2')) fonts.push(requested);
    });
    const families = async (path: string) => {
      await browser.goto('about:blank', 20);
      fonts.length = 0;
      await browser.goto(url(path), 400);
      return [...new Set(fonts.map((f) => (/stix/.test(f) ? 'serif' : /encode-sans/.test(f) ? 'sans' : f)))].sort();
    };
    for (const width of [390, 1440]) {
      await browser.viewport(width, 844);
      expect(await families('/'), `/ at ${width}`).toEqual(['sans']);
      expect(await families('/contact/'), `/contact/ at ${width}`).toEqual(['sans']);
      expect(await families('/work/'), `/work/ at ${width}`).toEqual(['sans', 'serif']);
    }
    // No text node of the contact page computes to the serif, the hidden legend included.
    await browser.goto(url('/contact/'), 100);
    expect(
      await browser.evaluate(
        `[...document.querySelectorAll('body *')].filter((e) => /STIX/.test(getComputedStyle(e).fontFamily.split(',')[0]) && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())).length`,
      ),
    ).toBe(0);
  });

  describe('in a contrast theme (forced colours)', () => {
    afterAll(async () => {
      await browser?.send('Emulation.setEmulatedMedia', { features: [] });
    });

    it.each(['light', 'dark'])('keeps the Send button, the current-page bar, the pressed Decode button and the secret, %s palette', async (scheme) => {
      await browser.send('Emulation.setEmulatedMedia', {
        features: [
          { name: 'forced-colors', value: 'active' },
          { name: 'prefers-color-scheme', value: scheme },
        ],
      });
      await browser.viewport(1440, 900);
      await browser.goto(url('/contact/'), 100);
      expect(await browser.evaluate(`matchMedia('(forced-colors: active)').matches`)).toBe(true);

      // The button's fill is replaced by the page colour, so its border is its only outline.
      const send = await browser.evaluate<{ width: string; style: string; border: string; background: string }>(
        `(() => { const s = getComputedStyle(document.querySelector('.btn')); return { width: s.borderTopWidth, style: s.borderTopStyle, border: s.borderTopColor, background: s.backgroundColor }; })()`,
      );
      expect(send).toMatchObject({ width: '2px', style: 'solid' });
      expect(send.border).not.toBe(send.background);

      // The bar under the current page's link is a border, which a contrast theme keeps.
      const bar = await browser.evaluate<{ width: string; style: string; color: string }>(
        `(() => { const s = getComputedStyle(document.querySelector('.site__nav a[aria-current="page"]'), '::after'); return { width: s.borderBottomWidth, style: s.borderBottomStyle, color: s.borderBottomColor }; })()`,
      );
      expect(bar).toMatchObject({ width: '2px', style: 'solid' });
      expect(bar.color).not.toMatch(/^rgba\(.*, 0\)$/);

      // The arrows of the selects are drawn in a fixed dark ink; the browser's own arrow follows the theme.
      expect(await browser.evaluate(`[...document.querySelectorAll('.field select')].map((e) => getComputedStyle(e).backgroundImage + ' ' + getComputedStyle(e).appearance)`)).toEqual(
        Array(5).fill('none auto'),
      );

      await browser.goto(url('/work/'), 100);
      const decode = `(() => { const s = getComputedStyle(document.getElementById('decode')); return s.backgroundColor + ' / ' + s.color; })()`;
      // At rest the note must not be readable: the hatch that hides it is dropped by the theme.
      expect(await browser.evaluate(`getComputedStyle(document.querySelector('.cipher__note')).visibility`)).toBe('hidden');
      const rest = await browser.evaluate<string>(decode);
      await browser.evaluate(`document.getElementById('decode').click(); 1`);
      await sleep(700);
      expect(await browser.evaluate<string>(decode)).not.toBe(rest);
      // Decoded, the sheet has carried its copy of the note across, in the theme's text colour on its ground.
      const read = await browser.evaluate<{ shown: boolean; text: string; color: string; sheet: string }>(`(() => {
        const sheet = document.querySelector('.cipher__sheet');
        const copy = document.querySelector('.cipher__read');
        const box = document.getElementById('cipher').getBoundingClientRect();
        const at = sheet.getBoundingClientRect();
        return { shown: Math.abs(at.left - box.left) < 1 && Math.abs(at.right - box.right) < 1, text: getComputedStyle(copy, '::before').content, color: getComputedStyle(copy).color, sheet: getComputedStyle(sheet).backgroundColor };
      })()`);
      expect(read.shown).toBe(true);
      expect(read.text).toContain('You found');
      expect(read.color).not.toBe(read.sheet);
    });
  });
});
