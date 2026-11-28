import { describe, expect, it } from 'vitest';
import { convert, portfolioTotals, rateFor } from '@/lib/portfolio';

const rates = [{ currency: 'AED', rate: 0.2723 }, { currency: 'EUR', rate: 1.08 }];
const project = (name: string, currency: string, bac: number, actual: number, eac: number) => ({ name, currency, money: { bac, actual, eac } });

describe('portfolio totals', () => {
  it('equal the sum of the project figures in the reporting currency', () => {
    const rows = [project('Finance', 'USD', 1_000_000, 400_000, 950_000), project('Gulf rollout', 'AED', 2_000_000, 500_000, 2_200_000), project('Europe', 'EUR', 500_000, 100_000, 480_000)];
    const totals = portfolioTotals(rows, 'USD', rates);
    // 1,000,000 + 2,000,000 × 0.2723 + 500,000 × 1.08
    expect(totals.bac).toBe(2_084_600);
    // 400,000 + 136,150 + 108,000
    expect(totals.actual).toBe(644_150);
    // 950,000 + 599,060 + 518,400
    expect(totals.eac).toBe(2_067_460);
    expect(totals.variance).toBe(17_140);
    expect(totals.counted).toBe(3);
    // The same figures, converted one project at a time.
    const sum = (key: 'bac' | 'actual' | 'eac') => rows.reduce((n, r) => n + convert(r.money[key], r.currency, 'USD', rates)!, 0);
    expect([totals.bac, totals.actual, totals.eac]).toEqual([sum('bac'), sum('actual'), sum('eac')]);
  });

  it('leaves out and names a project whose currency has no rate', () => {
    const totals = portfolioTotals([project('Finance', 'USD', 100, 10, 90), project('India', 'INR', 9_000_000, 1, 1)], 'USD', rates);
    expect(totals).toMatchObject({ bac: 100, eac: 90, counted: 1, missingRate: ['India'] });
  });

  it('does not count a project whose budget the person may not see', () => {
    const totals = portfolioTotals([project('Finance', 'USD', 100, 10, 90), { name: 'Hidden', currency: 'USD', money: null }], 'USD', rates);
    expect(totals).toMatchObject({ bac: 100, counted: 1, missingRate: [] });
  });

  it('needs no rate for the reporting currency itself, and refuses a rate of zero', () => {
    expect(rateFor('USD', 'USD', [])).toBe(1);
    expect(rateFor('AED', 'USD', [{ currency: 'AED', rate: 0 }])).toBeNull();
    expect(convert(100, 'GBP', 'USD', rates)).toBeNull();
  });
});
