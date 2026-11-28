// The budget forecast. Pure functions: the same inputs always give the same figures,
// and every figure can be traced to the rows that make it up.
//
// One home per cost, so nothing is counted twice:
// - People: each allocated month is a cost. Months before this one are actual; this month
//   and later are forecast.
// - Contracts: a paid milestone is actual in the month it was paid. A planned or invoiced
//   one is forecast in its due month, or in this month if it is overdue. Draft contracts
//   are left out; a terminated contract counts only what was paid.
// - A cost entry booked as payroll or contractor replaces the planned people cost of that
//   kind for its month and category. An entry linked to a contract is not counted itself;
//   the contract's milestones carry that money.
import type { Rag } from './health';

export interface ForecastInput {
  today: string;
  project: { start_date: string; end_date: string; budget: number | null };
  budgetLines: { category: string; planned_amount: unknown }[];
  changes: { status: string; budget_impact: unknown }[];
  costs: { id?: string; description?: string; category: string; amount: unknown; cost_date: string; booked_as: string; contract_id?: string | null }[];
  resources: {
    id: string;
    name: string;
    kind: string;
    cost_category: string | null;
    annual_cost: unknown;
    day_rate: unknown;
    fte_pct: unknown;
    months: { month: string; value: unknown }[];
  }[];
  contracts: {
    id: string;
    vendor: string;
    status: string;
    budget_category: string | null;
    milestones: { name: string; amount: unknown; due_date: string; status: string; paid_on: string | null }[];
  }[];
}

export interface ForecastItem {
  bucket: 'actual' | 'forecast';
  kind: 'cost' | 'people' | 'milestone' | 'projection';
  month: string;
  category: string;
  label: string;
  amount: number;
}

export interface Forecast {
  /** Budget at completion: the budget lines (or the project budget if there are none) plus approved change. */
  bac: number;
  bacSource: 'lines' | 'project' | 'none';
  approvedChange: number;
  actual: number;
  /** Average monthly actual over the last three full months. */
  burnRate: number;
  /** Estimate at completion. */
  eac: number;
  /** Variance at completion: budget minus estimate. Negative means over budget. */
  vac: number;
  health: Rag;
  monthsLeft: number;
  items: ForecastItem[];
  categories: { category: string; planned: number; actual: number; forecast: number; variance: number }[];
  months: { month: string; baseline: number; actual: number | null; forecast: number | null }[];
}

export const WORKING_DAYS_PER_YEAR = 220;
export const UNCATEGORISED = 'uncategorised';

const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0);
const round = (n: number) => Math.round(n * 100) / 100;
export const monthOf = (iso: string) => iso.slice(0, 7);

/** 'YYYY-MM' moved by a number of months. */
export function addMonths(month: string, by: number): string {
  const total = Number(month.slice(0, 4)) * 12 + Number(month.slice(5, 7)) - 1 + by;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}`;
}

export function monthsBetween(from: string, to: string): string[] {
  const list: string[] = [];
  for (let m = from; m <= to; m = addMonths(m, 1)) list.push(m);
  return list;
}

/** What one allocated month of a person costs. */
export function personMonthCost(resource: ForecastInput['resources'][number], value: unknown): number {
  if (resource.kind === 'payroll') {
    const annual = num(resource.annual_cost) || num(resource.day_rate) * WORKING_DAYS_PER_YEAR;
    const fte = resource.fte_pct === null || resource.fte_pct === undefined || resource.fte_pct === '' ? 100 : num(resource.fte_pct);
    return round((annual / 12) * (fte / 100) * (num(value) / 100));
  }
  if (resource.kind === 'contractor') return round(num(resource.day_rate) * num(value));
  // A contract delivery team is paid through its contract, not here.
  return 0;
}

/** On track under 1% over, at risk up to 5% over, over budget beyond that. */
export function budgetHealth(bac: number, eac: number): Rag {
  if (bac <= 0) return eac > 0 ? 'red' : 'green';
  const over = (eac - bac) / bac;
  return over < 0.01 ? 'green' : over <= 0.05 ? 'amber' : 'red';
}

export function buildForecast(input: ForecastInput): Forecast {
  const thisMonth = monthOf(input.today);
  const items: ForecastItem[] = [];

  // Cost entries. Booked payroll and contractor entries also mark the people cost they replace.
  const replaced = new Set<string>();
  for (const c of input.costs) {
    if (c.contract_id) continue;
    const month = monthOf(c.cost_date);
    if (c.booked_as === 'payroll' || c.booked_as === 'contractor') replaced.add(`${c.booked_as}|${month}|${c.category}`);
    items.push({ bucket: 'actual', kind: 'cost', month, category: c.category, label: c.description ?? '', amount: num(c.amount) });
  }

  // People.
  for (const r of input.resources) {
    const category = r.cost_category ?? UNCATEGORISED;
    for (const m of r.months) {
      const month = monthOf(m.month);
      const amount = personMonthCost(r, m.value);
      if (amount === 0 || replaced.has(`${r.kind}|${month}|${category}`)) continue;
      items.push({ bucket: month < thisMonth ? 'actual' : 'forecast', kind: 'people', month, category, label: r.name, amount });
    }
  }

  // Contracts.
  for (const c of input.contracts) {
    if (c.status === 'draft') continue;
    const category = c.budget_category ?? UNCATEGORISED;
    for (const m of c.milestones) {
      const label = `${c.vendor}: ${m.name}`;
      if (m.status === 'paid') {
        items.push({ bucket: 'actual', kind: 'milestone', month: monthOf(m.paid_on ?? m.due_date), category, label, amount: num(m.amount) });
      } else if (c.status !== 'terminated') {
        const due = monthOf(m.due_date);
        items.push({ bucket: 'forecast', kind: 'milestone', month: due < thisMonth ? thisMonth : due, category, label, amount: num(m.amount) });
      }
    }
  }

  // Other costs are projected forward at their recent pace: the average of the last three
  // full months, counting only months since the project started (or first spent money).
  const startMonth = monthOf(input.project.start_date);
  const endMonth = monthOf(input.project.end_date);
  const firstMonth = [startMonth, ...items.map((i) => i.month)].sort()[0];
  const window = [3, 2, 1].map((n) => addMonths(thisMonth, -n)).filter((m) => m >= firstMonth);
  const monthsLeft = thisMonth > endMonth ? 0 : monthsBetween(thisMonth, endMonth).length - 1;
  const inWindow = (i: ForecastItem) => i.bucket === 'actual' && window.includes(i.month);
  const burnRate = window.length ? round(items.filter(inWindow).reduce((s, i) => s + i.amount, 0) / window.length) : 0;
  if (window.length > 0 && monthsLeft > 0) {
    const others = input.costs.filter((c) => !c.contract_id && c.booked_as === 'other' && window.includes(monthOf(c.cost_date)));
    for (const category of new Set(others.map((c) => c.category))) {
      const pace = others.filter((c) => c.category === category).reduce((s, c) => s + num(c.amount), 0) / window.length;
      for (let n = 1; n <= monthsLeft; n++) {
        items.push({ bucket: 'forecast', kind: 'projection', month: addMonths(thisMonth, n), category, label: '', amount: round(pace) });
      }
    }
  }

  const sum = (list: ForecastItem[]) => round(list.reduce((s, i) => s + i.amount, 0));
  const lineTotal = round(input.budgetLines.reduce((s, l) => s + num(l.planned_amount), 0));
  const bacSource = input.budgetLines.length > 0 ? 'lines' : input.project.budget !== null ? 'project' : 'none';
  const approvedChange = round(
    input.changes.filter((c) => c.status === 'approved' || c.status === 'implemented').reduce((s, c) => s + num(c.budget_impact), 0),
  );
  const bac = round((bacSource === 'lines' ? lineTotal : num(input.project.budget)) + approvedChange);
  const actual = sum(items.filter((i) => i.bucket === 'actual'));
  const eac = sum(items);

  const names = new Set([...input.budgetLines.map((l) => l.category), ...items.map((i) => i.category)]);
  const categories = [...names].sort().map((category) => {
    const planned = round(input.budgetLines.filter((l) => l.category === category).reduce((s, l) => s + num(l.planned_amount), 0));
    const mine = items.filter((i) => i.category === category);
    const forecast = sum(mine);
    return { category, planned, actual: sum(mine.filter((i) => i.bucket === 'actual')), forecast, variance: round(planned - forecast) };
  });

  // The curves, as running totals. The baseline spreads the budget evenly over the project's months.
  const span = monthsBetween(
    [startMonth, ...items.map((i) => i.month)].sort()[0],
    [endMonth, thisMonth, ...items.map((i) => i.month)].sort().at(-1)!,
  );
  const projectMonths = monthsBetween(startMonth, endMonth);
  let running = 0;
  const months = span.map((month) => {
    running += sum(items.filter((i) => i.month === month));
    const elapsed = projectMonths.filter((m) => m <= month).length;
    return {
      month,
      baseline: round((bac * elapsed) / projectMonths.length),
      actual: month <= thisMonth ? round(sum(items.filter((i) => i.bucket === 'actual' && i.month <= month))) : null,
      forecast: month >= thisMonth ? round(running) : null,
    };
  });

  return { bac, bacSource, approvedChange, actual, burnRate, eac, vac: round(bac - eac), health: budgetHealth(bac, eac), monthsLeft, items, categories, months };
}
