/**
 * The motion and blending rules of docs/design.md ("Motion and performance budget"), checked on
 * the stylesheets as built. These are the rules a careless edit breaks without any page looking
 * wrong on the machine it was made on.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DIST } from '../scripts/build';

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
    expect(allKeyframes.map(([name]) => name).sort()).toEqual(['settle', 'swell', 'swell-phone']);
  });

  it('keeps every plate one isolated blend group with an opaque background', () => {
    const plate = screen.filter(({ rule }) => rule.selectors.includes('.plate'));
    expect(plate.length).toBeGreaterThan(0);
    const all = new Map(plate.flatMap(({ rule }) => [...rule.declarations]));
    expect(all.get('isolation')).toEqual(['isolate']);
    expect(all.get('background')).toEqual(['var(--paper)']);
    const fields = screen.find(({ rule }) => rule.selectors.includes('.plate>i'));
    expect(fields?.rule.declarations.get('mix-blend-mode')).toEqual(['multiply']);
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
    expect(animations).toBe(4);
    expect(transitions).toBe(1);
  });

  it('pauses the fields for the pause control, a hidden tab and a plate out of view', () => {
    const paused = screen.find(({ rule }) => rule.declarations.get('animation-play-state')?.[0] === 'paused');
    expect(paused?.rule.selectors.sort()).toEqual([':root[data-hidden] .plate>i', ':root[data-motion=off] .plate>i', '.plate[data-off]>i'].sort());
    expect(paused?.rule.within).toEqual([]);
  });

  it('ships no test hook', () => {
    for (const { rule } of screen) expect(rule.selectors.join(',')).not.toContain('data-phase');
    const js = readdirSync(dir).filter((f) => f.endsWith('.js')).map((f) => readFileSync(join(dir, f), 'utf8')).join('\n');
    expect(js).not.toContain('phase');
  });

  it('bundles the shared code into the one script a page links', () => {
    const files = readdirSync(dir).filter((f) => f.endsWith('.js'));
    expect(files.filter((f) => f.startsWith('chunk-'))).toEqual([]);
    expect(files.map((f) => f.replace(/-[A-Z0-9]+\.js$/, '')).sort()).toEqual(['boot', 'console', 'desktop']);
    const boot = readFileSync(join(dir, files.find((f) => f.startsWith('boot-')) ?? ''), 'utf8');
    // No static import: nothing has to arrive before the pause control and the form work.
    expect(boot).not.toMatch(/(^|[;}])import\s*[{*"']/);
    expect(boot).not.toMatch(/\bfrom\s*["']/);
    expect(boot.match(/import\("\.\/[a-z]+-[A-Z0-9]+\.js"\)/g)).toHaveLength(2);
  });
});
