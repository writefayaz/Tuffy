import { t } from '@/i18n';
import { MAX_IMPORT_ROWS } from '@/lib/planImport';
import { REGISTERS } from '@/lib/registers';
import type { Actor } from './actor';
import { audit } from './audit';
import { one, rows, tx } from './db';
import { AppError, PermissionError, ValidationError } from './errors';
import { requireAccess } from './permissions';
import { applyRules, checkValues, type RefCheck, type Scope, type Values } from './records';

export interface PlanImportInput {
  /** One entry per task, in the shape the task register saves. */
  rows: Values[];
  /** Delete the project's current tasks first. */
  replace: boolean;
  /** The file name, kept in the audit log. */
  source: string;
}

const CHUNK = 200;

/**
 * Adds many tasks at once. Every row passes the same checks as a task saved from the
 * form, and the import is all or nothing: one bad row stops it and nothing is saved.
 */
export async function importPlan(actor: Actor, scope: Scope, input: PlanImportInput): Promise<{ created: number; deleted: number }> {
  const d = REGISTERS.task;
  if (!Array.isArray(input.rows) || input.rows.length === 0) throw new ValidationError('error.importEmpty');
  if (input.rows.length > MAX_IMPORT_ROWS) throw new ValidationError('error.importTooMany', { n: MAX_IMPORT_ROWS });
  const source = String(input.source ?? '').slice(0, 120);

  return tx(async (db) => {
    const access = await requireAccess(db, actor, scope);
    for (const permission of ['plan.import', ...(input.replace ? ['task.delete'] : [])]) {
      if (!access.permissions.has(permission)) throw new PermissionError(permission);
    }

    // Load what a row may point at once, instead of asking the database for every row.
    const ids = async (sql: string, id: string) => new Set((await rows<{ id: string }>(db, sql, [id])).map((r) => r.id));
    const known: Record<string, Set<string>> = {
      phase: await ids('SELECT id FROM phase WHERE project_id = $1', scope.projectId),
      workstream: await ids('SELECT id FROM project_workstream WHERE project_id = $1', scope.projectId),
      user: await ids('SELECT user_id AS id FROM org_member WHERE org_id = $1', scope.orgId),
    };
    const refExists: RefCheck = (type, id) => known[type]?.has(id) ?? false;

    const checked: Values[] = [];
    for (const [i, row] of input.rows.entries()) {
      try {
        const values = await checkValues(d, row ?? {}, null, refExists);
        await applyRules({ db, actor, scope, access, before: null, values }, d.key);
        checked.push(values);
      } catch (err) {
        if (!(err instanceof AppError)) throw err;
        throw new ValidationError('error.importRow', { n: i + 1, reason: t(err.key, err.vars) });
      }
    }

    let deleted = 0;
    if (input.replace) {
      const old = await rows<{ id: string; name: string }>(db, 'DELETE FROM task WHERE project_id = $1 RETURNING id, name', [scope.projectId]);
      deleted = old.length;
      for (let i = 0; i < old.length; i += CHUNK) {
        await audit(
          db,
          actor,
          old.slice(i, i + CHUNK).map((x) => ({
            ...scope, action: 'deleted' as const, entityType: 'task', entityId: x.id, label: x.name.slice(0, 200), details: { import: source },
          })),
        );
      }
    }

    const last = await one<{ sort: number }>(db, 'SELECT COALESCE(MAX(sort), 0) AS sort FROM task WHERE project_id = $1', [scope.projectId]);
    const keys = d.fields.map((f) => f.key);
    const cols = ['project_id', 'created_by', 'sort', ...keys];
    for (let i = 0; i < checked.length; i += CHUNK) {
      const part = checked.slice(i, i + CHUNK);
      const params: unknown[] = [];
      const tuples = part.map((values, j) => {
        params.push(scope.projectId, actor.userId, last!.sort + i + j + 1, ...keys.map((k) => values[k]));
        return `(${cols.map((_, c) => `$${j * cols.length + c + 1}`).join(', ')})`;
      });
      const made = await rows<{ id: string; name: string }>(
        db,
        `INSERT INTO task (${cols.join(', ')}) VALUES ${tuples.join(', ')} RETURNING id, name`,
        params,
      );
      await audit(
        db,
        actor,
        made.map((x) => ({
          ...scope, action: 'created' as const, entityType: 'task', entityId: x.id, label: x.name.slice(0, 200), details: { import: source },
        })),
      );
    }
    return { created: checked.length, deleted };
  });
}
