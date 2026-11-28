// The two rules agents. They read what is already in the project and work out a verdict;
// no AI is involved, so they always run and always give the same answer for the same data.
import { addHours, hoursBetween, isLate, varianceHours, type Activity } from './delivery';

export interface GateVerdict {
  verdict: 'ready' | 'conditional' | 'not_ready';
  /** Mandatory criteria that are neither met nor waived. */
  openMandatory: string[];
  /** Optional criteria still open. */
  openOptional: string[];
  metPct: number | null;
}

const CLOSED = ['met', 'waived', 'not_applicable'];

/**
 * Ready: every criterion is closed. Conditional: every mandatory one is closed but
 * optional ones are open, so the gate could pass with conditions. Not ready: a mandatory
 * criterion is still open.
 */
export function gateReadiness(criteria: { text: string; status: string; mandatory: boolean }[]): GateVerdict {
  const open = criteria.filter((c) => !CLOSED.includes(c.status));
  const openMandatory = open.filter((c) => c.mandatory).map((c) => c.text);
  const openOptional = open.filter((c) => !c.mandatory).map((c) => c.text);
  const counted = criteria.filter((c) => c.status !== 'not_applicable');
  return {
    verdict: openMandatory.length > 0 ? 'not_ready' : openOptional.length > 0 ? 'conditional' : 'ready',
    openMandatory,
    openOptional,
    metPct: counted.length ? Math.round((counted.filter((c) => c.status === 'met' || c.status === 'waived').length / counted.length) * 100) : null,
  };
}

export interface CutoverVerdict {
  /** Hours the runbook is running behind right now; 0 when on or ahead of plan. */
  slippageHours: number;
  plannedFinish: string | null;
  /** The planned finish pushed out by the current slippage. */
  projectedFinish: string | null;
  late: number;
  remaining: number;
  /** Go/no-go checkpoints not yet completed. */
  openCheckpoints: number;
  risk: 'low' | 'medium' | 'high';
}

/**
 * Slippage is the worst lateness among activities that are open now or have finished most
 * recently: what is late and unrecovered carries to the end, because the runbook is a chain.
 * Risk is high at 4 hours or more behind or with a blocked activity, medium when behind at all.
 */
export function cutoverAssessment(activities: (Activity & { sequence?: unknown; is_checkpoint?: unknown })[], now: string): CutoverVerdict {
  const open = activities.filter((a) => !['completed', 'skipped'].includes(a.status));
  const planned = activities.map((a) => a.planned_end).filter((x): x is string => Boolean(x)).sort();
  const plannedFinish = planned.at(-1) ?? null;
  const lateNow = open.filter((a) => isLate(a, now));
  const done = activities.filter((a) => a.status === 'completed' && a.actual_end).sort((a, b) => String(a.actual_end).localeCompare(String(b.actual_end)));
  const lastDone = done.at(-1);
  const slippageHours = Math.max(0, ...lateNow.map((a) => varianceHours(a, now) ?? 0), open.length > 0 && lastDone ? (varianceHours(lastDone, now) ?? 0) : 0);
  const blocked = open.some((a) => a.status === 'blocked');
  return {
    slippageHours,
    plannedFinish,
    projectedFinish: plannedFinish && open.length > 0 ? addHours(plannedFinish, slippageHours) : plannedFinish,
    late: lateNow.length,
    remaining: open.length,
    openCheckpoints: open.filter((a) => a.is_checkpoint).length,
    risk: blocked || slippageHours >= 4 ? 'high' : slippageHours > 0 ? 'medium' : 'low',
  };
}

/** Hours from now until the projected finish; negative once it has passed. */
export function hoursToFinish(verdict: CutoverVerdict, now: string): number | null {
  return verdict.projectedFinish ? hoursBetween(now, verdict.projectedFinish) : null;
}
