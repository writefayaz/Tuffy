import { describe, expect, it } from 'vitest';
import { currentStage, dependencyConflict, revisedBudget, stageDone, stageFromDocument, wouldLoop } from '@/lib/rules';
import { placeInSpan, spreadPhases, toDayNumber } from '@/lib/dates';
import { overallHealth, scheduleHealth, worstOf, type HealthTask } from '@/lib/health';
import { suggestShortCode } from '@/server/orgs';
import { resolveRoles } from '@/server/permissions';

const task = (start: string, end: string, progress = 0, status = 'not_started'): HealthTask => ({
  start_date: start,
  end_date: end,
  progress,
  status,
  is_milestone: false,
});

describe('spreadPhases', () => {
  const spans = spreadPhases('2027-01-01', '2027-12-31', [8, 10, 20, 37, 10, 15]);

  it('starts on the project start and ends on the project end', () => {
    expect(spans[0].start).toBe('2027-01-01');
    expect(spans.at(-1)!.end).toBe('2027-12-31');
  });

  it('leaves no gap and no overlap between phases', () => {
    for (let i = 1; i < spans.length; i += 1) {
      expect(toDayNumber(spans[i].start)).toBe(toDayNumber(spans[i - 1].end) + 1);
    }
  });

  it('gives longer phases to larger weights', () => {
    const length = (i: number) => toDayNumber(spans[i].end) - toDayNumber(spans[i].start);
    expect(length(3)).toBeGreaterThan(length(2));
    expect(length(2)).toBeGreaterThan(length(0));
  });

  it('copes with a project shorter than its number of phases', () => {
    const short = spreadPhases('2027-01-01', '2027-01-03', [8, 10, 20, 37, 10, 15]);
    expect(short).toHaveLength(6);
    for (const s of short) expect(s.end >= s.start).toBe(true);
    expect(short.at(-1)!.end).toBe('2027-01-03');
  });
});

describe('placeInSpan', () => {
  it('places a milestone on one day', () => {
    expect(placeInSpan({ start: '2027-01-01', end: '2027-01-31' }, 100, 100)).toEqual({
      start: '2027-01-31',
      end: '2027-01-31',
    });
  });
  it('keeps a task inside its phase', () => {
    const p = placeInSpan({ start: '2027-01-01', end: '2027-01-31' }, 0, 50);
    expect(p).toEqual({ start: '2027-01-01', end: '2027-01-16' });
  });
});

describe('scheduleHealth', () => {
  it('is on track when nothing is due yet', () => {
    expect(scheduleHealth([task('2027-06-01', '2027-06-10')], '2027-01-01').rating).toBe('green');
  });
  it('is behind when due work has not started', () => {
    const h = scheduleHealth([task('2027-01-01', '2027-01-10')], '2027-01-10');
    expect(h.rating).toBe('red');
    expect(h.plannedPct).toBe(100);
    expect(h.donePct).toBe(0);
  });
  it('is on track at 95% of due work, slipping at 85%', () => {
    expect(scheduleHealth([task('2027-01-01', '2027-04-10', 95)], '2027-04-10').rating).toBe('green');
    expect(scheduleHealth([task('2027-01-01', '2027-04-10', 85)], '2027-04-10').rating).toBe('amber');
    expect(scheduleHealth([task('2027-01-01', '2027-04-10', 84)], '2027-04-10').rating).toBe('red');
  });
  it('weights tasks by their length', () => {
    // 90 days done, 10 days not started, all due: 90% -> slipping.
    const h = scheduleHealth(
      [task('2027-01-01', '2027-03-31', 100, 'completed'), task('2027-04-01', '2027-04-10')],
      '2027-04-10',
    );
    expect(h.rating).toBe('amber');
    expect(h.tasksDone).toBe(1);
    expect(h.tasksTotal).toBe(2);
  });
  it('ignores milestones', () => {
    const milestone = { ...task('2027-01-01', '2027-01-01'), is_milestone: true };
    expect(scheduleHealth([milestone], '2027-02-01').rating).toBe('green');
  });
});

describe('overall health', () => {
  it('takes the worst rating', () => {
    expect(worstOf('green', 'red', 'amber')).toBe('red');
  });
  it('lets a project manager make it worse but never better', () => {
    expect(overallHealth('green', 'amber')).toBe('amber');
    expect(overallHealth('red', 'green')).toBe('red');
    expect(overallHealth('amber', null)).toBe('amber');
  });
});

describe('resolveRoles', () => {
  const base = { orgRole: 'viewer', isOwner: false, projectRoles: null, inProject: false, viewAs: null };

  it('makes the owner an admin everywhere', () => {
    expect(resolveRoles({ ...base, isOwner: true, inProject: true, projectRoles: ['viewer'] }).effective).toEqual(['admin']);
  });
  it('lets project roles win over the organisation role', () => {
    const r = resolveRoles({ ...base, orgRole: 'project_manager', inProject: true, projectRoles: ['viewer'] });
    expect(r.effective).toEqual(['viewer']);
  });
  it('unites several project roles', () => {
    const r = resolveRoles({ ...base, inProject: true, projectRoles: ['test_manager', 'cutover_manager'] });
    expect(r.effective).toEqual(['cutover_manager', 'test_manager']);
  });
  it('keeps people out of projects they were not added to', () => {
    expect(resolveRoles({ ...base, orgRole: 'consultant', inProject: true, projectRoles: [] }).effective).toEqual([]);
  });
  it('lets organisation-wide roles reach every project', () => {
    const r = resolveRoles({ ...base, orgRole: 'executive_sponsor', inProject: true, projectRoles: [] });
    expect(r.effective).toEqual(['executive_sponsor']);
  });
  it('applies "view as role" only for a real admin', () => {
    expect(resolveRoles({ ...base, orgRole: 'admin', viewAs: 'viewer' }).effective).toEqual(['viewer']);
    expect(resolveRoles({ ...base, orgRole: 'project_manager', viewAs: 'admin' }).effective).toEqual(['project_manager']);
  });
  it('gives no role to someone outside the organisation', () => {
    expect(resolveRoles({ ...base, orgRole: null }).effective).toEqual([]);
  });
});

describe('suggestShortCode', () => {
  it('uses initials for several words and three letters for one', () => {
    expect(suggestShortCode('Test Works')).toBe('TW');
    expect(suggestShortCode('Acme')).toBe('ACM');
    expect(suggestShortCode('  ')).toBe('');
  });
});

import { gateProgress, gateReady, gateStatusFromCriteria, isOverdue, mandatoryMet, riskLevel, riskScore, severityFromImpact } from '@/lib/rules';

describe('risk scoring', () => {
  it('multiplies probability by impact', () => {
    expect(riskScore(3, 4)).toBe(12);
  });
  it('bands the score: critical 12 to 16, high 9, medium 6 to 8, low 1 to 4', () => {
    expect([16, 12].map(riskLevel)).toEqual(['critical', 'critical']);
    expect(riskLevel(9)).toBe('high');
    expect([8, 6].map(riskLevel)).toEqual(['medium', 'medium']);
    expect([4, 3, 2, 1].map(riskLevel)).toEqual(['low', 'low', 'low', 'low']);
  });
  it('takes issue severity from the risk impact', () => {
    expect([1, 2, 3, 4].map(severityFromImpact)).toEqual(['low', 'medium', 'high', 'critical']);
  });
});

describe('overdue', () => {
  it('is past due and neither completed nor cancelled', () => {
    expect(isOverdue('2027-01-01', 'open', '2027-01-02')).toBe(true);
    expect(isOverdue('2027-01-02', 'open', '2027-01-02')).toBe(false);
    expect(isOverdue('2027-01-01', 'completed', '2027-01-02')).toBe(false);
    expect(isOverdue('2027-01-01', 'cancelled', '2027-01-02')).toBe(false);
    expect(isOverdue(null, 'open', '2027-01-02')).toBe(false);
  });
});

describe('gate readiness', () => {
  const c = (status: string, mandatory = false) => ({ status, mandatory });

  it('counts met and waived against the criteria that apply', () => {
    expect(gateProgress([c('met'), c('waived'), c('not_applicable'), c('in_progress')])).toEqual({ met: 2, total: 3, pct: 67 });
  });
  it('is ready only when every criterion that applies is met or waived', () => {
    expect(gateReady([c('met', true), c('waived'), c('not_applicable')])).toBe(true);
    expect(gateReady([c('met', true), c('in_progress')])).toBe(false);
    expect(gateReady([])).toBe(false);
  });
  it('lets a gate pass with optional criteria open, but not with a mandatory one open', () => {
    expect(mandatoryMet([c('met', true), c('not_started')])).toBe(true);
    expect(mandatoryMet([c('not_met', true), c('met')])).toBe(false);
    expect(mandatoryMet([c('not_applicable', true)])).toBe(true);
  });
  it('derives the gate status from its criteria until it is decided', () => {
    expect(gateStatusFromCriteria([c('not_started', true)], 'not_started')).toBe('not_started');
    expect(gateStatusFromCriteria([c('in_progress', true)], 'not_started')).toBe('in_progress');
    expect(gateStatusFromCriteria([c('met', true)], 'in_progress')).toBe('ready_for_review');
    expect(gateStatusFromCriteria([c('not_met', true)], 'ready_for_review')).toBe('in_progress');
    expect(gateStatusFromCriteria([c('not_met', true)], 'passed')).toBe('passed');
  });
});

describe('WRICEF stages', () => {
  const object = (statuses: Partial<Record<string, string>>) => ({
    fs_status: 'not_started', ts_status: 'not_started', dev_status: 'not_started', ut_status: 'not_started', it_status: 'not_started', uat_status: 'not_started',
    ...statuses,
  });

  it('finishes specification and development at Approved, tests at Passed', () => {
    expect(stageDone('fs', 'approved')).toBe(true);
    expect(stageDone('dev', 'completed')).toBe(true);
    expect(stageDone('dev', 'passed')).toBe(false);
    expect(stageDone('uat', 'passed')).toBe(true);
    expect(stageDone('uat', 'approved')).toBe(false);
    expect(stageDone('fs', 'reviewed')).toBe(false);
  });

  it('puts an object in the first stage it has not finished', () => {
    expect(currentStage(object({}))).toBe('fs');
    expect(currentStage(object({ fs_status: 'approved', ts_status: 'in_progress' }))).toBe('ts');
    expect(currentStage(object({ fs_status: 'approved', ts_status: 'completed', dev_status: 'code_review' }))).toBe('dev');
    // A later stage that is finished does not skip an earlier one that is not.
    expect(currentStage(object({ fs_status: 'approved', ts_status: 'reviewed', dev_status: 'completed' }))).toBe('ts');
    expect(currentStage(object({ fs_status: 'approved', ts_status: 'approved', dev_status: 'approved', ut_status: 'passed', it_status: 'failed' }))).toBe('it');
    expect(currentStage(object({ fs_status: 'completed', ts_status: 'approved', dev_status: 'approved', ut_status: 'passed', it_status: 'passed', uat_status: 'completed' }))).toBe('done');
  });

  it('follows a linked document', () => {
    expect(stageFromDocument('draft')).toBe('in_progress');
    expect(stageFromDocument('in_review')).toBe('reviewed');
    expect(stageFromDocument('approved')).toBe('approved');
    expect(stageFromDocument('archived')).toBeNull();
  });
});

describe('dependencies', () => {
  const span = (start_date: string, end_date: string, is_milestone = false) => ({ start_date, end_date, is_milestone });
  const a = span('2027-03-01', '2027-03-05');

  it('lets a finish-to-start successor begin the day after', () => {
    expect(dependencyConflict('fs', 0, a, span('2027-03-06', '2027-03-10'))).toBe(0);
    expect(dependencyConflict('fs', 0, a, span('2027-03-05', '2027-03-10'))).toBe(1);
    expect(dependencyConflict('fs', 0, a, span('2027-03-03', '2027-03-10'))).toBe(3);
    expect(dependencyConflict('fs', 0, a, span('2027-03-20', '2027-03-25'))).toBeLessThan(0);
  });

  it('counts lag, in both directions', () => {
    expect(dependencyConflict('fs', 2, a, span('2027-03-06', '2027-03-10'))).toBe(2);
    expect(dependencyConflict('fs', -2, a, span('2027-03-04', '2027-03-10'))).toBe(0);
  });

  it('lets a milestone share the day its predecessor ends', () => {
    expect(dependencyConflict('fs', 0, a, span('2027-03-05', '2027-03-05', true))).toBe(0);
    expect(dependencyConflict('fs', 0, a, span('2027-03-04', '2027-03-04', true))).toBe(1);
  });

  it('handles the other three link types', () => {
    expect(dependencyConflict('ss', 0, a, span('2027-03-01', '2027-03-02'))).toBe(0);
    expect(dependencyConflict('ss', 1, a, span('2027-03-01', '2027-03-02'))).toBe(1);
    expect(dependencyConflict('ff', 0, a, span('2027-03-01', '2027-03-04'))).toBe(1);
    expect(dependencyConflict('ff', 0, a, span('2027-03-01', '2027-03-05'))).toBe(0);
    expect(dependencyConflict('sf', 0, a, span('2027-02-20', '2027-02-27'))).toBe(2);
  });

  it('spots a loop before it is made', () => {
    const links = [{ predecessor_id: 'a', successor_id: 'b' }, { predecessor_id: 'b', successor_id: 'c' }];
    expect(wouldLoop(links, 'c', 'a')).toBe(true);
    expect(wouldLoop(links, 'b', 'a')).toBe(true);
    expect(wouldLoop(links, 'a', 'c')).toBe(false);
    expect(wouldLoop(links, 'c', 'd')).toBe(false);
  });
});

describe('revised budget', () => {
  it('adds approved and implemented change requests only', () => {
    const changes = [
      { status: 'approved', budget_impact: '50000.00' },
      { status: 'implemented', budget_impact: -20000 },
      { status: 'submitted', budget_impact: 999999 },
      { status: 'rejected', budget_impact: 999999 },
      { status: 'approved', budget_impact: null },
    ];
    expect(revisedBudget(2_500_000, changes)).toBe(2_530_000);
    expect(revisedBudget(1000, [])).toBe(1000);
  });
});
