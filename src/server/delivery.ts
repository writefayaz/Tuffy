import { t } from '@/i18n';
import { todayIso } from '@/lib/dates';
import { runbookSteps, scheduleRunbook } from '@/lib/delivery';
import { REGISTERS } from '@/lib/registers';
import { gateStatusFromCriteria, GATE_DECIDED, isOverdue, mandatoryMet, riskLevel, riskScore, severityFromImpact } from '@/lib/rules';
import type { Actor } from './actor';
import { audit } from './audit';
import { one, pool, rows, tx } from './db';
import { NotFoundError, PermissionError, ValidationError } from './errors';
import { notify } from './notifications';
import { ORG_WIDE_ROLES, requireAccess, requirePermission } from './permissions';
import { nextRecordId } from './projects';
import { loadRecord, type Scope } from './records';

// ---------------------------------------------------------------- risk to issue

/**
 * Turns a risk that has happened into an issue. Severity comes from the risk's impact,
 * priority from its score, and the mitigation and contingency are carried into the
 * description. The risk is marked "converted" and the two records stay linked.
 */
export async function convertRiskToIssue(actor: Actor, scope: Scope, riskId: string): Promise<string> {
  return tx(async (db) => {
    const access = await requireAccess(db, actor, scope);
    for (const p of ['risk.edit', 'issue.create']) if (!access.permissions.has(p)) throw new PermissionError(p);
    const risk = await loadRecord(db, REGISTERS.risk, scope, riskId);
    if (risk.status === 'converted') throw new ValidationError('error.alreadyConverted');
    const org = await one<{ short_code: string }>(db, 'SELECT short_code FROM organisation WHERE id = $1', [scope.orgId]);
    const recordNo = await nextRecordId(db, org!.short_code, scope.projectId, 'ISS');
    const description = [
      `From risk ${risk.record_no}.`,
      risk.mitigation ? `Mitigation: ${risk.mitigation}` : null,
      risk.contingency ? `Contingency: ${risk.contingency}` : null,
    ]
      .filter(Boolean)
      .join('\n');
    const issue = await one<{ id: string }>(
      db,
      `INSERT INTO issue (project_id, created_by, record_no, title, description, severity, priority, status,
                          reported_by_user_id, reported_date, assignee_user_id, task_id, source_risk_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, 'open', $2, $8, $9, $10, $11) RETURNING id`,
      [
        scope.projectId,
        actor.userId,
        recordNo,
        risk.title,
        description,
        severityFromImpact(Number(risk.impact)),
        riskLevel(riskScore(Number(risk.probability), Number(risk.impact))),
        todayIso(),
        risk.owner_user_id,
        risk.task_id,
        riskId,
      ],
    );
    await db.query(`UPDATE risk SET status = 'converted', updated_at = now() WHERE id = $1`, [riskId]);
    await audit(db, actor, [
      { ...scope, action: 'created', entityType: 'issue', entityId: issue!.id, label: `${recordNo} ${risk.title}`, details: { fromRisk: risk.record_no } },
      { ...scope, action: 'updated', entityType: 'risk', entityId: riskId, label: `${risk.record_no} ${risk.title}`, details: { convertedTo: recordNo } },
    ]);
    return issue!.id;
  });
}

// ---------------------------------------------------------------- failed test to issue

/**
 * Raises an issue from a failed test case. The issue is titled "Test defect: <case>",
 * takes its severity from the case's priority, and the two records stay linked.
 */
export async function testCaseToIssue(actor: Actor, scope: Scope, caseId: string): Promise<string> {
  return tx(async (db) => {
    await requirePermission(db, actor, 'issue.create', scope);
    const testCase = await loadRecord(db, REGISTERS.test_case, scope, caseId);
    if (testCase.status !== 'failed') throw new ValidationError('error.caseNotFailed');
    if (testCase.issue_id) throw new ValidationError('error.issueAlreadyRaised');
    const org = await one<{ short_code: string }>(db, 'SELECT short_code FROM organisation WHERE id = $1', [scope.orgId]);
    const recordNo = await nextRecordId(db, org!.short_code, scope.projectId, 'ISS');
    const title = `Test defect: ${testCase.title}`.slice(0, 300);
    const description = [
      `From test case ${testCase.record_no}.`,
      `Defect: ${testCase.defect_description}`,
      testCase.expected_result ? `Expected: ${testCase.expected_result}` : null,
      testCase.actual_result ? `Actual: ${testCase.actual_result}` : null,
    ]
      .filter(Boolean)
      .join('\n');
    const issue = await one<{ id: string }>(
      db,
      `INSERT INTO issue (project_id, created_by, record_no, title, description, severity, priority, status, category,
                          reported_by_user_id, reported_date, assignee_user_id)
       VALUES ($1, $2, $3, $4, $5, $6, $6, 'open', 'functional', $2, $7, NULL) RETURNING id`,
      [scope.projectId, actor.userId, recordNo, title, description, testCase.priority, todayIso()],
    );
    await db.query('UPDATE test_case SET issue_id = $2, updated_at = now() WHERE id = $1', [caseId, issue!.id]);
    await audit(db, actor, [
      { ...scope, action: 'created', entityType: 'issue', entityId: issue!.id, label: `${recordNo} ${title}`.slice(0, 200), details: { fromTestCase: testCase.record_no } },
      { ...scope, action: 'updated', entityType: 'test_case', entityId: caseId, label: `${testCase.record_no} ${testCase.title}`.slice(0, 200), details: { issueRaised: recordNo } },
    ]);
    return issue!.id;
  });
}

// ---------------------------------------------------------------- cutover runbook

/**
 * Fills an empty cutover plan with the default runbook for the project's type: fifteen
 * activities in a chain, back to back, starting fourteen days before the project ends.
 */
export async function generateRunbook(actor: Actor, scope: Scope): Promise<number> {
  return tx(async (db) => {
    await requirePermission(db, actor, 'cutover.edit', scope);
    if (await one(db, 'SELECT 1 FROM cutover_activity WHERE project_id = $1 LIMIT 1', [scope.projectId])) throw new ValidationError('error.runbookNotEmpty');
    // The default runbook goes by the built-in template, also for a project made from an organisation's copy of it.
    const project = await one<{ end_date: string; variant_key: string }>(
      db,
      'SELECT p.end_date, coalesce(v.base_key, v.key) AS variant_key FROM project p JOIN template_variant v ON v.key = p.variant_key WHERE p.id = $1',
      [scope.projectId],
    );
    const org = await one<{ short_code: string }>(db, 'SELECT short_code FROM organisation WHERE id = $1', [scope.orgId]);
    let previous: string | null = null;
    const plan = scheduleRunbook(runbookSteps(project!.variant_key), project!.end_date);
    for (const step of plan) {
      const recordNo = await nextRecordId(db, org!.short_code, scope.projectId, 'CUT');
      const row: { id: string } | undefined = await one<{ id: string }>(
        db,
        `INSERT INTO cutover_activity (project_id, created_by, record_no, title, category, sequence, planned_start, planned_end, predecessor_id, is_checkpoint)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
        [scope.projectId, actor.userId, recordNo, step.title, step.category, step.sequence, step.planned_start, step.planned_end, previous, step.checkpoint],
      );
      await audit(db, actor, { ...scope, action: 'seeded', entityType: 'cutover', entityId: row!.id, label: `${recordNo} ${step.title}`.slice(0, 200) });
      previous = row!.id;
    }
    return plan.length;
  });
}

// ---------------------------------------------------------------- actions

/** Completing an action: anyone who may edit actions, or the person it is assigned to. */
export async function completeActions(actor: Actor, scope: Scope, ids: string[]): Promise<number> {
  return tx(async (db) => {
    const access = await requireAccess(db, actor, scope);
    let done = 0;
    for (const id of ids) {
      const action = await loadRecord(db, REGISTERS.action, scope, id);
      const own = action.assignee_user_id === actor.userId && access.permissions.has('action.complete_own');
      if (!access.permissions.has('action.edit') && !own) throw new PermissionError('action.edit');
      if (action.status === 'completed' || action.status === 'cancelled') continue;
      await db.query(`UPDATE action_item SET status = 'completed', completed_date = $2, updated_at = now() WHERE id = $1`, [
        id,
        todayIso(),
      ]);
      await audit(db, actor, {
        ...scope,
        action: 'updated',
        entityType: 'action',
        entityId: id,
        label: `${action.record_no} ${action.description}`.slice(0, 200),
        details: { completed: true },
      });
      done += 1;
    }
    return done;
  });
}

// ---------------------------------------------------------------- approvals

/** What the shared approval flow needs to know about a register that uses it. */
const APPROVALS: Record<string, { edit: string; waiting: string; back: string; dateColumn: string; byColumn: string }> = {
  decision: { edit: 'decision.edit', waiting: 'under_review', back: 'proposed', dateColumn: 'decision_date', byColumn: 'decided_by_user_id' },
  change: { edit: 'change.create', waiting: 'under_review', back: 'draft', dateColumn: 'approved_date', byColumn: 'approved_by_user_id' },
};
export type ApprovalRegister = 'decision' | 'change';

function approvalFor(registerKey: string) {
  const flow = APPROVALS[registerKey];
  if (!flow) throw new NotFoundError();
  return { flow, def: REGISTERS[registerKey] };
}

const label = (d: Record<string, unknown>) => `${d.record_no} ${d.title}`.slice(0, 200);

/** An editor names one person as approver. The record then waits for that person. */
export async function requestApproval(actor: Actor, scope: Scope, registerKey: ApprovalRegister, id: string, approverUserId: string) {
  const { flow, def } = approvalFor(registerKey);
  await tx(async (db) => {
    await requirePermission(db, actor, flow.edit, scope);
    const record = await loadRecord(db, def, scope, id);
    if (record.approval_status === 'pending') throw new ValidationError('error.approvalPending');
    if (['approved', 'rejected', 'implemented'].includes(String(record.status))) throw new ValidationError('error.alreadyDecided');
    const approver = await one(db, 'SELECT 1 FROM org_member WHERE org_id = $1 AND user_id = $2', [scope.orgId, approverUserId]);
    if (!approver) throw new ValidationError('error.notOrgMember');
    await db.query(
      `UPDATE ${def.table} SET approver_user_id = $2, approval_status = 'pending', approval_comment = NULL,
                           approval_requested_by = $3, approval_at = now(), status = $4, updated_at = now()
       WHERE id = $1`,
      [id, approverUserId, actor.userId, flow.waiting],
    );
    await audit(db, actor, { ...scope, action: 'updated', entityType: registerKey, entityId: id, label: label(record), details: { approvalRequested: approverUserId } });
    if (approverUserId !== actor.userId) {
      await notify(db, { userId: approverUserId, kind: 'approvalRequested', vars: { title: label(record), by: actor.name }, link: `/o/${scope.orgId}/p/${scope.projectId}/${def.module}` });
    }
  });
}

/** The requester (or anyone who may edit the record) takes an open request back. */
export async function withdrawApproval(actor: Actor, scope: Scope, registerKey: ApprovalRegister, id: string) {
  const { flow, def } = approvalFor(registerKey);
  await tx(async (db) => {
    await requirePermission(db, actor, flow.edit, scope);
    const record = await loadRecord(db, def, scope, id);
    if (record.approval_status !== 'pending') throw new ValidationError('error.noApprovalPending');
    await db.query(
      `UPDATE ${def.table} SET approver_user_id = NULL, approval_status = NULL, status = $2, updated_at = now() WHERE id = $1`,
      [id, flow.back],
    );
    await audit(db, actor, { ...scope, action: 'updated', entityType: registerKey, entityId: id, label: label(record), details: { approvalWithdrawn: true } });
  });
}

/** Only the named approver answers an open request: approve, reject or ask for changes. */
export async function answerApproval(
  actor: Actor,
  scope: Scope,
  registerKey: ApprovalRegister,
  id: string,
  answer: 'approve' | 'reject' | 'request_changes',
  comment?: string,
) {
  const { flow, def } = approvalFor(registerKey);
  if (comment && comment.length > 4000) throw new ValidationError('error.commentTooLong');
  const outcome = { approve: ['approved', 'approved'], reject: ['rejected', 'rejected'], request_changes: ['changes_requested', flow.back] }[answer];
  if (!outcome) throw new ValidationError('error.valueInvalid');
  await tx(async (db) => {
    await requireAccess(db, actor, scope);
    const record = await loadRecord(db, def, scope, id);
    if (record.approval_status !== 'pending') throw new ValidationError('error.noApprovalPending');
    if (record.approver_user_id !== actor.userId) throw new PermissionError(`${registerKey}.approve`);
    await db.query(
      `UPDATE ${def.table} SET approval_status = $2, status = $3, approval_comment = $4, approval_at = now(),
                           ${flow.dateColumn} = CASE WHEN $2 IN ('approved', 'rejected') THEN current_date ELSE ${flow.dateColumn} END,
                           ${flow.byColumn} = CASE WHEN $2 IN ('approved', 'rejected') THEN $5 ELSE ${flow.byColumn} END,
                           updated_at = now()
       WHERE id = $1`,
      [id, outcome[0], outcome[1], comment?.trim() || null, actor.userId],
    );
    await audit(db, actor, { ...scope, action: 'updated', entityType: registerKey, entityId: id, label: label(record), details: { approval: outcome[0] } });
    const requester = record.approval_requested_by as string | null;
    if (requester && requester !== actor.userId) {
      await notify(db, {
        userId: requester,
        kind: 'approvalAnswered',
        vars: { title: label(record), by: actor.name, answer: t(`mail.answer_${outcome[0]}`), comment: comment?.trim() ? t('mail.comment', { text: comment.trim() }) : '' },
        link: `/o/${scope.orgId}/p/${scope.projectId}/${def.module}`,
      });
    }
  });
}

// ---------------------------------------------------------------- quality gates

const CRITERION_STATUSES = ['not_started', 'in_progress', 'met', 'not_met', 'waived', 'not_applicable'];

async function loadGate(db: Parameters<typeof one>[0], scope: Scope, gateId: string) {
  const gate = await one<{ id: string; code: string; name: string; status: string; to_phase_id: string | null }>(
    db,
    'SELECT id, code, name, status, to_phase_id FROM quality_gate WHERE id = $1 AND project_id = $2',
    [gateId, scope.projectId],
  );
  if (!gate) throw new NotFoundError();
  const criteria = await rows<{ id: string; status: string; mandatory: boolean; text: string }>(
    db,
    'SELECT id, status, mandatory, text FROM gate_criterion WHERE gate_id = $1 ORDER BY sort',
    [gateId],
  );
  return { gate, criteria };
}

const CRITERION_CATEGORIES = ['deliverable', 'approval', 'condition', 'technical', 'process'];

/** A gate that has passed is a record of that decision; its criteria can no longer change. */
async function requireOpenGate(db: Parameters<typeof one>[0], scope: Scope, gateId: string) {
  const { gate, criteria } = await loadGate(db, scope, gateId);
  if (gate.status === 'passed' || gate.status === 'conditionally_passed') throw new ValidationError('error.gatePassed');
  return { gate, criteria };
}

/** Lets the gate's status follow its criteria after they changed. */
async function refreshGateStatus(db: Parameters<typeof one>[0], scope: Scope, gateId: string): Promise<string> {
  const { gate, criteria } = await loadGate(db, scope, gateId);
  const next = gateStatusFromCriteria(criteria, gate.status);
  if (next !== gate.status) await db.query('UPDATE quality_gate SET status = $2 WHERE id = $1', [gate.id, next]);
  return next;
}

export interface CriterionInput {
  text: string;
  category: string;
  mandatory: boolean;
}

/** Adds a criterion to a gate (when `criterionId` is null) or rewords one. Its status is kept. */
export async function saveCriterion(actor: Actor, scope: Scope, gateId: string, criterionId: string | null, input: CriterionInput): Promise<string> {
  const text = String(input.text ?? '').trim();
  if (!text) throw new ValidationError('error.fieldRequired', { field: 'text' });
  if (text.length > 500) throw new ValidationError('error.fieldInvalid', { field: 'text' });
  if (!CRITERION_CATEGORIES.includes(input.category)) throw new ValidationError('error.valueInvalid');
  const mandatory = Boolean(input.mandatory);
  return tx(async (db) => {
    await requirePermission(db, actor, 'gate.edit', scope);
    const { gate } = await requireOpenGate(db, scope, gateId);
    let id = criterionId;
    if (id) {
      const before = await one<{ text: string; category: string; mandatory: boolean }>(
        db,
        'SELECT text, category, mandatory FROM gate_criterion WHERE id = $1 AND gate_id = $2',
        [/^[0-9a-f-]{36}$/i.test(id) ? id : null, gate.id],
      );
      if (!before) throw new NotFoundError();
      await db.query('UPDATE gate_criterion SET text = $2, category = $3, mandatory = $4 WHERE id = $1', [id, text, input.category, mandatory]);
      const changed = (['text', 'category', 'mandatory'] as const).filter((k) => before[k] !== { text, category: input.category, mandatory }[k]);
      await audit(db, actor, { ...scope, action: 'updated', entityType: 'gate_criterion', entityId: id, label: text.slice(0, 200), details: { gate: gate.code, changed } });
    } else {
      const row = await one<{ id: string }>(
        db,
        `INSERT INTO gate_criterion (gate_id, sort, text, category, mandatory)
         VALUES ($1, (SELECT coalesce(max(sort), 0) + 1 FROM gate_criterion WHERE gate_id = $1), $2, $3, $4) RETURNING id`,
        [gate.id, text, input.category, mandatory],
      );
      id = row!.id;
      await audit(db, actor, { ...scope, action: 'created', entityType: 'gate_criterion', entityId: id, label: text.slice(0, 200), details: { gate: gate.code } });
    }
    await refreshGateStatus(db, scope, gate.id);
    return id;
  });
}

async function loadCriterion(db: Parameters<typeof one>[0], scope: Scope, criterionId: string) {
  const row = /^[0-9a-f-]{36}$/i.test(criterionId)
    ? await one<{ id: string; gate_id: string; text: string; sort: number }>(
        db,
        `SELECT c.id, c.gate_id, c.text, c.sort FROM gate_criterion c JOIN quality_gate g ON g.id = c.gate_id WHERE c.id = $1 AND g.project_id = $2`,
        [criterionId, scope.projectId],
      )
    : undefined;
  if (!row) throw new NotFoundError();
  return row;
}

export async function deleteCriterion(actor: Actor, scope: Scope, criterionId: string): Promise<void> {
  await tx(async (db) => {
    await requirePermission(db, actor, 'gate.edit', scope);
    const row = await loadCriterion(db, scope, criterionId);
    const { gate } = await requireOpenGate(db, scope, row.gate_id);
    await db.query('DELETE FROM gate_criterion WHERE id = $1', [row.id]);
    await refreshGateStatus(db, scope, gate.id);
    await audit(db, actor, { ...scope, action: 'deleted', entityType: 'gate_criterion', entityId: row.id, label: row.text.slice(0, 200), details: { gate: gate.code } });
  });
}

/** Moves a criterion one place up or down its gate's list. */
export async function moveCriterion(actor: Actor, scope: Scope, criterionId: string, direction: 'up' | 'down'): Promise<void> {
  await tx(async (db) => {
    await requirePermission(db, actor, 'gate.edit', scope);
    const row = await loadCriterion(db, scope, criterionId);
    await requireOpenGate(db, scope, row.gate_id);
    const list = await rows<{ id: string }>(db, 'SELECT id FROM gate_criterion WHERE gate_id = $1 ORDER BY sort, id', [row.gate_id]);
    const at = list.findIndex((c) => c.id === row.id);
    const to = direction === 'up' ? at - 1 : at + 1;
    if (to < 0 || to >= list.length) return;
    [list[at], list[to]] = [list[to], list[at]];
    // Renumber the whole list, so gaps or equal numbers from older data are repaired too.
    for (const [i, c] of list.entries()) await db.query('UPDATE gate_criterion SET sort = $2 WHERE id = $1', [c.id, i + 1]);
  });
}

/** Updates one criterion and lets the gate's status follow its criteria. */
export async function updateCriterion(actor: Actor, scope: Scope, criterionId: string, input: { status: string; notes?: string }) {
  if (!CRITERION_STATUSES.includes(input.status)) throw new ValidationError('error.valueInvalid');
  await tx(async (db) => {
    await requirePermission(db, actor, 'gate.edit_criteria', scope);
    const row = await one<{ gate_id: string; text: string; status: string }>(
      db,
      `SELECT c.gate_id, c.text, c.status FROM gate_criterion c JOIN quality_gate g ON g.id = c.gate_id
       WHERE c.id = $1 AND g.project_id = $2`,
      [criterionId, scope.projectId],
    );
    if (!row) throw new NotFoundError();
    await requireOpenGate(db, scope, row.gate_id);
    const signed = input.status === 'met' || input.status === 'waived';
    await db.query(
      `UPDATE gate_criterion SET status = $2, notes = coalesce($3, notes),
                                 signoff_by = CASE WHEN $4 THEN $5::uuid ELSE NULL END,
                                 signoff_date = CASE WHEN $4 THEN current_date ELSE NULL END
       WHERE id = $1`,
      [criterionId, input.status, input.notes?.trim() || null, signed, actor.userId],
    );
    const { gate, criteria } = await loadGate(db, scope, row.gate_id);
    const next = gateStatusFromCriteria(criteria, gate.status);
    if (next !== gate.status) await db.query('UPDATE quality_gate SET status = $2 WHERE id = $1', [gate.id, next]);
    await audit(db, actor, {
      ...scope,
      action: 'updated',
      entityType: 'gate_criterion',
      entityId: criterionId,
      label: row.text.slice(0, 200),
      details: { from: row.status, to: input.status, gateStatus: next },
    });
  });
}

/**
 * Decides a gate. Pass needs every mandatory criterion met or waived. Pass with conditions
 * needs the conditions and a future due date. Pass and conditional pass move the project
 * to the gate's next phase; the last gate leaves the project in its final phase.
 */
export async function decideGate(
  actor: Actor,
  scope: Scope,
  gateId: string,
  input: { decision: 'pass' | 'conditional' | 'fail'; conditions?: string; conditionsDue?: string; notes?: string },
) {
  await tx(async (db) => {
    await requirePermission(db, actor, 'gate.decide', scope);
    const { gate, criteria } = await loadGate(db, scope, gateId);
    if (GATE_DECIDED.includes(gate.status) && gate.status !== 'failed') throw new ValidationError('error.alreadyDecided');
    let status: string;
    if (input.decision === 'pass') {
      if (!mandatoryMet(criteria)) throw new ValidationError('error.mandatoryOpen');
      status = 'passed';
    } else if (input.decision === 'conditional') {
      if (!input.conditions?.trim()) throw new ValidationError('error.conditionsRequired');
      if (!input.conditionsDue || input.conditionsDue <= todayIso()) throw new ValidationError('error.conditionsDueFuture');
      status = 'conditionally_passed';
    } else if (input.decision === 'fail') {
      status = 'failed';
    } else {
      throw new ValidationError('error.valueInvalid');
    }
    await db.query(
      `UPDATE quality_gate SET status = $2, decision_date = current_date, decided_by = $3, conditions = $4,
                               conditions_due = $5, notes = coalesce($6, notes)
       WHERE id = $1`,
      [gateId, status, actor.userId, status === 'conditionally_passed' ? input.conditions!.trim() : null,
        status === 'conditionally_passed' ? input.conditionsDue : null, input.notes?.trim() || null],
    );
    const moved = status !== 'failed' && gate.to_phase_id !== null;
    if (moved) await db.query('UPDATE project SET current_phase_id = $2 WHERE id = $1', [scope.projectId, gate.to_phase_id]);
    await audit(db, actor, {
      ...scope,
      action: 'updated',
      entityType: 'quality_gate',
      entityId: gateId,
      label: `${gate.code} ${gate.name}`,
      details: { decision: status, phaseMoved: moved },
    });
  });
}

// ---------------------------------------------------------------- plan baseline

/** Freezes today's task dates as the baseline, so later slips can be measured. */
export async function setBaseline(actor: Actor, scope: Scope): Promise<number> {
  return tx(async (db) => {
    await requirePermission(db, actor, 'plan.import', scope);
    const result = await db.query(
      'UPDATE task SET baseline_start = start_date, baseline_end = end_date WHERE project_id = $1',
      [scope.projectId],
    );
    await db.query('UPDATE project SET baseline_set_at = now() WHERE id = $1', [scope.projectId]);
    await audit(db, actor, { ...scope, action: 'updated', entityType: 'project', entityId: scope.projectId, label: 'Plan baseline', details: { tasks: result.rowCount } });
    return result.rowCount ?? 0;
  });
}

// ---------------------------------------------------------------- Home: my work

export interface WorkItem {
  kind: 'task' | 'action' | 'approval' | 'risk' | 'issue';
  id: string;
  title: string;
  due: string | null;
  projectId: string;
  projectName: string;
  module: string;
  overdue: boolean;
}

/** Everything waiting for the signed-in person across the projects they can open. */
export async function myWork(actor: Actor, orgId: string) {
  const db = pool();
  const access = await requireAccess(db, actor, { orgId });
  const seesAll = access.roles.some((r) => ORG_WIDE_ROLES.includes(r)) || access.viewingAs !== null;
  const visible = `p.org_id = $1 AND p.archived_at IS NULL AND ($3 OR EXISTS
    (SELECT 1 FROM project_member m WHERE m.project_id = p.id AND m.user_id = $2))`;
  const params = [orgId, actor.userId, seesAll];
  type Row = Omit<WorkItem, 'overdue' | 'module' | 'kind'> & { status: string };
  const q = (sql: string) => rows<Row>(db, sql, params);
  const [tasks, actions, approvals, changeApprovals, signatures, risks, issues] = await Promise.all([
    q(`SELECT t.id, t.name AS title, t.end_date AS due, t.status, p.id AS "projectId", p.name AS "projectName"
       FROM task t JOIN project p ON p.id = t.project_id
       WHERE ${visible} AND t.assignee_user_id = $2 AND t.status <> 'completed' ORDER BY t.end_date`),
    q(`SELECT a.id, a.record_no || ' ' || a.description AS title, a.due_date AS due, a.status, p.id AS "projectId", p.name AS "projectName"
       FROM action_item a JOIN project p ON p.id = a.project_id
       WHERE ${visible} AND a.assignee_user_id = $2 AND a.status IN ('open', 'in_progress') ORDER BY a.due_date`),
    q(`SELECT d.id, d.record_no || ' ' || d.title AS title, NULL AS due, d.status, p.id AS "projectId", p.name AS "projectName"
       FROM decision d JOIN project p ON p.id = d.project_id
       WHERE ${visible} AND d.approver_user_id = $2 AND d.approval_status = 'pending' ORDER BY d.approval_at`),
    q(`SELECT c.id, c.record_no || ' ' || c.title AS title, NULL AS due, c.status, p.id AS "projectId", p.name AS "projectName"
       FROM change_request c JOIN project p ON p.id = c.project_id
       WHERE ${visible} AND c.approver_user_id = $2 AND c.approval_status = 'pending' ORDER BY c.approval_at`),
    // Signatures this person can give now: any of theirs, or only the next in line when signing is in order.
    q(`SELECT r.id, r.record_no || ' ' || r.target_label AS title, NULL AS due, r.status, p.id AS "projectId", p.name AS "projectName"
       FROM signature_request r JOIN project p ON p.id = r.project_id JOIN signature_signer s ON s.request_id = r.id
       WHERE ${visible} AND s.user_id = $2 AND s.status = 'waiting' AND r.status = 'pending'
         AND (r.sign_order = 'parallel' OR s.position = (SELECT min(position) FROM signature_signer w WHERE w.request_id = r.id AND w.status = 'waiting'))
       ORDER BY r.created_at`),
    q(`SELECT r.id, r.record_no || ' ' || r.title AS title, r.target_date AS due, r.status, p.id AS "projectId", p.name AS "projectName"
       FROM risk r JOIN project p ON p.id = r.project_id
       WHERE ${visible} AND r.owner_user_id = $2 AND r.status IN ('open', 'mitigating', 'escalated')
       ORDER BY (r.mitigation IS NOT NULL), r.probability * r.impact DESC`),
    q(`SELECT i.id, i.record_no || ' ' || i.title AS title, i.target_date AS due, i.status, p.id AS "projectId", p.name AS "projectName"
       FROM issue i JOIN project p ON p.id = i.project_id
       WHERE ${visible} AND i.assignee_user_id = $2 AND i.status NOT IN ('resolved', 'closed') ORDER BY i.blocker DESC, i.target_date`),
  ]);
  const today = todayIso();
  const item = (kind: WorkItem['kind'], module: string) => (r: Row): WorkItem => ({
    kind, module, id: r.id, title: r.title, due: r.due, projectId: r.projectId, projectName: r.projectName,
    overdue: isOverdue(r.due, r.status, today),
  });
  return {
    work: [...tasks.map(item('task', 'plan')), ...actions.map(item('action', 'actions'))],
    approvals: [...approvals.map(item('approval', 'decisions')), ...changeApprovals.map(item('approval', 'changes')), ...signatures.map(item('approval', 'signatures'))],
    risksAndIssues: [...risks.map(item('risk', 'risks')), ...issues.map(item('issue', 'issues'))],
    today,
  };
}
