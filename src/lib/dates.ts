// Dates are handled as 'YYYY-MM-DD' strings and day counts, never as local-time Date objects.

const DAY = 86_400_000;

export function toDayNumber(iso: string): number {
  return Math.round(Date.parse(`${iso}T00:00:00Z`) / DAY);
}

export function fromDayNumber(day: number): string {
  return new Date(day * DAY).toISOString().slice(0, 10);
}

export function todayIso(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export function isIsoDate(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
}

export function addDays(iso: string, days: number): string {
  return fromDayNumber(toDayNumber(iso) + days);
}

export function daysBetween(from: string, to: string): number {
  return toDayNumber(to) - toDayNumber(from);
}

export interface Span {
  start: string;
  end: string;
}

/**
 * Splits a project's dates into back-to-back phases by weight.
 * The first phase starts on the project start and the last ends on the project end.
 */
export function spreadPhases(start: string, end: string, weights: number[]): Span[] {
  const first = toDayNumber(start);
  const total = toDayNumber(end) - first + 1;
  const sum = weights.reduce((a, b) => a + b, 0);
  const spans: Span[] = [];
  let used = 0;
  let cursor = first;
  weights.forEach((weight, i) => {
    used += weight;
    const isLast = i === weights.length - 1;
    const endDay = isLast ? first + total - 1 : Math.max(cursor, first + Math.round((total * used) / sum) - 1);
    spans.push({ start: fromDayNumber(cursor), end: fromDayNumber(endDay) });
    cursor = Math.min(endDay + 1, first + total - 1);
  });
  return spans;
}

/** Places a task inside a phase from its start and end percentages. */
export function placeInSpan(span: Span, startPct: number, endPct: number): Span {
  const first = toDayNumber(span.start);
  const length = toDayNumber(span.end) - first;
  const s = first + Math.round((length * startPct) / 100);
  const e = first + Math.round((length * endPct) / 100);
  return { start: fromDayNumber(s), end: fromDayNumber(Math.max(s, e)) };
}
