import type { PoolClient } from 'pg';
import { t } from '@/i18n';
import { isIsoDate, todayIso } from '@/lib/dates';
import { stageFromDocument, wouldLoop } from '@/lib/rules';
import { isRef, REGISTERS, type FieldDef, type Lookups, type RecordRow, type RegisterDef } from '@/lib/registers';
import type { Actor } from './actor';
import { audit } from './audit';
import { one, pool, rows, tx, type Db } from './db';
import { NotFoundError, PermissionError, ValidationError } from './errors';
import { requireAccess, type Access } from './permissions';
import { notify } from './notifications';
import { nextRecordId } from './projects';
import { removeFiles } from './storage';

// One engine for every register: it validates against the register's definition, checks
// the permission, numbers the record, saves it and writes the audit entry.

export type Scope = { orgId: string; projectId: string };
export type Values = Record<string, unknown>;

export interface HookContext {
  db: PoolClient;
  actor: Actor;
  scope: Scope;
  access: Access;
  before: RecordRow | null;
  values: Values;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function def(key: string): RegisterDef {
  const d = REGISTERS[key];
  if (!d) throw new NotFoundError();
  return d;
}

/** Checks that a referenced record exists and belongs to this project ($2 is the scope id). */
const REF_SQL: Record<string, string> = {
  user: 'SELECT 1 FROM org_member WHERE user_id = $1 AND org_id = $2',
  workstream: 'SELECT 1 FROM project_workstream WHERE id = $1 AND project_id = $2',
  phase: 'SELECT 1 FROM phase WHERE id = $1 AND project_id = $2',
  task: 'SELECT 1 FROM task WHERE id = $1 AND project_id = $2',
  meeting: 'SELECT 1 FROM meeting WHERE id = $1 AND project_id = $2',
  risk: 'SELECT 1 FROM risk WHERE id = $1 AND project_id = $2',
  issue: 'SELECT 1 FROM issue WHERE id = $1 AND project_id = $2',
  decision: 'SELECT 1 FROM decision WHERE id = $1 AND project_id = $2',
  document: 'SELECT 1 FROM document WHERE id = $1 AND project_id = $2',
  scope: 'SELECT 1 FROM scope_item WHERE id = $1 AND project_id = $2',
  contract: 'SELECT 1 FROM contract WHERE id = $1 AND project_id = $2',
  change: 'SELECT 1 FROM change_request WHERE id = $1 AND project_id = $2',
  scenario: 'SELECT 1 FROM test_scenario WHERE id = $1 AND project_id = $2',
  build: 'SELECT 1 FROM build_object WHERE id = $1 AND project_id = $2',
  activity: 'SELECT 1 FROM cutover_activity WHERE id = $1 AND project_id = $2',
  migration_object: 'SELECT 1 FROM migration_object WHERE id = $1 AND project_id = $2',
  course: 'SELECT 1 FROM training_course WHERE id = $1 AND project_id = $2',
};

/** Says whether a referenced record exists and belongs to this project. */
export type RefCheck = (type: keyof typeof REF_SQL, id: string) => Promise<boolean> | boolean;

function refCheckFor(db: Db, scope: Scope): RefCheck {
  return async (type, id) => Boolean(await one(db, REF_SQL[type], [id, type === 'user' ? scope.orgId : scope.projectId]));
}

async function coerce(field: FieldDef, raw: unknown, refExists: RefCheck): Promise<unknown> {
  const empty = raw === undefined || raw === null || raw === '';
  if (field.type === 'bool') return raw === true || raw === 'true';
  if (empty) {
    if (field.required) throw new ValidationError('error.fieldRequired', { field: field.key });
    return null;
  }
  const bad = () => new ValidationError('error.fieldInvalid', { field: field.key });
  switch (field.type) {
    case 'text':
    case 'longtext': {
      const text = String(raw).trim();
      if (!text && field.required) throw new ValidationError('error.fieldRequired', { field: field.key });
      if (text.length > (field.type === 'text' ? 300 : 8000)) throw bad();
      return text || null;
    }
    case 'select':
      if (!field.options?.includes(String(raw))) throw bad();
      return String(raw);
    case 'level': {
      const n = Number(raw);
      if (![1, 2, 3, 4].includes(n)) throw bad();
      return n;
    }
    case 'number': {
      const n = Number(raw);
      if (!Number.isFinite(n) || !Number.isInteger(n)) throw bad();
      if ((field.min !== undefined && n < field.min) || (field.max !== undefined && n > field.max)) throw bad();
      return n;
    }
    case 'decimal': {
      const n = Number(raw);
      if (!Number.isFinite(n)) throw bad();
      if ((field.min !== undefined && n < field.min) || (field.max !== undefined && n > field.max)) throw bad();
      return Math.round(n * 100) / 100;
    }
    case 'date':
      if (!isIsoDate(raw)) throw bad();
      return raw;
    case 'datetime': {
      const text = String(raw).slice(0, 16);
      if (!/^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d$/.test(text) || !isIsoDate(text.slice(0, 10))) throw bad();
      return text;
    }
    default: {
      // A reference to another record: it must exist and belong to this project.
      if (!isRef(field.type) || !UUID.test(String(raw))) throw bad();
      if (!(await refExists(field.type, String(raw)))) throw bad();
      return raw;
    }
  }
}

// ---------------------------------------------------------------- rules that go beyond field checks

const HOOKS: Record<string, (ctx: HookContext) => Promise<void> | void> = {
  task({ values }) {
    if (values.is_milestone) values.start_date = values.end_date;
    else values.milestone_type = null;
    if ((values.end_date as string) < (values.start_date as string)) throw new ValidationError('error.endBeforeStart');
    if (values.status === 'completed') values.progress = 100;
  },
  risk({ values, before }) {
    values.raised_date ??= before?.raised_date ?? todayIso();
    // A risk becomes "converted" only by converting it into an issue.
    if (values.status === 'converted' && before?.status !== 'converted') throw new ValidationError('error.convertOnly');
  },
  issue({ values, before }) {
    values.reported_date ??= before?.reported_date ?? todayIso();
    if (values.status === 'resolved' || values.status === 'closed') {
      if (!values.resolution) throw new ValidationError('error.resolutionRequired');
      values.resolution_date ??= todayIso();
    }
  },
  action({ values, before }) {
    values.completed_date = values.status === 'completed' ? (before?.completed_date ?? todayIso()) : null;
  },
  decision({ values, before, access }) {
    const decided = ['approved', 'rejected'];
    if (decided.includes(values.status as string) && values.status !== before?.status) {
      // While an approval request is open, only the approver's answer may decide it.
      if (before?.approval_status === 'pending') throw new ValidationError('error.approvalPending');
      if (!access.permissions.has('decision.approve')) throw new PermissionError('decision.approve');
      values.decision_date ??= todayIso();
    }
    if (values.status === 'superseded' && !values.superseded_by_id) throw new ValidationError('error.supersededByRequired');
    if (values.superseded_by_id && values.superseded_by_id === before?.id) throw new ValidationError('error.fieldInvalid', { field: 'superseded_by_id' });
  },
  change({ values, before, access, actor }) {
    values.requested_date ??= before?.requested_date ?? todayIso();
    // A decided change request carries an approved figure, so only approvers may still edit it.
    if (before && ['approved', 'rejected', 'implemented'].includes(String(before.status)) && !access.permissions.has('change.approve')) {
      throw new PermissionError('change.approve');
    }
    if (values.status === (before?.status ?? 'draft')) return;
    // While an approval request is open, only the approver's answer may move the status.
    if (before?.approval_status === 'pending') throw new ValidationError('error.approvalPending');
    if (values.status === 'approved' || values.status === 'rejected') {
      if (!access.permissions.has('change.approve')) throw new PermissionError('change.approve');
      values.approved_by_user_id = actor.userId;
      values.approved_date = todayIso();
    }
    if (values.status === 'implemented' && before?.status !== 'approved') throw new ValidationError('error.implementNeedsApproval');
  },
  async build({ db, values }) {
    // A stage with a linked specification follows that document and cannot be set by hand.
    for (const stage of ['fs', 'ts']) {
      const documentId = values[`${stage}_document_id`];
      if (!documentId) continue;
      const doc = await one<{ status: string }>(db, 'SELECT status FROM document WHERE id = $1', [documentId]);
      const status = doc && stageFromDocument(doc.status);
      if (status) values[`${stage}_status`] = status;
    }
  },
  test_case({ values, before }) {
    if (values.status === 'failed' && !values.defect_description) throw new ValidationError('error.defectRequired');
    if (['passed', 'failed', 'blocked'].includes(String(values.status))) values.execution_date ??= before?.execution_date ?? todayIso();
  },
  async cutover({ db, values, before, scope }) {
    if ((values.planned_end as string) < (values.planned_start as string)) throw new ValidationError('error.endBeforeStart');
    if (values.actual_start && values.actual_end && (values.actual_end as string) < (values.actual_start as string)) throw new ValidationError('error.endBeforeStart');
    if (!values.is_checkpoint) values.signoff_by_user_id = null;
    // A go/no-go checkpoint is a decision, so someone must put their name to it.
    if (values.is_checkpoint && values.status === 'completed' && !values.signoff_by_user_id) throw new ValidationError('error.signoffRequired');
    // The screen sends the person's own clock time; this is only the fallback.
    const now = new Date().toISOString().slice(0, 16);
    if (values.status === 'in_progress' || values.status === 'completed') values.actual_start ??= now;
    if (values.status === 'completed') values.actual_end ??= now;
    if (values.predecessor_id) {
      if (values.predecessor_id === before?.id) throw new ValidationError('error.dependencySelf');
      const links = await rows<{ predecessor_id: string; successor_id: string }>(
        db,
        'SELECT predecessor_id, id AS successor_id FROM cutover_activity WHERE project_id = $1 AND predecessor_id IS NOT NULL AND id <> $2',
        [scope.projectId, before?.id ?? '00000000-0000-0000-0000-000000000000'],
      );
      if (before && wouldLoop(links, String(values.predecessor_id), before.id)) throw new ValidationError('error.dependencyLoop');
    }
  },
  migration_load({ values }) {
    const n = (k: string) => Number(values[k] ?? 0);
    if (n('loaded') + n('rejected') > n('extracted')) throw new ValidationError('error.loadCounts');
    if (values.status === 'completed') values.actual_date ??= todayIso();
  },
  audience({ values }) {
    if (Number(values.trained) > Number(values.people_to_train)) throw new ValidationError('error.trainedTooMany');
  },
  session({ values }) {
    if (values.capacity !== null && values.attended !== null && Number(values.attended) > Number(values.capacity)) throw new ValidationError('error.attendedTooMany');
  },
  cost({ values }) {
    // A cost has one home: booked against people, or an invoice for a contract, never both.
    if (values.booked_as !== 'other') values.contract_id = null;
  },
  resource({ values }) {
    if (values.start_date && values.end_date && (values.end_date as string) < (values.start_date as string)) throw new ValidationError('error.endBeforeStart');
    if (values.kind === 'payroll' && values.annual_cost === null && values.day_rate === null) throw new ValidationError('error.payrollCostRequired');
    if (values.kind === 'contractor' && values.day_rate === null) throw new ValidationError('error.dayRateRequired');
    if (values.kind !== 'payroll') values.annual_cost = values.fte_pct = null;
    if (values.kind !== 'contractor') values.planned_days = values.agency = null;
    if (values.kind === 'contract_team') values.day_rate = values.cost_category = null;
    if (values.kind === 'payroll') values.fte_pct ??= 100;
  },
  contract({ values }) {
    if (values.start_date && values.end_date && (values.end_date as string) < (values.start_date as string)) throw new ValidationError('error.endBeforeStart');
  },
  payment({ values, before }) {
    values.paid_on = values.status === 'paid' ? (values.paid_on ?? before?.paid_on ?? todayIso()) : null;
  },
  async dependency({ db, values, before, scope }) {
    if (values.predecessor_id === values.successor_id) throw new ValidationError('error.dependencySelf');
    const links = (
      await rows<{ id: string; predecessor_id: string; successor_id: string }>(
        db,
        'SELECT id, predecessor_id, successor_id FROM task_dependency WHERE project_id = $1',
        [scope.projectId],
      )
    ).filter((l) => l.id !== before?.id);
    if (links.some((l) => l.predecessor_id === values.predecessor_id && l.successor_id === values.successor_id)) {
      throw new ValidationError('error.dependencyExists');
    }
    if (wouldLoop(links, String(values.predecessor_id), String(values.successor_id))) throw new ValidationError('error.dependencyLoop');
  },
};

/** The field that names the person a record is given to, for registers that email that person. */
const ASSIGNEE: Record<string, string> = { task: 'assignee_user_id', action: 'assignee_user_id', issue: 'assignee_user_id', risk: 'owner_user_id', test_case: 'tester_user_id' };

/** Emails the person a record has just been given to, unless they gave it to themselves. */
async function notifyAssignee(db: Db, actor: Actor, scope: Scope, d: RegisterDef, before: RecordRow | null, values: Values, label: string): Promise<void> {
  const field = ASSIGNEE[d.key];
  const assignee = field ? values[field] : null;
  if (!assignee || assignee === actor.userId || assignee === before?.[field]) return;
  const project = await one<{ name: string }>(db, 'SELECT name FROM project WHERE id = $1', [scope.projectId]);
  await notify(db, {
    userId: String(assignee),
    kind: 'assigned',
    vars: { what: t(`mail.kind_${d.key}`), title: label, project: project?.name ?? '', by: actor.name },
    link: `/o/${scope.orgId}/p/${scope.projectId}/${d.module}`,
  });
}

/** Rules that run after a record is saved, in the same transaction. */
const AFTER: Record<string, (ctx: HookContext & { id: string }) => Promise<void>> = {
  // A specification document that changes status moves the WRICEF stage that points at it.
  async document({ db, actor, scope, before, values, id }) {
    if (before && before.status === values.status) return;
    const status = stageFromDocument(String(values.status));
    if (!status) return;
    for (const stage of ['fs', 'ts']) {
      const moved = await rows<{ id: string; record_no: string; title: string }>(
        db,
        `UPDATE build_object SET ${stage}_status = $2, updated_at = now()
         WHERE ${stage}_document_id = $1 AND ${stage}_status <> $2 RETURNING id, record_no, title`,
        [id, status],
      );
      await audit(
        db,
        actor,
        moved.map((m) => ({
          ...scope, action: 'updated' as const, entityType: 'build', entityId: m.id, label: `${m.record_no} ${m.title}`.slice(0, 200),
          details: { stage, status, fromDocument: id },
        })),
      );
    }
  },
};

/** The name a record goes by in the audit log. */
async function labelOf(db: Db, d: RegisterDef, values: Values): Promise<string> {
  if (d.key === 'migration_load') {
    const object = await one<{ name: string }>(db, 'SELECT name FROM migration_object WHERE id = $1', [values.object_id]);
    return `${object?.name ?? ''}: ${values.cycle}`.slice(0, 200);
  }
  if (d.key !== 'dependency') return String(values[d.title]).slice(0, 200);
  const names = await rows<{ id: string; name: string }>(db, 'SELECT id, name FROM task WHERE id = ANY($1::uuid[])', [
    [values.predecessor_id, values.successor_id],
  ]);
  const name = (id: unknown) => names.find((n) => n.id === id)?.name ?? '';
  return `${name(values.predecessor_id)} → ${name(values.successor_id)}`.slice(0, 200);
}

/** Checks every field of a register against its definition and returns the values to save. */
export async function checkValues(d: RegisterDef, input: Values, before: RecordRow | null, refExists: RefCheck): Promise<Values> {
  const values: Values = {};
  for (const field of d.fields) {
    // A field hidden by its "show when" rule keeps whatever it held.
    values[field.key] = await coerce(field, input[field.key] ?? (before ? before[field.key] : field.default), refExists);
  }
  return values;
}

/** Applies a register's own rules to values that passed the field checks. */
export async function applyRules(ctx: HookContext, registerKey: string): Promise<void> {
  await HOOKS[registerKey]?.(ctx);
}

// ---------------------------------------------------------------- read

export async function listRecords(actor: Actor, scope: Scope, registerKey: string): Promise<RecordRow[]> {
  const d = def(registerKey);
  const access = await requireAccess(pool(), actor, scope);
  if (d.perms.view && !access.permissions.has(d.perms.view)) throw new PermissionError(d.perms.view);
  const order = { task: 'start_date, sort, created_at', cutover: 'sequence, planned_start', session: 'session_start' }[d.key] ?? 'created_at DESC';
  const list = await rows<RecordRow>(pool(), `SELECT * FROM ${d.table} WHERE project_id = $1 ORDER BY ${order}`, [scope.projectId]);
  // Some fields, such as money, are blanked for roles that may not see them.
  if (d.secret && !access.permissions.has(d.secret.permission)) {
    for (const row of list) for (const field of d.secret.fields) row[field] = null;
  }
  return list;
}

/** Names for every record a form may point at. */
export async function getLookups(actor: Actor, scope: Scope): Promise<Lookups> {
  const db = pool();
  await requireAccess(db, actor, scope);
  const p = [scope.projectId];
  const named = (sql: string, params: unknown[] = p) => rows<{ id: string; name: string }>(db, sql, params);
  const [user, phase, workstream, task, meeting, risk, issue, decision, document, scopeItem, contract, change, scenario, build, activity, migrationObject, course] = await Promise.all([
    named('SELECT u.id, u.name FROM org_member m JOIN app_user u ON u.id = m.user_id WHERE m.org_id = $1 ORDER BY u.name', [scope.orgId]),
    named('SELECT id, name FROM phase WHERE project_id = $1 ORDER BY sort'),
    named('SELECT id, name FROM project_workstream WHERE project_id = $1 ORDER BY sort'),
    named('SELECT id, name FROM task WHERE project_id = $1 ORDER BY start_date, sort'),
    named(`SELECT id, meeting_date || ' ' || title AS name FROM meeting WHERE project_id = $1 ORDER BY meeting_date DESC`),
    named(`SELECT id, record_no || ' ' || title AS name FROM risk WHERE project_id = $1 ORDER BY created_at DESC`),
    named(`SELECT id, record_no || ' ' || title AS name FROM issue WHERE project_id = $1 ORDER BY created_at DESC`),
    named(`SELECT id, record_no || ' ' || title AS name FROM decision WHERE project_id = $1 ORDER BY created_at DESC`),
    named(`SELECT id, record_no || ' ' || title AS name FROM document WHERE project_id = $1 ORDER BY created_at DESC`),
    named(`SELECT id, record_no || ' ' || title AS name FROM scope_item WHERE project_id = $1 ORDER BY created_at DESC`),
    named(`SELECT id, record_no || ' ' || vendor AS name FROM contract WHERE project_id = $1 ORDER BY created_at DESC`),
    named(`SELECT id, record_no || ' ' || title AS name FROM change_request WHERE project_id = $1 ORDER BY created_at DESC`),
    named(`SELECT id, record_no || ' ' || title AS name FROM test_scenario WHERE project_id = $1 ORDER BY created_at`),
    named(`SELECT id, record_no || ' ' || title AS name FROM build_object WHERE project_id = $1 ORDER BY created_at`),
    named(`SELECT id, sequence || '. ' || title AS name FROM cutover_activity WHERE project_id = $1 ORDER BY sequence`),
    named(`SELECT id, record_no || ' ' || name AS name FROM migration_object WHERE project_id = $1 ORDER BY created_at`),
    named(`SELECT id, record_no || ' ' || name AS name FROM training_course WHERE project_id = $1 ORDER BY created_at`),
  ]);
  return {
    user, phase, workstream, task, meeting, risk, issue, decision, document, scope: scopeItem, contract, change,
    scenario, build, activity, migration_object: migrationObject, course,
  };
}

export async function loadRecord(db: Db, d: RegisterDef, scope: Scope, id: string): Promise<RecordRow> {
  if (!UUID.test(id)) throw new NotFoundError();
  const row = await one<RecordRow>(db, `SELECT * FROM ${d.table} WHERE id = $1 AND project_id = $2`, [id, scope.projectId]);
  if (!row) throw new NotFoundError();
  return row;
}

// ---------------------------------------------------------------- write

/**
 * Writes a new record whose values have already been checked: gives it its record number,
 * saves it and writes the audit entry. Callers check the permission first.
 */
export async function insertRecord(
  db: PoolClient,
  actor: Actor,
  scope: Scope,
  d: RegisterDef,
  values: Values,
  details?: Record<string, unknown>,
): Promise<{ id: string; label: string }> {
  const keys = Object.keys(values);
  const org = await one<{ short_code: string }>(db, 'SELECT short_code FROM organisation WHERE id = $1', [scope.orgId]);
  const recordNo = d.recordType ? await nextRecordId(db, org!.short_code, scope.projectId, d.recordType) : null;
  const cols = ['project_id', 'created_by', ...(d.recordType ? ['record_no'] : []), ...keys];
  const params = [scope.projectId, actor.userId, ...(d.recordType ? [recordNo] : []), ...keys.map((k) => values[k])];
  const row = await one<{ id: string }>(
    db,
    `INSERT INTO ${d.table} (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING id`,
    params,
  );
  const name = await labelOf(db, d, values);
  const label = recordNo ? `${recordNo} ${name}` : name;
  await audit(db, actor, { ...scope, action: 'created', entityType: d.key, entityId: row!.id, label, details });
  return { id: row!.id, label };
}

/** Creates the record when `id` is null, otherwise updates it. Returns the record's id. */
export async function saveRecord(actor: Actor, scope: Scope, registerKey: string, id: string | null, input: Values): Promise<string> {
  const d = def(registerKey);
  return tx(async (db) => {
    const access = await requireAccess(db, actor, scope);
    const permission = id ? d.perms.edit : d.perms.create;
    const before = id ? await loadRecord(db, d, scope, id) : null;
    // Some registers let people edit the records they own without the wider permission.
    const own = d.perms.editOwn;
    const ownsIt = Boolean(before && own && access.permissions.has(own.permission) && own.ownerFields.some((f) => before[f] === actor.userId));
    if (!access.permissions.has(permission) && !ownsIt) throw new PermissionError(permission);

    // Someone who cannot see a field cannot change it either: it keeps what it held.
    if (d.secret && !access.permissions.has(d.secret.permission)) {
      input = { ...input, ...Object.fromEntries(d.secret.fields.map((f) => [f, before?.[f] ?? null])) };
    }
    const values = await checkValues(d, input, before, refCheckFor(db, scope));
    await HOOKS[d.key]?.({ db, actor, scope, access, before, values });

    const keys = Object.keys(values);
    const label = await labelOf(db, d, values);
    if (!before) {
      const made = await insertRecord(db, actor, scope, d, values);
      await AFTER[d.key]?.({ db, actor, scope, access, before, values, id: made.id });
      await notifyAssignee(db, actor, scope, d, null, values, made.label);
      return made.id;
    }

    // The database returns decimals as text ("1500.00"), so numbers are compared as numbers.
    const same = (k: string) =>
      typeof values[k] === 'number' && before[k] !== null ? Number(before[k]) === values[k] : String(before[k] ?? '') === String(values[k] ?? '');
    const changed = keys.filter((k) => !same(k));
    if (changed.length === 0) return before.id;
    await db.query(
      `UPDATE ${d.table} SET ${keys.map((k, i) => `${k} = $${i + 3}`).join(', ')}, updated_at = now() WHERE id = $1 AND project_id = $2`,
      [before.id, scope.projectId, ...keys.map((k) => values[k])],
    );
    await audit(db, actor, {
      ...scope,
      action: 'updated',
      entityType: d.key,
      entityId: before.id,
      label: before.record_no ? `${before.record_no} ${label}` : label,
      details: { changed },
    });
    await AFTER[d.key]?.({ db, actor, scope, access, before, values, id: before.id });
    await notifyAssignee(db, actor, scope, d, before, values, before.record_no ? `${before.record_no} ${label}` : label);
    return before.id;
  });
}

export async function deleteRecord(actor: Actor, scope: Scope, registerKey: string, id: string): Promise<void> {
  const d = def(registerKey);
  const files = await tx(async (db) => {
    const access = await requireAccess(db, actor, scope);
    if (!access.permissions.has(d.perms.delete)) throw new PermissionError(d.perms.delete);
    const before = await loadRecord(db, d, scope, id);
    const stored = d.key === 'document' ? await rows<{ storage_key: string }>(db, 'SELECT storage_key FROM document_version WHERE document_id = $1', [id]) : [];
    await db.query(`DELETE FROM ${d.table} WHERE id = $1`, [id]);
    await audit(db, actor, {
      ...scope,
      action: 'deleted',
      entityType: d.key,
      entityId: id,
      label: [before.record_no, d.key === 'dependency' ? await labelOf(db, d, before) : before[d.title]].filter(Boolean).join(' ').slice(0, 200),
    });
    return stored.map((s) => s.storage_key);
  });
  // The files go only once the database has let go of them.
  await removeFiles(files);
}
