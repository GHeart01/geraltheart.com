import { describe, expect, it } from 'vitest';
import { BUDGET, measure, table } from '../scripts/check-budget';

describe('budget', () => {
  const rows = measure();

  it('keeps every page within the budget in docs/design.md', () => {
    for (const row of rows) expect(row.over, `${row.page}\n${table(rows)}`).toEqual([]);
  });

  it('measures real files', () => {
    for (const row of rows) {
      expect(row.css).toBeGreaterThan(1000);
      expect(row.js).toBeGreaterThan(200);
      expect(row.fonts).toBeGreaterThan(20000);
      expect(row.fonts).toBeLessThanOrEqual(BUDGET.fonts);
    }
  });
});
