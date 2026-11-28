// Small pure rules shared by the server and the screens. Each one has unit tests.

export type RiskLevel = 'low' | 'medium' | 'high' | 'critical';

/** Risk score = probability (1 to 4) × impact (1 to 4). */
export function riskScore(probability: number, impact: number): number {
  return probability * impact;
}

/** Critical 12 to 16, High 9, Medium 6 to 8, Low 1 to 4. */
export function riskLevel(score: number): RiskLevel {
  if (score >= 12) return 'critical';
  if (score >= 9) return 'high';
  if (score >= 6) return 'medium';
  return 'low';
}

const SEVERITY: RiskLevel[] = ['low', 'medium', 'high', 'critical'];

/** When a risk becomes an issue, the issue's severity is the risk's impact. */
export function severityFromImpact(impact: number): RiskLevel {
  return SEVERITY[Math.min(Math.max(impact, 1), 4) - 1];
}

/** An action is overdue when its due date has passed and it is neither completed nor cancelled. */
export function isOverdue(dueDate: string | null, status: string, today: string): boolean {
  return Boolean(dueDate) && dueDate! < today && status !== 'completed' && status !== 'cancelled';
}

export interface Criterion {
  status: string;
  mandatory: boolean;
}

const DONE = ['met', 'waived'];

/** Gate progress = (met + waived) ÷ (criteria that apply). */
export function gateProgress(criteria: Criterion[]): { met: number; total: number; pct: number } {
  const applicable = criteria.filter((c) => c.status !== 'not_applicable');
  const met = applicable.filter((c) => DONE.includes(c.status)).length;
  return { met, total: applicable.length, pct: applicable.length === 0 ? 0 : Math.round((met / applicable.length) * 100) };
}

/** A gate may be passed outright only when every mandatory criterion is met or waived. */
export function mandatoryMet(criteria: Criterion[]): boolean {
  return criteria.filter((c) => c.mandatory && c.status !== 'not_applicable').every((c) => DONE.includes(c.status));
}

/** Ready for review: every mandatory criterion met or waived, and progress at 100%. */
export function gateReady(criteria: Criterion[]): boolean {
  const p = gateProgress(criteria);
  return p.total > 0 && p.met === p.total && mandatoryMet(criteria);
}

export const GATE_DECIDED = ['passed', 'conditionally_passed', 'failed'];

/** The status a gate takes from its criteria, until somebody decides it. */
export function gateStatusFromCriteria(criteria: Criterion[], current: string): string {
  if (GATE_DECIDED.includes(current) || current === 'deferred') return current;
  if (gateReady(criteria)) return 'ready_for_review';
  return criteria.some((c) => c.status !== 'not_started') ? 'in_progress' : 'not_started';
}

// ---------------------------------------------------------------- WRICEF stages

export const BUILD_STAGES = ['fs', 'ts', 'dev', 'ut', 'it', 'uat'] as const;
export type BuildStage = (typeof BUILD_STAGES)[number];

/** Specification and development stages finish at Approved or Completed; test stages at Passed or Completed. */
export function stageDone(stage: BuildStage, status: string): boolean {
  return ['fs', 'ts', 'dev'].includes(stage) ? ['approved', 'completed'].includes(status) : ['passed', 'completed'].includes(status);
}

/** An object's current stage is the first one that is not finished; "done" when all six are. */
export function currentStage(object: Record<string, unknown>): BuildStage | 'done' {
  return BUILD_STAGES.find((s) => !stageDone(s, String(object[`${s}_status`] ?? 'not_started'))) ?? 'done';
}

/** The stage status a linked specification document dictates, or null to leave the stage alone. */
export function stageFromDocument(documentStatus: string): string | null {
  return { draft: 'in_progress', in_review: 'reviewed', approved: 'approved' }[documentStatus] ?? null;
}

// ---------------------------------------------------------------- dependencies

export interface DatedTask {
  start_date: string;
  end_date: string;
  is_milestone?: boolean;
}

const dayNumber = (iso: string) => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86_400_000);

/**
 * How many days a successor breaks its dependency by; 0 or less means the dates fit.
 * Dates are whole days, so "finish to start" lets the successor begin the day after the
 * predecessor ends. A milestone has no length and may share that day.
 */
export function dependencyConflict(type: string, lagDays: number, pred: DatedTask, succ: DatedTask): number {
  const nextDay = pred.is_milestone || succ.is_milestone ? 0 : 1;
  switch (type) {
    case 'ss':
      return dayNumber(pred.start_date) + lagDays - dayNumber(succ.start_date);
    case 'ff':
      return dayNumber(pred.end_date) + lagDays - dayNumber(succ.end_date);
    case 'sf':
      return dayNumber(pred.start_date) + lagDays - dayNumber(succ.end_date);
    default:
      return dayNumber(pred.end_date) + nextDay + lagDays - dayNumber(succ.start_date);
  }
}

/** True when adding "from → to" would close a loop in the links that already exist. */
export function wouldLoop(links: { predecessor_id: string; successor_id: string }[], from: string, to: string): boolean {
  const next = new Map<string, string[]>();
  for (const l of links) next.set(l.predecessor_id, [...(next.get(l.predecessor_id) ?? []), l.successor_id]);
  const seen = new Set<string>();
  const stack = [to];
  while (stack.length > 0) {
    const at = stack.pop()!;
    if (at === from) return true;
    if (seen.has(at)) continue;
    seen.add(at);
    stack.push(...(next.get(at) ?? []));
  }
  return false;
}

// ---------------------------------------------------------------- budget

/** The budget after approved change: the original plus every approved or implemented change request. */
export function revisedBudget(budget: number, changes: { status: string; budget_impact: unknown }[]): number {
  return changes
    .filter((c) => c.status === 'approved' || c.status === 'implemented')
    .reduce((sum, c) => sum + (Number(c.budget_impact) || 0), budget);
}
