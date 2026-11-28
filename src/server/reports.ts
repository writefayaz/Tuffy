import { addDays, todayIso } from '@/lib/dates';
import { overallHealth, scheduleHealth, type Rag } from '@/lib/health';
import { riskLevel, riskScore } from '@/lib/rules';
import type { Actor } from './actor';
import { audit } from './audit';
import { one, pool, rows, tx, type Db } from './db';
import { NotFoundError, ValidationError } from './errors';
import { loadForecast } from './money';
import { requireAccess, requirePermission } from './permissions';
import { loadTasks, nextRecordId } from './projects';
import type { Scope } from './records';

// Status reports. A report holds a snapshot: a copy of the project's figures taken when
// the report was generated. Finalising freezes the report; nothing changes it afterwards.

export interface Snapshot {
  takenOn: string;
  project: { name: string; code: string; currency: string; endDate: string };
  phase: string | null;
  health: { overall: Rag; schedule: Rag; budget: Rag | null };
  tasks: { donePct: number; plannedPct: number; done: number; total: number };
  milestones: { name: string; date: string; status: string }[];
  risks: { no: string; title: string; score: number; level: string; owner: string | null }[];
  issues: { no: string; title: string; severity: string; blocker: boolean; assignee: string | null }[];
  budget: { bac: number; actual: number; eac: number; remaining: number; usedPct: number | null } | null;
  decisions: { no: string; title: string; status: string; date: string | null }[];
  overdueActions: { no: string; description: string; due: string; assignee: string | null }[];
}

export interface StatusReport {
  id: string;
  record_no: string;
  report_type: string;
  period_start: string;
  period_end: string;
  status: 'draft' | 'final';
  commentary: string | null;
  achievements: string | null;
  planned_next: string | null;
  decisions_needed: string | null;
  snapshot: Snapshot;
  generated_at: string;
  finalized_at: string | null;
  finalized_by_name: string | null;
}

const TYPES = ['weekly', 'monthly', 'ad_hoc'];
type TextField = 'commentary' | 'achievements' | 'planned_next' | 'decisions_needed';
export type ReportText = Partial<Record<TextField, string | null>>;

/** Copies the figures a report shows, as they stand today. */
export async function takeSnapshot(db: Db, projectId: string, today = todayIso()): Promise<Snapshot> {
  const project = await one<{ name: string; code: string; currency: string; end_date: string; health_override: Rag | null; phase: string | null }>(
    db,
    `SELECT p.name, p.code, p.currency, p.end_date, p.health_override, ph.name AS phase
     FROM project p LEFT JOIN phase ph ON ph.id = p.current_phase_id WHERE p.id = $1`,
    [projectId],
  );
  if (!project) throw new NotFoundError();
  const q = <T>(sql: string, params: unknown[] = [projectId]) => rows<T>(db, sql, params);
  const [tasks, forecast, risks, issues, decisions, actions] = await Promise.all([
    loadTasks(db, projectId),
    loadForecast(db, projectId, today),
    q<{ no: string; title: string; probability: number; impact: number; owner: string | null }>(
      `SELECT r.record_no AS no, r.title, r.probability, r.impact, u.name AS owner
       FROM risk r LEFT JOIN app_user u ON u.id = r.owner_user_id
       WHERE r.project_id = $1 AND r.status IN ('open', 'mitigating', 'escalated')
       ORDER BY r.probability * r.impact DESC, r.created_at LIMIT 5`,
    ),
    q<Snapshot['issues'][number]>(
      `SELECT i.record_no AS no, i.title, i.severity, i.blocker, u.name AS assignee
       FROM issue i LEFT JOIN app_user u ON u.id = i.assignee_user_id
       WHERE i.project_id = $1 AND i.status NOT IN ('resolved', 'closed')
       ORDER BY i.blocker DESC, array_position(ARRAY['critical', 'high', 'medium', 'low'], i.severity), i.created_at LIMIT 5`,
    ),
    q<Snapshot['decisions'][number]>(
      `SELECT record_no AS no, title, status, decision_date AS date FROM decision
       WHERE project_id = $1 AND coalesce(decision_date, created_at::date) >= $2::date - 14 ORDER BY created_at DESC LIMIT 10`,
      [projectId, today],
    ),
    q<Snapshot['overdueActions'][number]>(
      `SELECT a.record_no AS no, a.description, a.due_date AS due, u.name AS assignee
       FROM action_item a LEFT JOIN app_user u ON u.id = a.assignee_user_id
       WHERE a.project_id = $1 AND a.status IN ('open', 'in_progress') AND a.due_date < $2 ORDER BY a.due_date LIMIT 10`,
      [projectId, today],
    ),
  ]);
  const schedule = scheduleHealth(tasks, today);
  const hasBudget = forecast.bac > 0;
  const budgetHealth = hasBudget && forecast.eac > 0 ? forecast.health : null;
  const [from, to] = [addDays(today, -14), addDays(today, 14)];
  return {
    takenOn: today,
    project: { name: project.name, code: project.code, currency: project.currency, endDate: project.end_date },
    phase: project.phase,
    health: { overall: overallHealth([schedule.rating, budgetHealth], project.health_override), schedule: schedule.rating, budget: budgetHealth },
    tasks: { donePct: schedule.donePct, plannedPct: schedule.plannedPct, done: schedule.tasksDone, total: schedule.tasksTotal },
    milestones: tasks
      .filter((x) => x.is_milestone && x.end_date >= from && x.end_date <= to)
      .map((x) => ({ name: x.name, date: x.end_date, status: x.status })),
    risks: risks.map((r) => ({ no: r.no, title: r.title, score: riskScore(r.probability, r.impact), level: riskLevel(riskScore(r.probability, r.impact)), owner: r.owner })),
    issues,
    budget: hasBudget
      ? { bac: forecast.bac, actual: forecast.actual, eac: forecast.eac, remaining: Math.round((forecast.bac - forecast.actual) * 100) / 100, usedPct: Math.round((forecast.actual / forecast.bac) * 100) }
      : null,
    decisions,
    overdueActions: actions,
  };
}

const SELECT = `SELECT r.id, r.record_no, r.report_type, r.period_start, r.period_end, r.status, r.commentary, r.achievements,
                       r.planned_next, r.decisions_needed, r.snapshot, r.generated_at, r.finalized_at, u.name AS finalized_by_name
                FROM status_report r LEFT JOIN app_user u ON u.id = r.finalized_by`;

/** Money in a report is shown only to people who may see the budget. */
function forReader(report: StatusReport, seesBudget: boolean): StatusReport {
  return seesBudget ? report : { ...report, snapshot: { ...report.snapshot, budget: null } };
}

export async function listReports(actor: Actor, scope: Scope): Promise<StatusReport[]> {
  const access = await requireAccess(pool(), actor, scope);
  const list = await rows<StatusReport>(pool(), `${SELECT} WHERE r.project_id = $1 ORDER BY r.period_end DESC, r.generated_at DESC`, [scope.projectId]);
  // A draft is work in progress: only people who can write reports see it.
  const writes = access.permissions.has('report.generate');
  return list.filter((r) => r.status === 'final' || writes).map((r) => forReader(r, access.permissions.has('budget.view')));
}

async function load(db: Db, scope: Scope, id: string): Promise<StatusReport> {
  const report = /^[0-9a-f-]{36}$/i.test(id) ? await one<StatusReport>(db, `${SELECT} WHERE r.id = $1 AND r.project_id = $2`, [id, scope.projectId]) : undefined;
  if (!report) throw new NotFoundError();
  return report;
}

/** Creates a draft report with a fresh snapshot. */
export async function generateReport(actor: Actor, scope: Scope, input: { reportType: string; periodStart: string; periodEnd: string }): Promise<string> {
  if (!TYPES.includes(input.reportType)) throw new ValidationError('error.valueInvalid');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.periodStart) || !/^\d{4}-\d{2}-\d{2}$/.test(input.periodEnd)) throw new ValidationError('error.datesRequired');
  if (input.periodEnd < input.periodStart) throw new ValidationError('error.endBeforeStart');
  return tx(async (db) => {
    await requirePermission(db, actor, 'report.generate', scope);
    const org = await one<{ short_code: string }>(db, 'SELECT short_code FROM organisation WHERE id = $1', [scope.orgId]);
    const recordNo = await nextRecordId(db, org!.short_code, scope.projectId, 'SR');
    const row = await one<{ id: string }>(
      db,
      `INSERT INTO status_report (project_id, record_no, report_type, period_start, period_end, snapshot, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [scope.projectId, recordNo, input.reportType, input.periodStart, input.periodEnd, JSON.stringify(await takeSnapshot(db, scope.projectId)), actor.userId],
    );
    await audit(db, actor, { ...scope, action: 'created', entityType: 'status_report', entityId: row!.id, label: recordNo });
    return row!.id;
  });
}

/** Changes a draft: its written sections, and optionally a fresh snapshot. A final report cannot be changed. */
export async function updateReport(actor: Actor, scope: Scope, id: string, input: ReportText & { refresh?: boolean }): Promise<void> {
  await tx(async (db) => {
    await requirePermission(db, actor, 'report.generate', scope);
    const report = await load(db, scope, id);
    if (report.status === 'final') throw new ValidationError('error.reportFinal');
    const text = (key: TextField) => {
      const value = key in input ? (input[key] ?? '') : (report[key] ?? '');
      if (value.length > 8000) throw new ValidationError('error.fieldInvalid', { field: key });
      return value.trim() || null;
    };
    await db.query(
      `UPDATE status_report SET commentary = $2, achievements = $3, planned_next = $4, decisions_needed = $5,
                                snapshot = coalesce($6::jsonb, snapshot), generated_at = CASE WHEN $6::jsonb IS NULL THEN generated_at ELSE now() END
       WHERE id = $1`,
      [id, text('commentary'), text('achievements'), text('planned_next'), text('decisions_needed'),
        input.refresh ? JSON.stringify(await takeSnapshot(db, scope.projectId)) : null],
    );
    await audit(db, actor, { ...scope, action: 'updated', entityType: 'status_report', entityId: id, label: report.record_no, details: { refreshed: Boolean(input.refresh) } });
  });
}

/** Freezes a report. From here on it is a record of what was reported, and cannot be edited or deleted. */
export async function finalizeReport(actor: Actor, scope: Scope, id: string): Promise<void> {
  await tx(async (db) => {
    await requirePermission(db, actor, 'report.finalize', scope);
    const report = await load(db, scope, id);
    if (report.status === 'final') throw new ValidationError('error.reportFinal');
    await db.query(`UPDATE status_report SET status = 'final', finalized_at = now(), finalized_by = $2 WHERE id = $1`, [id, actor.userId]);
    await audit(db, actor, { ...scope, action: 'updated', entityType: 'status_report', entityId: id, label: report.record_no, details: { finalized: true } });
  });
}

/** Deletes a draft. */
export async function deleteReport(actor: Actor, scope: Scope, id: string): Promise<void> {
  await tx(async (db) => {
    await requirePermission(db, actor, 'report.generate', scope);
    const report = await load(db, scope, id);
    if (report.status === 'final') throw new ValidationError('error.reportFinal');
    await db.query('DELETE FROM status_report WHERE id = $1', [id]);
    await audit(db, actor, { ...scope, action: 'deleted', entityType: 'status_report', entityId: id, label: report.record_no });
  });
}
