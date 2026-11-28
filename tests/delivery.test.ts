import { describe, expect, it } from 'vitest';
import { addHours, behindADelay, errorRate, hoursBetween, isLate, latestCycle, readiness, runbookSteps, scheduleRunbook, testStats, varianceHours, weightedTarget, type Activity } from '@/lib/delivery';

describe('testing', () => {
  it('works out pass rate from passed and failed only', () => {
    const cases = ['passed', 'passed', 'passed', 'failed', 'blocked', 'not_executed', 'deferred', 'in_progress'].map((status) => ({ status }));
    expect(testStats(cases)).toEqual({ total: 8, executed: 5, passed: 3, failed: 1, blocked: 1, passRate: 75, executedPct: 63 });
  });

  it('has no pass rate before anything has passed or failed', () => {
    expect(testStats([{ status: 'not_executed' }, { status: 'blocked' }])).toMatchObject({ passRate: null, executedPct: 50 });
    expect(testStats([])).toMatchObject({ passRate: null, executedPct: null });
  });
});

describe('cutover', () => {
  const act = (id: string, more: Partial<Activity> = {}): Activity => ({
    id, status: 'not_started', planned_start: '2027-09-04T08:00', planned_end: '2027-09-04T12:00', actual_end: null, predecessor_id: null, ...more,
  });

  it('adds and measures hours across midnight', () => {
    expect(addHours('2027-09-04T22:00', 5)).toBe('2027-09-05T03:00');
    expect(addHours('2027-09-04T08:00', -14 * 24)).toBe('2027-08-21T08:00');
    expect(hoursBetween('2027-09-04T22:00', '2027-09-05T03:30')).toBe(5.5);
  });

  it('measures a finished activity at its actual end', () => {
    expect(varianceHours(act('a', { status: 'completed', actual_end: '2027-09-04T15:00' }), '2027-09-09T00:00')).toBe(3);
    expect(varianceHours(act('a', { status: 'completed', actual_end: '2027-09-04T11:00' }), '2027-09-09T00:00')).toBe(-1);
    expect(varianceHours(act('a', { status: 'completed', actual_end: '2027-09-04T12:00' }), '2027-09-09T00:00')).toBe(0);
  });

  it('measures an open activity against now once its planned end has passed', () => {
    expect(varianceHours(act('a', { status: 'in_progress' }), '2027-09-04T14:30')).toBe(2.5);
    expect(varianceHours(act('a', { status: 'in_progress' }), '2027-09-04T11:00')).toBeNull();
    expect(varianceHours(act('a', { status: 'skipped' }), '2027-09-04T14:30')).toBeNull();
    expect(isLate(act('a'), '2027-09-04T12:01')).toBe(true);
    expect(isLate(act('a', { status: 'delayed' }), '2027-09-01T00:00')).toBe(true);
    expect(isLate(act('a', { status: 'completed' }), '2027-09-05T00:00')).toBe(false);
  });

  it('marks every open activity behind a late one in its chain', () => {
    const chain = [
      act('a', { status: 'completed', actual_end: '2027-09-04T12:00' }),
      act('b', { status: 'delayed', predecessor_id: 'a' }),
      act('c', { predecessor_id: 'b', planned_end: '2027-09-05T12:00' }),
      act('d', { predecessor_id: 'c', planned_end: '2027-09-05T16:00' }),
      act('e', { planned_end: '2027-09-05T12:00' }), // not in the chain
      act('f', { status: 'completed', predecessor_id: 'b', actual_end: '2027-09-04T12:00' }),
    ];
    expect([...behindADelay(chain, '2027-09-04T10:00')].sort()).toEqual(['c', 'd']);
    // A loop in the data must not hang the check.
    expect(behindADelay([act('x', { predecessor_id: 'y' }), act('y', { predecessor_id: 'x' })], '2027-09-01T00:00').size).toBe(0);
  });

  it('builds the default runbook: 15 activities, two checkpoints, swaps for conversions and upgrades', () => {
    const steps = runbookSteps('sap_activate_new_implementation');
    expect(steps).toHaveLength(15);
    expect(steps.filter((s) => s.checkpoint).map((s) => s.sequence)).toEqual([4, 12]);
    expect(steps[7].title).toBe('Load master data');
    expect(runbookSteps('sap_activate_system_conversion')[7]).toMatchObject({ title: 'Run conversion (downtime)', category: 'technical_cutover' });
    expect(runbookSteps('sap_activate_upgrade')[8].title).toBe('Post-upgrade checks and custom code corrections');
  });

  it('schedules the runbook back to back from 08:00 fourteen days before the project ends', () => {
    const plan = scheduleRunbook(runbookSteps('x'), '2027-12-31');
    expect(plan[0]).toMatchObject({ planned_start: '2027-12-17T08:00', planned_end: '2027-12-17T10:00' });
    expect(plan[1].planned_start).toBe(plan[0].planned_end);
    expect(plan.at(-1)!.planned_end).toBe('2027-12-19T11:00'); // 51 hours in all
  });
});

describe('data migration', () => {
  it('works out the error rate as rejected ÷ extracted', () => {
    expect(errorRate(30, 1000)).toBe(3);
    expect(errorRate(1, 3000)).toBe(0);
    expect(errorRate('15', '1000')).toBe(1.5);
    expect(errorRate(0, 0)).toBeNull();
  });

  it('sums the furthest cycle that has completed loads', () => {
    const load = (cycle: string, status: string, extracted: number, loaded: number, rejected: number) => ({ object_id: 'o', cycle, status, extracted, loaded, rejected });
    const loads = [load('mock_1', 'completed', 1000, 900, 100), load('mock_2', 'completed', 1000, 980, 20), load('mock_2', 'completed', 3000, 2960, 40), load('mock_3', 'planned', 0, 0, 0)];
    expect(latestCycle(loads)).toEqual({ cycle: 'mock_2', loaded: 3940, errorRate: 1.5 });
    expect(latestCycle([load('mock_1', 'failed', 10, 0, 10)])).toBeNull();
  });

  it('weights the target by record volume', () => {
    expect(weightedTarget([{ record_volume: 9000, error_target_pct: 1 }, { record_volume: 1000, error_target_pct: 5 }])).toBe(1.4);
    expect(weightedTarget([])).toBeNull();
  });
});

describe('training', () => {
  it('measures readiness across audiences', () => {
    expect(readiness([{ people_to_train: 40, trained: 10 }, { people_to_train: 60, trained: 45 }])).toBe(55);
    expect(readiness([])).toBeNull();
  });
});
