import { todayIso } from '@/lib/dates';
import { buildForecast, type Forecast, type ForecastInput } from '@/lib/forecast';
import type { Actor } from './actor';
import { audit } from './audit';
import { one, pool, rows, tx, type Db } from './db';
import { NotFoundError, ValidationError } from './errors';
import { requireAccess, requirePermission } from './permissions';
import type { Scope } from './records';

// Reads everything the forecast needs and hands it to the pure rules in lib/forecast.ts.

/** Builds a project's forecast. Callers decide who may see the figures. */
export async function loadForecast(db: Db, projectId: string, today = todayIso()): Promise<Forecast> {
  const q = <T>(sql: string) => rows<T>(db, sql, [projectId]);
  const [project, budgetLines, changes, costs, resources, months, contracts, milestones] = await Promise.all([
    one<{ start_date: string; end_date: string; budget: string | null }>(db, 'SELECT start_date, end_date, budget FROM project WHERE id = $1', [projectId]),
    q<ForecastInput['budgetLines'][number]>('SELECT category, planned_amount FROM budget_line WHERE project_id = $1'),
    q<ForecastInput['changes'][number]>('SELECT status, budget_impact FROM change_request WHERE project_id = $1'),
    q<ForecastInput['costs'][number]>(
      `SELECT id, record_no || ' ' || description AS description, category, amount, cost_date, booked_as, contract_id
       FROM cost_entry WHERE project_id = $1`,
    ),
    q<Omit<ForecastInput['resources'][number], 'months'>>('SELECT id, name, kind, cost_category, annual_cost, day_rate, fte_pct FROM resource WHERE project_id = $1'),
    q<{ resource_id: string; month: string; value: string }>(
      'SELECT m.resource_id, m.month, m.value FROM resource_month m JOIN resource r ON r.id = m.resource_id WHERE r.project_id = $1',
    ),
    q<Omit<ForecastInput['contracts'][number], 'milestones'>>('SELECT id, vendor, status, budget_category FROM contract WHERE project_id = $1'),
    q<ForecastInput['contracts'][number]['milestones'][number] & { contract_id: string }>(
      'SELECT contract_id, name, amount, due_date, status, paid_on FROM payment_milestone WHERE project_id = $1',
    ),
  ]);
  if (!project) throw new NotFoundError();
  return buildForecast({
    today,
    project: { ...project, budget: project.budget === null ? null : Number(project.budget) },
    budgetLines,
    changes,
    costs,
    resources: resources.map((r) => ({ ...r, months: months.filter((m) => m.resource_id === r.id) })),
    contracts: contracts.map((c) => ({ ...c, milestones: milestones.filter((m) => m.contract_id === c.id) })),
  });
}

/** The forecast screen's figures, for people who may see the budget. */
export async function getForecast(actor: Actor, scope: Scope): Promise<Forecast> {
  await requirePermission(pool(), actor, 'budget.view', scope);
  return loadForecast(pool(), scope.projectId);
}

export interface Allocation {
  resource_id: string;
  /** 'YYYY-MM' */
  month: string;
  value: number;
}

/** Who is allocated how much in each month. Open to everyone on the project; it holds no money. */
export async function listAllocations(actor: Actor, scope: Scope): Promise<Allocation[]> {
  await requireAccess(pool(), actor, scope);
  const list = await rows<{ resource_id: string; month: string; value: string }>(
    pool(),
    'SELECT m.resource_id, m.month, m.value FROM resource_month m JOIN resource r ON r.id = m.resource_id WHERE r.project_id = $1',
    [scope.projectId],
  );
  return list.map((m) => ({ resource_id: m.resource_id, month: m.month.slice(0, 7), value: Number(m.value) }));
}

/** Sets one cell of the allocation grid: percent for payroll, days for a contractor. Zero clears it. */
export async function setAllocation(actor: Actor, scope: Scope, resourceId: string, month: string, value: number): Promise<void> {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new ValidationError('error.fieldInvalid', { field: 'month' });
  await tx(async (db) => {
    await requirePermission(db, actor, 'budget.edit', scope);
    const resource = await one<{ name: string; record_no: string; kind: string }>(
      db,
      'SELECT name, record_no, kind FROM resource WHERE id = $1 AND project_id = $2',
      [/^[0-9a-f-]{36}$/i.test(resourceId) ? resourceId : null, scope.projectId],
    );
    if (!resource) throw new NotFoundError();
    // Payroll is a share of the person's time, up to 200% so over-allocation can be recorded and flagged.
    const max = resource.kind === 'payroll' ? 200 : 31;
    if (!Number.isFinite(value) || value < 0 || value > max) throw new ValidationError('error.allocationInvalid', { max });
    if (value === 0) {
      await db.query('DELETE FROM resource_month WHERE resource_id = $1 AND month = $2', [resourceId, `${month}-01`]);
    } else {
      await db.query(
        `INSERT INTO resource_month (resource_id, month, value) VALUES ($1, $2, $3)
         ON CONFLICT (resource_id, month) DO UPDATE SET value = excluded.value`,
        [resourceId, `${month}-01`, Math.round(value * 100) / 100],
      );
    }
    await audit(db, actor, {
      ...scope, action: 'updated', entityType: 'resource', entityId: resourceId, label: `${resource.record_no} ${resource.name}`.slice(0, 200),
      details: { month, allocation: value },
    });
  });
}
