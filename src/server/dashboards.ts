import { randomUUID } from 'node:crypto';
import type { Rag } from '@/lib/health';
import type { RecordRow } from '@/lib/registers';
import { computeWidget, TEMPLATES, templateWidgets, WIDGET_SOURCES, WIDGET_TYPES, type Template, type Widget, type WidgetData } from '@/lib/widgets';
import type { Actor } from './actor';
import { audit } from './audit';
import { one, pool, rows, tx, type Db } from './db';
import { AppError, NotFoundError, PermissionError, ValidationError } from './errors';
import { requireAccess, type Access } from './permissions';
import { getProject } from './projects';
import { getLookups, listRecords, type Scope } from './records';

// Dashboards. A "main" dashboard is shared with the project and managed by people with
// the dashboard permission; a "private" one belongs to one person and only they see it.

export interface DashboardRow {
  id: string;
  name: string;
  visibility: 'main' | 'private';
  owner_user_id: string | null;
  widgets: Widget[];
}

const MAX_WIDGETS = 24;

export async function listDashboards(actor: Actor, scope: Scope): Promise<DashboardRow[]> {
  await requireAccess(pool(), actor, scope);
  return rows<DashboardRow>(
    pool(),
    `SELECT id, name, visibility, owner_user_id, widgets FROM dashboard
     WHERE project_id = $1 AND (visibility = 'main' OR owner_user_id = $2) ORDER BY visibility, created_at`,
    [scope.projectId, actor.userId],
  );
}

/** Loads a dashboard the person may see, and says whether they may change it. */
async function load(db: Db, actor: Actor, scope: Scope, id: string, access: Access, forChange: boolean): Promise<DashboardRow> {
  const found = /^[0-9a-f-]{36}$/i.test(id)
    ? await one<DashboardRow>(db, 'SELECT id, name, visibility, owner_user_id, widgets FROM dashboard WHERE id = $1 AND project_id = $2', [id, scope.projectId])
    : undefined;
  if (!found || (found.visibility === 'private' && found.owner_user_id !== actor.userId)) throw new NotFoundError();
  if (forChange && found.visibility === 'main' && !access.permissions.has('dashboard.manage')) throw new PermissionError('dashboard.manage');
  return found;
}

export async function createDashboard(actor: Actor, scope: Scope, input: { name: string; template: string; visibility: string }): Promise<string> {
  const name = String(input.name ?? '').trim();
  if (!name || name.length > 120) throw new ValidationError('error.nameRequired');
  if (!(TEMPLATES as readonly string[]).includes(input.template) || !['main', 'private'].includes(input.visibility)) throw new ValidationError('error.valueInvalid');
  return tx(async (db) => {
    const access = await requireAccess(db, actor, scope);
    if (input.visibility === 'main' && !access.permissions.has('dashboard.manage')) throw new PermissionError('dashboard.manage');
    const widgets = templateWidgets(input.template as Template).map((w) => ({ ...w, id: randomUUID() }));
    const row = await one<{ id: string }>(
      db,
      'INSERT INTO dashboard (project_id, name, visibility, owner_user_id, widgets) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [scope.projectId, name, input.visibility, actor.userId, JSON.stringify(widgets)],
    );
    await audit(db, actor, { ...scope, action: 'created', entityType: 'dashboard', entityId: row!.id, label: name, details: { template: input.template, visibility: input.visibility } });
    return row!.id;
  });
}

export async function deleteDashboard(actor: Actor, scope: Scope, id: string): Promise<void> {
  await tx(async (db) => {
    const access = await requireAccess(db, actor, scope);
    const dashboard = await load(db, actor, scope, id, access, true);
    await db.query('DELETE FROM dashboard WHERE id = $1', [id]);
    await audit(db, actor, { ...scope, action: 'deleted', entityType: 'dashboard', entityId: id, label: dashboard.name });
  });
}

async function saveWidgets(actor: Actor, scope: Scope, id: string, change: (widgets: Widget[]) => Widget[]): Promise<void> {
  await tx(async (db) => {
    const access = await requireAccess(db, actor, scope);
    const dashboard = await load(db, actor, scope, id, access, true);
    const widgets = change(dashboard.widgets);
    if (widgets.length > MAX_WIDGETS) throw new ValidationError('error.tooManyWidgets', { n: MAX_WIDGETS });
    await db.query('UPDATE dashboard SET widgets = $2, updated_at = now() WHERE id = $1', [id, JSON.stringify(widgets)]);
    await audit(db, actor, { ...scope, action: 'updated', entityType: 'dashboard', entityId: id, label: dashboard.name, details: { widgets: widgets.length } });
  });
}

export async function addWidget(actor: Actor, scope: Scope, id: string, input: { title: string; type: string; source: string; groupBy?: string }): Promise<void> {
  const title = String(input.title ?? '').trim();
  if (!title || title.length > 80) throw new ValidationError('error.nameRequired');
  if (!(WIDGET_TYPES as readonly string[]).includes(input.type) || !(WIDGET_SOURCES as readonly string[]).includes(input.source)) throw new ValidationError('error.valueInvalid');
  const widget: Widget = {
    id: randomUUID(), title, type: input.type as Widget['type'], source: input.source,
    groupBy: input.groupBy && /^[a-z_]{1,40}$/.test(input.groupBy) ? input.groupBy : undefined,
    size: input.type === 'table' ? 'wide' : input.type === 'chart' ? 'm' : 's',
  };
  await saveWidgets(actor, scope, id, (widgets) => [...widgets, widget]);
}

export async function removeWidget(actor: Actor, scope: Scope, id: string, widgetId: string): Promise<void> {
  await saveWidgets(actor, scope, id, (widgets) => widgets.filter((w) => w.id !== widgetId));
}

export interface DashboardData {
  dashboard: DashboardRow;
  canChange: boolean;
  health: { overall: Rag; schedule: Rag; budget: Rag | null };
  widgets: { widget: Widget; data: WidgetData }[];
}

/** A dashboard with every widget worked out. A widget whose register the person may not see says so. */
export async function getDashboard(actor: Actor, scope: Scope, id: string): Promise<DashboardData> {
  const view = await getProject(actor, scope.orgId, scope.projectId);
  const dashboard = await load(pool(), actor, scope, id, view.access, false);
  const lookups = await getLookups(actor, scope);
  const cache = new Map<string, RecordRow[] | null>();
  const rowsOf = async (source: string) => {
    if (!cache.has(source)) {
      cache.set(
        source,
        await listRecords(actor, scope, source).catch((err) => {
          if (err instanceof AppError) return null;
          throw err;
        }),
      );
    }
    return cache.get(source)!;
  };
  const widgets = [];
  for (const widget of dashboard.widgets) {
    const list = widget.type === 'rag' ? [] : await rowsOf(widget.source);
    widgets.push({ widget, data: list === null ? ({ kind: 'unavailable' } as const) : computeWidget(widget, list, lookups) });
  }
  return {
    dashboard,
    canChange: dashboard.visibility === 'private' || view.access.permissions.has('dashboard.manage'),
    health: { overall: view.health, schedule: view.schedule.rating, budget: view.budgetHealth },
    widgets,
  };
}
