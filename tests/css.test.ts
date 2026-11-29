/**
 * The motion and blending rules of docs/design.md ("Motion and performance budget"), checked on
 * the stylesheets as built. These are the rules a careless edit breaks without any page looking
 * wrong on the machine it was made on.
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DIST } from '../scripts/build';
import { BUDGET, measure } from '../scripts/check-budget';

interface Rule {
  selectors: string[];
  declarations: Map<string, string[]>;
  /** The conditions of the at-rules the rule sits in, outermost first. */
  within: string[];
}
interface Sheet {
  rules: Rule[];
  keyframes: Map<string, Rule[]>;
}

/** A parser for minified CSS: style rules, @media and @supports nesting, and @keyframes. */
function parse(css: string): Sheet {
  const rules: Rule[] = [];
  const keyframes = new Map<string, Rule[]>();
  const block = (from: number): number => {
    let depth = 0;
    for (let i = from; i < css.length; i++) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}' && --depth === 0) return i;
    }
    throw new Error('unbalanced braces');
  };
  const declarations = (body: string) => {
    const out = new Map<string, string[]>();
    // url(data:...) values contain ";", so they are taken out before the split.
    for (const part of body.replace(/url\([^)]*\)/g, 'url()').split(';')) {
      const colon = part.indexOf(':');
      if (colon < 0) continue;
      const name = part.slice(0, colon).trim();
      out.set(name, [...(out.get(name) ?? []), part.slice(colon + 1).trim()]);
    }
    return out;
  };
  const walk = (from: number, to: number, within: string[], into: Rule[]) => {
    let i = from;
    while (i < to) {
      const open = css.indexOf('{', i);
      if (open < 0 || open >= to) break;
      const close = block(open);
      const prelude = css.slice(i, open).trim();
      if (prelude.startsWith('@keyframes')) {
        const frames: Rule[] = [];
        walk(open + 1, close, within, frames);
        keyframes.set(prelude.replace('@keyframes', '').trim(), frames);
      } else if (prelude.startsWith('@media') || prelude.startsWith('@supports')) {
        walk(open + 1, close, [...within, prelude], into);
      } else if (!prelude.startsWith('@')) {
        into.push({ selectors: prelude.split(',').map((s) => s.trim()), declarations: declarations(css.slice(open + 1, close)), within });
      }
      i = close + 1;
    }
  };
  walk(0, css.length, [], rules);
  return { rules, keyframes };
}

const dir = join(DIST, 'assets');
const sheets = new Map(
  ['site', 'desktop', 'phone', 'print'].map((name) => {
    const file = readdirSync(dir).find((f) => f.startsWith(`${name}-`) && f.endsWith('.css')) ?? '';
    return [name, parse(readFileSync(join(dir, file), 'utf8'))] as const;
  }),
);
const screen = ['site', 'desktop', 'phone'].flatMap((name) => (sheets.get(name)?.rules ?? []).map((rule) => ({ name, rule })));
const allKeyframes = [...sheets.values()].flatMap((s) => [...s.keyframes]);

/** Elements that are a plate or contain one. A blend group breaks if any of them makes a new layer. */
const PLATE_OR_ANCESTOR = /^(html|body|main|body\s*>\s*main|\.plate|\.poster|\.band(--top|--bot)?|\.cipher|\.cipher-fig|\.site|\.foot|\.page|\.wrap|\.register|\.row(--\w+)?)$/;
const FORBIDDEN = ['transform', 'translate', 'rotate', 'scale', 'opacity', 'filter', 'backdrop-filter', 'will-change', 'z-index', 'contain', 'content-visibility', 'perspective', 'mask', 'mask-image'];

describe('built stylesheets', () => {
  it('parses what was built', () => {
    expect(screen.length).toBeGreaterThan(150);
    expect(allKeyframes.map(([name]) => name).sort()).toEqual(['breathe', 'breathe-c', 'breathe-pair']);
  });

  it('keeps every plate one isolated blend group with an opaque background', () => {
    const plate = screen.filter(({ rule }) => rule.selectors.includes('.plate'));
    expect(plate.length).toBeGreaterThan(0);
    const all = new Map(plate.flatMap(({ rule }) => [...rule.declarations]));
    expect(all.get('isolation')).toEqual(['isolate']);
    // an opaque colour first, then the grain tile over it (the parser empties every url())
    expect(all.get('background')).toEqual(['var(--paper-under-grain) url() 0 0 / 192px 192px']);
    const fields = screen.find(({ rule }) => rule.selectors.includes('.plate>i'));
    expect(fields?.rule.declarations.get('mix-blend-mode')).toEqual(['multiply']);
  });

  it('lays the paper grain into the ground of the page and of every plate, as a background layer', () => {
    const ground = screen.filter(({ rule }) => rule.declarations.has('background-blend-mode') && rule.selectors.includes('.plate'));
    expect(ground).toHaveLength(1);
    const rule = ground[0]?.rule;
    expect(rule?.selectors.sort()).toEqual(['.plate', 'html']);
    expect(rule?.declarations.get('background-blend-mode')).toEqual(['multiply']);
    expect(rule?.within).toEqual([]);
    // A fixed background repaints on every scroll, and a body background would cover the grain.
    for (const { name, rule: r } of screen) {
      expect(r.declarations.has('background-attachment'), `${name}.css ${r.selectors.join(',')}`).toBe(false);
      if (r.selectors.includes('body')) expect(r.declarations.has('background'), `${name}.css body`).toBe(false);
    }
    // The stylesheet names the tile once, at its fixed address with a version.
    const css = readFileSync(join(dir, readdirSync(dir).find((f) => f.startsWith('site-') && f.endsWith('.css')) ?? ''), 'utf8');
    // It is cached for a year under that address (public/_headers), so a new tile needs a new
    // number: change the md5 in the next test and this version together.
    expect(css.match(/url\(["']?\/grain\.webp\?v=\d+["']?\)/g)).toEqual([expect.stringContaining('/grain.webp?v=1')]);
    expect(readFileSync(join(DIST, '_headers'), 'utf8')).toMatch(/^\/grain\.webp\n {2}Cache-Control: public, max-age=\d+, immutable$/m);
    expect(css).not.toMatch(/grain\.(avif|png)/);
  });

  it('ships the grain tile the compensated paper colour was worked out for, inside its budget', () => {
    // --paper-under-grain is --paper divided by this tile's mean (245.24 / 255). Another tile
    // needs another colour: see .notes/assets/grain/README.md, recipe B.
    const tile = readFileSync(join(DIST, 'grain.webp'));
    expect(createHash('md5').update(tile).digest('hex')).toBe('9892b7a3db07da556d8d2ce81d30dc19');
    const root = screen.find(({ rule }) => rule.declarations.has('--paper-under-grain'))?.rule.declarations;
    const hex = (v: string) => [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16));
    const paper = hex(root?.get('--paper')?.[0] ?? '');
    const under = hex(root?.get('--paper-under-grain')?.[0] ?? '');
    under.forEach((v, i) => expect(Math.abs((v * 245.24) / 255 - (paper[i] ?? 0)), `channel ${i}`).toBeLessThan(1));
    expect(statSync(join(DIST, 'grain.webp')).size).toBeLessThanOrEqual(BUDGET.grain);
    // check-budget counts it on every page: the stylesheet that names it is linked everywhere.
    for (const row of measure(DIST)) expect(row.grain, row.page).toBe(tile.length);
  });

  it('puts no layer-making property on a plate or on anything a plate sits in', () => {
    let checked = 0;
    for (const { name, rule } of screen) {
      if (!rule.selectors.some((s) => PLATE_OR_ANCESTOR.test(s))) continue;
      checked++;
      for (const property of FORBIDDEN) {
        expect(rule.declarations.has(property), `${name}.css ${rule.selectors.join(',')} { ${property} }`).toBe(false);
      }
    }
    expect(checked).toBeGreaterThan(10);
  });

  it('animates transform only', () => {
    for (const [name, frames] of allKeyframes) {
      expect(frames.length, name).toBeGreaterThanOrEqual(2);
      for (const frame of frames) expect([...frame.declarations.keys()], `@keyframes ${name}`).toEqual(['transform']);
    }
    for (const { name, rule } of screen) {
      for (const value of rule.declarations.get('transition') ?? []) {
        expect(value, `${name}.css ${rule.selectors.join(',')}`).toMatch(/^transform /);
        // one property only: no second item after a comma outside the timing function
        expect(value.replace(/\([^)]*\)/g, '')).not.toContain(',');
      }
      expect(rule.declarations.has('transition-property'), rule.selectors.join(',')).toBe(false);
    }
  });

  it('starts motion only where the visitor has not asked for less of it', () => {
    const guarded = (rule: Rule) => rule.within.some((w) => w.includes('prefers-reduced-motion:no-preference'));
    let animations = 0;
    let transitions = 0;
    for (const { name, rule } of screen) {
      const where = `${name}.css ${rule.selectors.join(',')}`;
      for (const value of rule.declarations.get('animation') ?? []) {
        if (value === 'none') continue;
        animations++;
        expect(guarded(rule), where).toBe(true);
      }
      // A duration anywhere else would start the fields that phone.css only renames.
      expect(rule.declarations.has('animation-duration'), where).toBe(false);
      if (rule.declarations.has('transition')) {
        transitions++;
        expect(guarded(rule), where).toBe(true);
      }
    }
    expect(animations).toBe(2);
    expect(transitions).toBe(1);
  });

  it('breathes by CSS alone: every field of a plate is animated, with nothing but the tab and the viewport to hold it', () => {
    const site = sheets.get('site')?.rules ?? [];
    const animated = site.filter((rule) => (rule.declarations.get('animation') ?? []).some((v) => v !== 'none'));
    expect(animated.flatMap((rule) => rule.selectors).sort()).toEqual(['.f-bc', '.f-bl', '.f-br', '.f-tc', '.f-tl', '.f-tr']);
    for (const rule of animated) {
      const value = rule.declarations.get('animation')?.[0] ?? '';
      // the owner's two numbers drive it: --speed here, --breath in the keyframes
      expect(value).toMatch(/^breathe(-c)? calc\(2\.2s ?\/ ?var\(--speed\)\) cubic-bezier\(\.45,0,\.55,1\) infinite alternate$/);
    }
    for (const [name, frames] of allKeyframes) {
      expect(frames.map((f) => f.selectors.join().replace('from', '0%').replace('to', '100%')).sort(), name).toEqual(['0%', '100%']);
      expect(frames.some((f) => (f.declarations.get('transform')?.[0] ?? '').includes('var(--breath)')), name).toBe(true);
    }
    const paused = screen.filter(({ rule }) => rule.declarations.has('animation-play-state'));
    expect(paused).toHaveLength(1);
    expect(paused[0]?.rule.declarations.get('animation-play-state')).toEqual(['paused']);
    expect(paused[0]?.rule.selectors.sort()).toEqual([':root[data-hidden] .plate>i', '.plate[data-off]>i'].sort());
    expect(paused[0]?.rule.within).toEqual([]);
  });

  it('keeps the two numbers the owner tunes in one place: --breath and --speed on .poster', () => {
    const setters = screen.filter(({ rule }) => rule.declarations.has('--breath') || rule.declarations.has('--speed'));
    expect(setters.map(({ name, rule }) => `${name} ${rule.selectors.join(',')}`).sort()).toEqual(['site .poster', 'site :root']);
    for (const { rule } of setters) {
      expect(Number(rule.declarations.get('--breath')?.[0])).toBeGreaterThan(0);
      expect(Number(rule.declarations.get('--speed')?.[0])).toBeGreaterThan(0);
      expect(rule.within).toEqual([]);
    }
  });

  it('runs all three arcs of a family the same way on each layout, and holds the inner strips still on a phone', () => {
    const phone = sheets.get('phone')?.rules ?? [];
    const desktop = sheets.get('desktop')?.rules ?? [];
    // desktop: the shorthand in site.css is the whole story
    for (const rule of desktop) for (const p of rule.declarations.keys()) expect(p.startsWith('animation'), `desktop.css ${rule.selectors.join(',')} { ${p} }`).toBe(false);
    // phone: the pair field is steepest at the end of its keyframes, so the centre runs in reverse
    const by = (property: string) => phone.filter((rule) => rule.declarations.has(property)).map((rule) => `${rule.selectors.join(',')} { ${rule.declarations.get(property)?.join()} }`);
    expect(by('animation-name')).toEqual(['.plate>.f-tl,.plate>.f-bl { breathe-pair }']);
    expect(by('animation-direction')).toEqual(['.plate>.f-tc,.plate>.f-bc { alternate-reverse }']);
    expect(by('animation')).toEqual(['.plate.band>i { none }']);
  });

  it('has no pause control and no debug or test hook anywhere in what is built', () => {
    for (const { name, rule } of screen) {
      const where = `${name}.css ${rule.selectors.join(',')}`;
      expect(rule.selectors.join(','), where).not.toMatch(/\.motion\b|data-motion|data-phase|data-debug/);
    }
    const files = (folder: string): string[] =>
      readdirSync(folder, { withFileTypes: true }).flatMap((entry) => (entry.isDirectory() ? files(join(folder, entry.name)) : [join(folder, entry.name)]));
    const text = files(DIST).filter((f) => /\.(html|css|js|md|txt|xml|webmanifest)$/.test(f));
    expect(text.length).toBeGreaterThan(10);
    for (const file of text) {
      const body = readFileSync(file, 'utf8');
      expect(body, file).not.toMatch(/data-motion|motion__|class="motion|data-play=|data-phase|data-debug/);
      expect(body, file).not.toMatch(/(pause|play) motion/i);
      if (file.endsWith('.js')) {
        // no stored choice, no phase hook, no panel
        expect(body, file).not.toMatch(/["'`]motion["'`]/);
        expect(body, file).not.toContain('phase');
        expect(body, file).not.toMatch(/debug[-_ ]?panel|motionDebug|[?&]debug\b/i);
      }
    }
  });

  it('bundles the shared code into the one script a page links', () => {
    const files = readdirSync(dir).filter((f) => f.endsWith('.js'));
    expect(files.filter((f) => f.startsWith('chunk-'))).toEqual([]);
    const names = files.map((f) => f.replace(/-[A-Z0-9]+\.js$/, '')).sort();
    expect(names).toEqual(expect.arrayContaining(['boot', 'console', 'desktop']));
    const boot = readFileSync(join(dir, files.find((f) => f.startsWith('boot-')) ?? ''), 'utf8');
    // No static import: nothing has to arrive before the Decode button and the form work.
    expect(boot).not.toMatch(/(^|[;}])import\s*[{*"']/);
    expect(boot).not.toMatch(/\bfrom\s*["']/);
    // Every other file is fetched only when boot asks for it, each by its own dynamic import.
    const lazy = (boot.match(/import\("\.\/[a-z]+-[A-Z0-9]+\.js"\)/g) ?? []).map((m) => m.replace(/^import\("\.\//, '').replace(/-[A-Z0-9]+\.js"\)$/, '')).sort();
    expect(lazy).toEqual(names.filter((n) => n !== 'boot'));
  });
});
