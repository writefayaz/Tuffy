// Each case is small enough to work out by hand; the comments show the sums.
import { describe, expect, it } from 'vitest';
import { addMonths, budgetHealth, buildForecast, monthsBetween, personMonthCost, type ForecastInput } from '@/lib/forecast';

// A one-year project, looked at in mid-June. The last three full months are March, April
// and May. Six whole months are left after June.
const base = (more: Partial<ForecastInput> = {}): ForecastInput => ({
  today: '2027-06-15',
  project: { start_date: '2027-01-01', end_date: '2027-12-31', budget: 1_000_000 },
  budgetLines: [],
  changes: [],
  costs: [],
  resources: [],
  contracts: [],
  ...more,
});
const person = (more: Partial<ForecastInput['resources'][number]>): ForecastInput['resources'][number] => ({
  id: 'r1', name: 'Anna Lee', kind: 'payroll', cost_category: 'internal_staff', annual_cost: 120_000, day_rate: null, fte_pct: 100, months: [], ...more,
});
const cost = (cost_date: string, amount: number, more: Partial<ForecastInput['costs'][number]> = {}): ForecastInput['costs'][number] => ({
  category: 'travel', amount, cost_date, booked_as: 'other', contract_id: null, description: 'Cost', ...more,
});

describe('months', () => {
  it('steps over year ends', () => {
    expect(addMonths('2027-11', 3)).toBe('2028-02');
    expect(addMonths('2027-02', -3)).toBe('2026-11');
    expect(monthsBetween('2027-11', '2028-02')).toEqual(['2027-11', '2027-12', '2028-01', '2028-02']);
  });
});

describe('payroll', () => {
  it('costs annual cost ÷ 12 × FTE × allocation for each month', () => {
    const anna = person({});
    expect(personMonthCost(anna, 100)).toBe(10_000); // 120,000 ÷ 12
    expect(personMonthCost(anna, 50)).toBe(5_000);
    expect(personMonthCost(person({ fte_pct: 50 }), 50)).toBe(2_500); // 10,000 × 0.5 × 0.5
    // Only a day rate: annual = 500 × 220 = 110,000, so a month is 9,166.67.
    expect(personMonthCost(person({ annual_cost: null, day_rate: 500 }), 100)).toBe(9_166.67);
  });

  it('counts past months as actual and this month onward as forecast', () => {
    const f = buildForecast(base({
      resources: [person({ months: [{ month: '2027-04-01', value: 50 }, { month: '2027-05-01', value: 100 }, { month: '2027-06-01', value: 100 }, { month: '2027-07-01', value: 50 }] })],
    }));
    expect(f.actual).toBe(15_000); // April 5,000 + May 10,000
    expect(f.eac).toBe(30_000); // plus June 10,000 + July 5,000
    expect(f.burnRate).toBe(5_000); // (March 0 + April 5,000 + May 10,000) ÷ 3
    expect(f.vac).toBe(970_000);
  });
});

describe('contractors', () => {
  it('cost day rate × days in the month', () => {
    const f = buildForecast(base({
      resources: [person({ kind: 'contractor', cost_category: 'contractors', annual_cost: null, day_rate: 800, months: [{ month: '2027-05-01', value: 10 }, { month: '2027-06-01', value: 20 }] })],
    }));
    expect(f.actual).toBe(8_000); // 800 × 10
    expect(f.eac).toBe(24_000); // plus 800 × 20
  });

  it('do not cost anything here when they belong to a contract delivery team', () => {
    const f = buildForecast(base({ resources: [person({ kind: 'contract_team', day_rate: 900, months: [{ month: '2027-05-01', value: 20 }] })] }));
    expect(f.eac).toBe(0);
  });
});

describe('fixed-fee contracts', () => {
  const milestones = [
    { name: 'Design sign-off', amount: 30_000, due_date: '2027-02-28', status: 'paid', paid_on: '2027-03-10' },
    { name: 'Build complete', amount: 20_000, due_date: '2027-05-31', status: 'invoiced', paid_on: null },
    { name: 'Go-live', amount: 50_000, due_date: '2027-09-30', status: 'planned', paid_on: null },
  ];
  const contract = (status: string) => base({ contracts: [{ id: 'c1', vendor: 'Blue Partner', status, budget_category: 'system_integrator_services', milestones }] });

  it('counts paid milestones as actual and the rest as forecast, an overdue one in this month', () => {
    const f = buildForecast(contract('active'));
    expect(f.actual).toBe(30_000);
    expect(f.eac).toBe(100_000);
    const month = (name: string) => f.items.find((i) => i.label.endsWith(name))!.month;
    expect([month('Design sign-off'), month('Build complete'), month('Go-live')]).toEqual(['2027-03', '2027-06', '2027-09']);
    expect(f.burnRate).toBe(10_000); // 30,000 paid in March ÷ 3
  });

  it('leaves a draft contract out and counts only what was paid on a terminated one', () => {
    expect(buildForecast(contract('draft')).eac).toBe(0);
    const ended = buildForecast(contract('terminated'));
    expect([ended.actual, ended.eac]).toEqual([30_000, 30_000]);
  });

  it('does not count an invoice that is linked to the contract a second time', () => {
    const input = contract('active');
    input.costs = [cost('2027-03-10', 30_000, { contract_id: 'c1', category: 'system_integrator_services' })];
    expect(buildForecast(input).actual).toBe(30_000);
  });
});

describe('booked costs', () => {
  const may = [{ month: '2027-05-01', value: 100 }];

  it('replace the planned people cost for that month and category', () => {
    const f = buildForecast(base({
      resources: [person({ months: may })],
      costs: [cost('2027-05-28', 9_200, { booked_as: 'payroll', category: 'internal_staff' })],
    }));
    expect(f.actual).toBe(9_200); // not 9,200 + the planned 10,000
  });

  it('leave people cost alone when the kind or the category differs', () => {
    const other = (more: Partial<ForecastInput['costs'][number]>) =>
      buildForecast(base({ resources: [person({ months: may })], costs: [cost('2027-05-28', 9_200, more)] })).actual;
    expect(other({ booked_as: 'contractor', category: 'internal_staff' })).toBe(19_200);
    expect(other({ booked_as: 'payroll', category: 'training' })).toBe(19_200);
    expect(other({ booked_as: 'other', category: 'internal_staff' })).toBe(19_200);
  });

  it('replace a forecast month too', () => {
    const f = buildForecast(base({
      resources: [person({ months: [{ month: '2027-06-01', value: 100 }] })],
      costs: [cost('2027-06-05', 4_000, { booked_as: 'payroll', category: 'internal_staff' })],
    }));
    expect([f.actual, f.eac]).toEqual([4_000, 4_000]);
  });
});

describe('other costs', () => {
  it('are projected at the pace of the last three full months', () => {
    const f = buildForecast(base({ costs: [cost('2027-03-05', 3_000), cost('2027-04-20', 6_000), cost('2027-06-02', 1_000)] }));
    expect(f.actual).toBe(10_000);
    expect(f.burnRate).toBe(3_000); // (3,000 + 6,000 + 0) ÷ 3; June is not a full month yet
    expect(f.monthsLeft).toBe(6);
    expect(f.eac).toBe(28_000); // 10,000 + 3,000 × 6
    expect(f.items.filter((i) => i.kind === 'projection').map((i) => i.month)).toEqual(['2027-07', '2027-08', '2027-09', '2027-10', '2027-11', '2027-12']);
  });

  it('use only the months the project has run when it is young', () => {
    const f = buildForecast(base({ today: '2027-02-15', costs: [cost('2027-01-10', 4_000)] }));
    expect(f.burnRate).toBe(4_000); // one full month so far
    expect(f.eac).toBe(4_000 + 4_000 * 10); // March to December
  });

  it('count money spent before the official start date', () => {
    const f = buildForecast(base({ today: '2027-01-20', costs: [cost('2026-11-10', 6_000), cost('2026-12-10', 3_000)] }));
    expect(f.burnRate).toBe(4_500); // November and December; October is before the first cost
  });

  it('stop being projected once the project has ended', () => {
    const f = buildForecast(base({ today: '2028-02-10', costs: [cost('2027-12-10', 9_000)] }));
    expect([f.monthsLeft, f.eac]).toEqual([0, 9_000]);
  });
});

describe('budget', () => {
  it('is the budget lines plus approved change, or the project budget when there are no lines', () => {
    const changes = [{ status: 'approved', budget_impact: '10000.00' }, { status: 'implemented', budget_impact: -2_000 }, { status: 'submitted', budget_impact: 500_000 }];
    const lines = buildForecast(base({ changes, budgetLines: [{ category: 'travel', planned_amount: 100_000 }, { category: 'training', planned_amount: '50000.00' }] }));
    expect([lines.bac, lines.bacSource, lines.approvedChange]).toEqual([158_000, 'lines', 8_000]);
    const none = buildForecast(base({ changes }));
    expect([none.bac, none.bacSource]).toEqual([1_008_000, 'project']);
  });

  it('is on track under 1% over, at risk up to 5% over, over budget beyond', () => {
    expect(budgetHealth(100_000, 80_000)).toBe('green');
    expect(budgetHealth(100_000, 100_900)).toBe('green');
    expect(budgetHealth(100_000, 101_000)).toBe('amber');
    expect(budgetHealth(100_000, 105_000)).toBe('amber');
    expect(budgetHealth(100_000, 105_001)).toBe('red');
    expect(budgetHealth(0, 0)).toBe('green');
    expect(budgetHealth(0, 1)).toBe('red');
  });

  it('breaks down by category and draws curves that end on the totals', () => {
    const f = buildForecast(base({
      budgetLines: [{ category: 'travel', planned_amount: 20_000 }, { category: 'internal_staff', planned_amount: 60_000 }],
      costs: [cost('2027-03-05', 3_000), cost('2027-04-20', 6_000)],
      resources: [person({ months: [{ month: '2027-05-01', value: 100 }, { month: '2027-08-01', value: 100 }] })],
    }));
    expect(f.categories).toEqual([
      { category: 'internal_staff', planned: 60_000, actual: 10_000, forecast: 20_000, variance: 40_000 },
      { category: 'travel', planned: 20_000, actual: 9_000, forecast: 27_000, variance: -7_000 }, // 9,000 + 3,000 × 6
    ]);
    expect(f.eac).toBe(47_000);
    expect(f.health).toBe('green');
    expect(f.months).toHaveLength(12);
    expect(f.months.at(-1)).toMatchObject({ month: '2027-12', baseline: 80_000, forecast: 47_000, actual: null });
    expect(f.months.find((m) => m.month === '2027-06')).toMatchObject({ baseline: 40_000, actual: 19_000, forecast: 19_000 });
    expect(f.months.find((m) => m.month === '2027-04')).toMatchObject({ actual: 9_000, forecast: null });
  });
});
