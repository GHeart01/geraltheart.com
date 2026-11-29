import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DIST } from '../scripts/build';
import { fmt, geometry } from '../scripts/geometry';

describe('geometry', () => {
  it('is stable', () => {
    expect(geometry()).toMatchSnapshot();
  });

  it('gives every field a polygon() fallback before its shape()', () => {
    const g = geometry();
    const rules = [g.centre, g.desktop, g.phone].join('').split('}\n').filter(Boolean);
    expect(rules).toHaveLength(2 + 4 + 2);
    for (const rule of rules) {
      const polygon = rule.indexOf('clip-path: polygon(');
      const shape = rule.indexOf('clip-path: shape(');
      expect(polygon).toBeGreaterThan(0);
      expect(shape).toBeGreaterThan(polygon);
      expect(rule).toMatch(/transform-origin: [\d.]+% [\d.]+%;/);
    }
  });

  it('ends every clip path just outside its field, never far beyond it', () => {
    // The compositor makes a mask as tall as the clip path's bounding box for each moving field.
    // The spike from each cusp tip once ran to 183% of the box, which doubled every mask. It has
    // to pass the box edge (or Chrome draws a hairline on the tip's row), and by no more than 5%.
    const g = geometry();
    const rules = [g.centre, g.desktop, g.phone].join('').split('}\n').filter(Boolean);
    for (const rule of rules) {
      const bottom = /^\s*bottom:/m.test(rule);
      for (const path of rule.match(/clip-path: [^;]+;/g) ?? []) {
        // every "x% y%" pair of the path; y is the second number
        const ys = [...path.matchAll(/(-?[\d.]+)% (-?[\d.]+)%/g)].map((m) => Number(m[2]));
        expect(ys.length).toBeGreaterThan(8);
        const far = bottom ? -Math.min(...ys) : Math.max(...ys) - 100;
        expect(far, rule.slice(0, 8)).toBeGreaterThan(3);
        expect(far, rule.slice(0, 8)).toBeLessThanOrEqual(5);
      }
    }
  });

  it('mirrors the right vault from the left one', () => {
    const origin = (name: string) => new RegExp(`\\.${name} \\{[^}]*transform-origin: ([\\d.]+)% ([\\d.]+)%`).exec(geometry().desktop);
    const left = origin('f-tl');
    const right = origin('f-tr');
    expect(Number(left?.[1]) + Number(right?.[1])).toBeCloseTo(100, 5);
    expect(left?.[2]).toBe(right?.[2]);
  });

  it('formats like the original generator: two decimals, no trailing zeros, no negative zero', () => {
    expect(fmt(100)).toBe('100');
    expect(fmt(-0.004)).toBe('0');
    expect(fmt(16.666)).toBe('16.67');
    expect(fmt(0.125)).toBe('0.12');
    expect(fmt(-0.08)).toBe('-0.08');
  });

  it('reaches the built stylesheets with both clip-paths in order', () => {
    const dir = join(DIST, 'assets');
    const css = (name: string) => readFileSync(join(dir, readdirSync(dir).find((f) => f.startsWith(`${name}-`) && f.endsWith('.css')) ?? ''), 'utf8');
    for (const [name, fields] of [['site', 2], ['desktop', 4], ['phone', 2]] as const) {
      const pairs = css(name).match(/clip-path:polygon\([^)]*\);clip-path:shape\([^)]*\)/g) ?? [];
      expect(pairs, name).toHaveLength(fields);
    }
    expect(css('site')).toContain('overflow:hidden;overflow:clip');
  });
});
