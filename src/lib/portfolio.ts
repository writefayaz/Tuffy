// Pure rules for the portfolio view: adding up projects that keep their books in
// different currencies.

export interface Rate {
  currency: string;
  rate: number;
  as_of?: string;
}

export interface MoneyRow {
  name: string;
  currency: string;
  /** Null when the person looking may not see this project's budget. */
  money: { bac: number; actual: number; eac: number } | null;
}

export interface PortfolioTotals {
  currency: string;
  bac: number;
  actual: number;
  eac: number;
  /** Budget minus forecast. Negative means over budget. */
  variance: number;
  counted: number;
  /** Projects left out because their currency has no rate. */
  missingRate: string[];
}

const round = (n: number) => Math.round(n * 100) / 100;

/** The factor that turns an amount in `currency` into the reporting currency, or null if unknown. */
export function rateFor(currency: string, reporting: string, rates: Rate[]): number | null {
  if (currency === reporting) return 1;
  const found = rates.find((r) => r.currency === currency);
  return found && found.rate > 0 ? found.rate : null;
}

export function convert(amount: number, currency: string, reporting: string, rates: Rate[]): number | null {
  const rate = rateFor(currency, reporting, rates);
  return rate === null ? null : round(amount * rate);
}

/**
 * Totals in the reporting currency. A project with no rate is left out and named, never
 * guessed at; a project whose budget the person may not see is simply not counted.
 */
export function portfolioTotals(rows: MoneyRow[], reporting: string, rates: Rate[]): PortfolioTotals {
  const totals: PortfolioTotals = { currency: reporting, bac: 0, actual: 0, eac: 0, variance: 0, counted: 0, missingRate: [] };
  for (const row of rows) {
    if (!row.money) continue;
    const rate = rateFor(row.currency, reporting, rates);
    if (rate === null) {
      totals.missingRate.push(row.name);
      continue;
    }
    totals.bac += row.money.bac * rate;
    totals.actual += row.money.actual * rate;
    totals.eac += row.money.eac * rate;
    totals.counted += 1;
  }
  totals.bac = round(totals.bac);
  totals.actual = round(totals.actual);
  totals.eac = round(totals.eac);
  totals.variance = round(totals.bac - totals.eac);
  return totals;
}
