// Pure rules for the delivery modules: testing, cutover, data migration and training.

/** A ratio as a whole percentage, or null when there is nothing to divide by. */
export function pct(part: number, whole: number): number | null {
  return whole > 0 ? Math.round((part / whole) * 100) : null;
}

// ---------------------------------------------------------------- testing

export const EXECUTED = ['passed', 'failed', 'blocked'];

export interface TestStats {
  total: number;
  executed: number;
  passed: number;
  failed: number;
  blocked: number;
  /** Passed ÷ (passed + failed). Blocked and deferred cases do not count either way. */
  passRate: number | null;
  executedPct: number | null;
}

export function testStats(cases: Record<string, unknown>[]): TestStats {
  const count = (s: string) => cases.filter((c) => c.status === s).length;
  const [passed, failed, blocked] = [count('passed'), count('failed'), count('blocked')];
  const executed = passed + failed + blocked;
  return { total: cases.length, executed, passed, failed, blocked, passRate: pct(passed, passed + failed), executedPct: pct(executed, cases.length) };
}

// ---------------------------------------------------------------- cutover

// Cutover times are wall-clock text, 'YYYY-MM-DDTHH:MM', with no time zone.
const minutes = (t: string) => Math.round(Date.parse(`${t.slice(0, 16)}:00Z`) / 60_000);

export function hoursBetween(from: string, to: string): number {
  return Math.round(((minutes(to) - minutes(from)) / 60) * 10) / 10;
}

export function addHours(time: string, hours: number): string {
  return new Date((minutes(time) + Math.round(hours * 60)) * 60_000).toISOString().slice(0, 16);
}

export interface Activity {
  id: string;
  status: string;
  planned_start: string | null;
  planned_end: string | null;
  actual_end?: string | null;
  predecessor_id?: string | null;
}

const OPEN = ['not_started', 'in_progress', 'blocked', 'delayed'];

/**
 * Hours late (positive) or early (negative). A finished activity is measured at its actual
 * end; one still open and past its planned end is measured against now.
 */
export function varianceHours(a: Activity, now: string): number | null {
  if (!a.planned_end) return null;
  if (a.actual_end) return hoursBetween(a.planned_end, a.actual_end);
  if (OPEN.includes(a.status) && minutes(now) > minutes(a.planned_end)) return hoursBetween(a.planned_end, now);
  return null;
}

/** An activity is late when it is marked Delayed, or is still open past its planned end. */
export function isLate(a: Activity, now: string): boolean {
  return a.status === 'delayed' || (OPEN.includes(a.status) && Boolean(a.planned_end) && minutes(now) > minutes(a.planned_end!));
}

/** The open activities that sit behind a late one in a predecessor chain. */
export function behindADelay(activities: Activity[], now: string): Set<string> {
  const byId = new Map(activities.map((a) => [a.id, a]));
  const hit = new Set<string>();
  for (const a of activities) {
    if (!OPEN.includes(a.status)) continue;
    const seen = new Set<string>();
    for (let p = byId.get(a.predecessor_id ?? ''); p && !seen.has(p.id); p = byId.get(p.predecessor_id ?? '')) {
      seen.add(p.id);
      if (isLate(p, now)) {
        hit.add(a.id);
        break;
      }
    }
  }
  return hit;
}

export interface RunbookStep {
  sequence: number;
  category: string;
  title: string;
  hours: number;
  checkpoint: boolean;
}

// The default runbook: our own wording, a starting point to edit. Hours are placeholders.
const RUNBOOK: [string, string, number, boolean?][] = [
  ['pre_cutover', 'Confirm cutover team, contact list and war-room schedule', 2],
  ['pre_cutover', 'Freeze transports and configuration in the source landscape', 2],
  ['pre_cutover', 'Confirm production system readiness and final transport import', 4],
  ['pre_cutover', 'Entry go/no-go: readiness review with the steering group', 1, true],
  ['technical_cutover', 'Stop interfaces and batch jobs; lock business users', 2],
  ['technical_cutover', 'Take final backup of legacy and target systems', 3],
  ['technical_cutover', 'Close open periods and reconcile legacy balances', 4],
  ['data_load', 'Load master data', 8],
  ['data_load', 'Load open items and balances', 8],
  ['validation', 'Reconcile loaded data against legacy reports', 4],
  ['validation', 'Business smoke test of critical processes', 4],
  ['go_no_go', 'Final go/no-go decision', 1, true],
  ['post_go_live', 'Unlock users; restart interfaces and batch jobs', 2],
  ['post_go_live', 'First business transactions under hypercare watch', 4],
  ['post_go_live', 'Day-one review and issue triage', 2],
];
const RUNBOOK_SWAPS: Record<string, [string, string]> = {
  sap_activate_system_conversion: ['Run conversion (downtime)', 'Post-conversion activities and finance reconciliation'],
  sap_activate_upgrade: ['Run upgrade (downtime)', 'Post-upgrade checks and custom code corrections'],
};

/** The default runbook for a project type: 15 activities, two of them swapped for conversions and upgrades. */
export function runbookSteps(variantKey: string): RunbookStep[] {
  const swap = RUNBOOK_SWAPS[variantKey];
  return RUNBOOK.map(([category, title, hours, checkpoint], i) => ({
    sequence: i + 1,
    category: swap && (i === 7 || i === 8) ? 'technical_cutover' : category,
    title: swap && i === 7 ? swap[0] : swap && i === 8 ? swap[1] : title,
    hours,
    checkpoint: Boolean(checkpoint),
  }));
}

/** Places the steps back to back, starting at 08:00 fourteen days before the project ends. */
export function scheduleRunbook(steps: RunbookStep[], projectEnd: string): (RunbookStep & { planned_start: string; planned_end: string })[] {
  let cursor = addHours(`${projectEnd}T08:00`, -14 * 24);
  return steps.map((s) => {
    const planned_start = cursor;
    cursor = addHours(cursor, s.hours);
    return { ...s, planned_start, planned_end: cursor };
  });
}

// ---------------------------------------------------------------- data migration

export const LOAD_CYCLES = ['mock_1', 'mock_2', 'mock_3', 'dress_rehearsal', 'cutover_load'] as const;

/** Rejected ÷ extracted, in percent with one decimal. */
export function errorRate(rejected: unknown, extracted: unknown): number | null {
  const e = Number(extracted);
  return e > 0 ? Math.round((Number(rejected) / e) * 1000) / 10 : null;
}

export interface Load {
  object_id: unknown;
  cycle: unknown;
  status: unknown;
  extracted: unknown;
  loaded: unknown;
  rejected: unknown;
}

/** The furthest cycle that has a completed load, with its totals across all objects. */
export function latestCycle(loads: Load[]): { cycle: string; loaded: number; errorRate: number | null } | null {
  const done = loads.filter((l) => l.status === 'completed');
  const cycle = [...LOAD_CYCLES].reverse().find((c) => done.some((l) => l.cycle === c));
  if (!cycle) return null;
  const mine = done.filter((l) => l.cycle === cycle);
  const sum = (key: 'extracted' | 'loaded' | 'rejected') => mine.reduce((n, l) => n + Number(l[key] ?? 0), 0);
  return { cycle, loaded: sum('loaded'), errorRate: errorRate(sum('rejected'), sum('extracted')) };
}

/** The target across objects, weighted by how many records each one holds. */
export function weightedTarget(objects: { record_volume: unknown; error_target_pct: unknown }[]): number | null {
  const volume = objects.reduce((n, o) => n + Number(o.record_volume ?? 0), 0);
  if (volume <= 0) return null;
  return Math.round((objects.reduce((n, o) => n + Number(o.record_volume ?? 0) * Number(o.error_target_pct ?? 0), 0) / volume) * 10) / 10;
}

// ---------------------------------------------------------------- training

/** Trained ÷ people to train, across audiences. */
export function readiness(audiences: { people_to_train: unknown; trained: unknown }[]): number | null {
  return pct(audiences.reduce((n, a) => n + Number(a.trained ?? 0), 0), audiences.reduce((n, a) => n + Number(a.people_to_train ?? 0), 0));
}
