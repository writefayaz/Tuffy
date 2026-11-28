import { describe, expect, it } from 'vitest';
import { cutoverAssessment, gateReadiness } from '@/lib/agents';

describe('gate readiness agent', () => {
  const c = (text: string, status: string, mandatory = false) => ({ text, status, mandatory });

  it('is not ready while a mandatory criterion is open, and names it', () => {
    const v = gateReadiness([c('Design approved', 'in_progress', true), c('Plan signed', 'met', true), c('Sandbox', 'not_started')]);
    expect(v).toMatchObject({ verdict: 'not_ready', openMandatory: ['Design approved'], openOptional: ['Sandbox'], metPct: 33 });
  });

  it('is conditional when only optional criteria are open', () => {
    expect(gateReadiness([c('A', 'met', true), c('B', 'waived', true), c('C', 'not_met')]).verdict).toBe('conditional');
  });

  it('is ready when everything is met, waived or not applicable', () => {
    const v = gateReadiness([c('A', 'met', true), c('B', 'waived'), c('C', 'not_applicable')]);
    expect(v).toMatchObject({ verdict: 'ready', metPct: 100 });
    expect(gateReadiness([]).metPct).toBeNull();
  });
});

describe('cutover agent', () => {
  const act = (id: string, planned_end: string, status = 'not_started', more = {}) => ({
    id, status, planned_start: '2027-09-04T08:00', planned_end, actual_end: null, predecessor_id: null, is_checkpoint: false, ...more,
  });

  it('reports no slippage and low risk while everything is on plan', () => {
    const v = cutoverAssessment([act('a', '2027-09-04T10:00', 'completed', { actual_end: '2027-09-04T10:00' }), act('b', '2027-09-04T14:00')], '2027-09-04T11:00');
    expect(v).toMatchObject({ slippageHours: 0, risk: 'low', remaining: 1, plannedFinish: '2027-09-04T14:00', projectedFinish: '2027-09-04T14:00' });
  });

  it('pushes the finish out by the lateness of the activity that is open now', () => {
    const v = cutoverAssessment([act('a', '2027-09-04T10:00', 'in_progress'), act('b', '2027-09-04T14:00'), act('c', '2027-09-04T18:00', 'not_started', { is_checkpoint: true })], '2027-09-04T12:30');
    expect(v).toMatchObject({ slippageHours: 2.5, late: 1, projectedFinish: '2027-09-04T20:30', openCheckpoints: 1, risk: 'medium' });
  });

  it('carries the lateness of the last finished activity forward', () => {
    const v = cutoverAssessment([act('a', '2027-09-04T10:00', 'completed', { actual_end: '2027-09-04T15:00' }), act('b', '2027-09-04T18:00')], '2027-09-04T15:10');
    expect(v).toMatchObject({ slippageHours: 5, risk: 'high', projectedFinish: '2027-09-04T23:00' });
  });

  it('is high risk when an activity is blocked, and settles once everything is done', () => {
    expect(cutoverAssessment([act('a', '2027-09-04T10:00', 'blocked')], '2027-09-04T09:00').risk).toBe('high');
    const done = cutoverAssessment([act('a', '2027-09-04T10:00', 'completed', { actual_end: '2027-09-04T13:00' })], '2027-09-05T09:00');
    expect(done).toMatchObject({ remaining: 0, slippageHours: 0, risk: 'low', projectedFinish: '2027-09-04T10:00' });
  });
});
