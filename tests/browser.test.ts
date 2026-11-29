/**
 * Smoke test in a real browser: the behaviour the other tests cannot see, because it only exists
 * once the scripts and stylesheets run together. It needs a local Chrome (see scripts/chrome.ts)
 * and is skipped where there is none, such as Cloudflare's build image.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { site } from '../content/site';
import { DIST } from '../scripts/build';
import { chromePath, freezeFields, launchChrome, serveStatic, sleep, type Browser, type StaticServer } from '../scripts/chrome';

const fields = `document.getAnimations().map((a) => a.playState)`;
/** Each field of the poster: its scale, where its transform origin sits in the plate, and its clock. */
const poster = `[...document.querySelectorAll('.poster > i')].filter((e) => getComputedStyle(e).display !== 'none').map((e) => {
  const style = getComputedStyle(e);
  const m = new DOMMatrix(style.transform);
  const [ox, oy] = style.transformOrigin.split(' ').map(parseFloat);
  const timing = e.getAnimations()[0]?.effect.getComputedTiming();
  return { field: e.className, x: m.a, y: m.d, shift: Math.abs(m.b) + Math.abs(m.c) + Math.abs(m.e) + Math.abs(m.f), tipX: e.offsetLeft + ox, tipY: e.offsetTop + oy, duration: timing?.duration, delay: timing?.delay };
})`;
/** The owner's two numbers, and where the six labels sit: each cusp tip is one --tip-gap from its label. */
const tuning = `(() => {
  const p = document.querySelector('.poster');
  const style = getComputedStyle(p);
  const gap = parseFloat(style.getPropertyValue('--tip-gap')) * parseFloat(getComputedStyle(document.documentElement).fontSize);
  const at = (e, top) => ({ x: e.offsetLeft, y: top ? e.offsetTop - gap : e.offsetTop + e.offsetHeight + gap });
  return {
    breath: Number(style.getPropertyValue('--breath')), speed: Number(style.getPropertyValue('--speed')),
    top: [...document.querySelectorAll('.tips--top .tip')].map((e) => at(e, true)),
    bot: [...document.querySelectorAll('.tips--bot .tip')].map((e) => at(e, false)),
  };
})()`;
interface Field { field: string; x: number; y: number; shift: number; tipX: number; tipY: number; duration: number; delay: number }
interface Tuning { breath: number; speed: number; top: { x: number; y: number }[]; bot: { x: number; y: number }[] }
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

  it('breathes about fixed tips on the desktop, all three arcs of a family the same way', async () => {
    await browser.viewport(1440, 900);
    await browser.goto(url('/'));
    expect(await browser.evaluate(fields)).toEqual(Array(6).fill('running'));
    const t = await browser.evaluate<Tuning>(tuning);
    expect(t.breath).toBeGreaterThan(0);
    expect(t.speed).toBeGreaterThan(0);
    const side = { slim: [Math.max(0.76, 1 - 0.05 * t.breath), 1 + 0.08 * t.breath], wide: [1 + 0.15 * t.breath, 1] };
    const centre = { slim: [Math.max(0.64, 1 - 0.07 * t.breath), 1 + 0.1 * t.breath], wide: [1 + 0.2 * t.breath, 1] };

    for (const [end, shape] of [[0, 'slim'], [1, 'wide']] as const) {
      expect(await browser.evaluate(freezeFields(end))).toBe(6);
      const now = await browser.evaluate<Field[]>(poster);
      expect(now.map((f) => f.field)).toEqual(['f-tl', 'f-tr', 'f-tc', 'f-bl', 'f-br', 'f-bc']);
      for (const f of now) {
        const want = (f.field.endsWith('c') ? centre : side)[shape];
        expect(f.x, `${f.field} x at end ${end}`).toBeCloseTo(want[0] ?? 0, 3);
        expect(f.y, `${f.field} y at end ${end}`).toBeCloseTo(want[1] ?? 0, 3);
        // a scale and nothing else: the origin is the only point that does not move
        expect(f.shift, f.field).toBe(0);
        expect(f.duration, f.field).toBeCloseTo(2200 / t.speed, 3);
      }
      // together: every arc is slim and steep at one end, wide and shallow at the other
      expect(now.every((f) => (shape === 'slim' ? f.x < 1 && f.y > 1 : f.x > 1 && f.y === 1))).toBe(true);
      // the origin of each field is its cusp tip, one --tip-gap from its label
      const tips = [t.top[0], t.top[2], t.top[1], t.bot[0], t.bot[2], t.bot[1]];
      now.forEach((f, i) => {
        expect(Math.abs(f.tipX - (tips[i]?.x ?? 0)), `${f.field} tip x`).toBeLessThan(1);
        expect(Math.abs(f.tipY - (tips[i]?.y ?? 0)), `${f.field} tip y`).toBeLessThan(1);
      });
    }

    // the orange family follows the blue by a third of a breath
    await browser.goto(url('/'));
    const live = await browser.evaluate<Field[]>(poster);
    expect(live.slice(0, 3).map((f) => f.delay)).toEqual([0, 0, 0]);
    for (const f of live.slice(3)) expect(f.delay, f.field).toBeCloseTo(-700 / t.speed, 3);
  });

  it('breathes on a phone too: the pair field in depth only, the centre with it', async () => {
    await browser.viewport(390, 844);
    await browser.goto(url('/'));
    expect(await browser.evaluate(`innerWidth`)).toBe(390);
    expect(await browser.evaluate(fields)).toEqual(Array(4).fill('running'));
    const t = await browser.evaluate<Tuning>(tuning);
    const steep = [Math.max(0.64, 1 - 0.07 * t.breath), 1 + 0.1 * t.breath];

    expect(await browser.evaluate(freezeFields(0))).toBe(4);
    let now = await browser.evaluate<Field[]>(poster);
    expect(now.map((f) => f.field)).toEqual(['f-tl', 'f-tc', 'f-bl', 'f-bc']);
    expect(now.map((f) => [+f.x.toFixed(3), +f.y.toFixed(3)])).toEqual([[1, 1], [+(1 + 0.2 * t.breath).toFixed(3), 1], [1, 1], [+(1 + 0.2 * t.breath).toFixed(3), 1]]);

    expect(await browser.evaluate(freezeFields(1))).toBe(4);
    now = await browser.evaluate<Field[]>(poster);
    for (const f of now) {
      const want = f.field.endsWith('c') ? steep : [1, 1 + 0.12 * t.breath];
      expect(f.x, `${f.field} x`).toBeCloseTo(want[0] ?? 0, 3);
      expect(f.y, `${f.field} y`).toBeCloseTo(want[1] ?? 0, 3);
      expect(f.shift, f.field).toBe(0);
    }
    // all four are at their steepest at the same moment
    expect(now.every((f) => f.y > 1)).toBe(true);
    // the pair field turns about the line through its two tips, which are the side labels' tips
    for (const f of [now[0], now[2]]) expect(Math.abs((f?.tipY ?? 0) - ((f?.field === 'f-tl' ? t.top[0]?.y : t.bot[0]?.y) ?? 0)), f?.field).toBeLessThan(1);
    // the centre tip is on the centre line; its label steps down on a short phone, so only x is checked
    for (const f of [now[1], now[3]]) expect(Math.abs((f?.tipX ?? 0) - 195), f?.field).toBeLessThan(1);

    // the shallow strips of the inner pages hold still on a phone
    await browser.goto(url('/work/'));
    expect(await browser.evaluate(fields)).toEqual([]);
  });

  it('rests a plate that is scrolled out of view', async () => {
    await browser.viewport(1440, 900);
    await browser.goto(url('/work/'));
    const band = (name: string) => `[...document.querySelectorAll('.band--${name} > i')].flatMap((e) => e.getAnimations().map((a) => a.playState))`;
    expect(await browser.evaluate(band('top'))).toEqual(Array(3).fill('running'));
    expect(await browser.evaluate(band('bot'))).toEqual(Array(3).fill('paused'));
    await browser.evaluate(`scrollTo(0, document.documentElement.scrollHeight)`);
    await sleep(300);
    expect(await browser.evaluate(band('top'))).toEqual(Array(3).fill('paused'));
    expect(await browser.evaluate(band('bot'))).toEqual(Array(3).fill('running'));
    expect(await browser.evaluate(`document.querySelector('.band--top').hasAttribute('data-off')`)).toBe(true);
  });

  it('has no pause control and stores nothing', async () => {
    await browser.viewport(1440, 900);
    for (const path of ['/', '/work/', '/contact/']) {
      await browser.goto(url(path));
      expect(await browser.evaluate(`document.querySelectorAll('.motion, [data-play], [data-motion]').length`), path).toBe(0);
      expect(await browser.evaluate(`document.documentElement.hasAttribute('data-motion') || document.documentElement.hasAttribute('data-phase')`), path).toBe(false);
      expect(await browser.evaluate(`localStorage.getItem('motion')`), path).toBe(null);
    }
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

  it('moves nothing under reduced motion', async () => {
    await browser.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
    try {
      for (const [w, h] of [[390, 844], [1440, 900]] as const) {
        await browser.viewport(w, h);
        for (const path of ['/', '/work/']) {
          await browser.goto(url(path));
          expect(await browser.evaluate(fields), `${path} ${w}`).toEqual([]);
          // at rest: no field carries a transform
          expect(await browser.evaluate(`[...document.querySelectorAll('.plate > i')].every((e) => getComputedStyle(e).transform === 'none')`), `${path} ${w}`).toBe(true);
        }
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

  it('works with JavaScript off: no dead buttons, three time rows, and the fields still breathe', async () => {
    await browser.send('Emulation.setScriptExecutionDisabled', { value: true });
    try {
      await browser.viewport(1440, 900);
      await browser.goto(url('/contact/'));
      expect(await browser.evaluate(display('.time'))).toEqual(['grid', 'grid', 'grid']);
      expect(await browser.evaluate(display('#add-time'))).toEqual(['none']);
      // CSS alone moves the fields. With no script nothing rests the band at the foot of the page.
      expect(await browser.evaluate(fields)).toEqual(Array(6).fill('running'));

      await browser.goto(url('/work/'));
      expect(await browser.evaluate(display('.decode, .only-pointer'))).toEqual(['none', 'none']);
      expect(await browser.evaluate(`document.querySelector('.cipher__note').textContent`)).toBe(site.cipher.note);

      for (const [w, h] of [[1440, 900], [390, 844]] as const) {
        await browser.viewport(w, h);
        await browser.goto(url('/'));
        expect(await browser.evaluate(fields), `${w}`).toEqual(Array(w < 641 ? 4 : 6).fill('running'));
        expect(await browser.evaluate(`document.documentElement.hasAttribute('data-hidden')`), `${w}`).toBe(false);
        expect(await browser.evaluate(`document.querySelectorAll('.tip').length`)).toBe(6);
      }
    } finally {
      await browser.send('Emulation.setScriptExecutionDisabled', { value: false });
    }
  });
});
