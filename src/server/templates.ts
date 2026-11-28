import type { PoolClient } from 'pg';
import type { Actor } from './actor';
import { audit } from './audit';
import { one, pool, rows, tx, type Db } from './db';
import { NotFoundError, ValidationError } from './errors';
import { requireAccess, requirePermission } from './permissions';

// Project templates: the phases, starter tasks, gate criteria, workstreams and module
// switches a new project begins with. The built-in templates are never changed. The first
// time an organisation edits one, it gets its own copy, and its new projects use that copy.

export interface TemplateTask {
  phase_sort: number;
  name: string;
  is_milestone: boolean;
  milestone_type: string | null;
  /** Where the task sits inside its phase, in percent of the phase's length. */
  start_pct: number;
  end_pct: number;
}
export interface TemplateCriterion {
  gate_code: string;
  text: string;
  category: string;
  mandatory: boolean;
}
export interface TemplateWorkstream {
  name: string;
  kind: string;
}
export interface TemplateContent {
  tasks: TemplateTask[];
  criteria: TemplateCriterion[];
  workstreams: TemplateWorkstream[];
  /** Module key to whether a new project starts with it switched on. */
  modules: Record<string, boolean>;
}
export interface Template extends TemplateContent {
  projectType: string;
  /** True when the organisation has its own copy. */
  customised: boolean;
  phases: { sort: number; name: string }[];
  gates: { code: string; name: string }[];
  moduleList: { key: string; can_disable: boolean }[];
}

const MILESTONE_TYPES = ['phase_gate', 'go_live', 'cutover_start', 'data_load', 'uat_signoff', 'training_complete', 'other'];
const CATEGORIES = ['deliverable', 'approval', 'condition', 'technical', 'process'];
const KINDS = ['sap_module', 'business'];

/** The template an organisation's new projects of a type start from: its own copy if it has one. */
export async function effectiveVariant(db: Db, orgId: string, projectType: string): Promise<{ key: string; customised: boolean; seedTasks: boolean } | null> {
  const row = await one<{ base: string; seed_tasks: boolean; own: string | null }>(
    db,
    `SELECT t.variant_key AS base, t.seed_tasks, o.variant_key AS own
     FROM project_type t LEFT JOIN org_template o ON o.project_type = t.key AND o.org_id = $1 WHERE t.key = $2`,
    [orgId, projectType],
  );
  if (!row) return null;
  // An organisation's own copy holds exactly the tasks it wants, so they are always used.
  return row.own ? { key: row.own, customised: true, seedTasks: true } : { key: row.base, customised: false, seedTasks: row.seed_tasks };
}

/** The project types with whether this organisation has changed each one. */
export async function listTemplates(actor: Actor, orgId: string): Promise<{ projectType: string; customised: boolean; tasks: number; criteria: number }[]> {
  await requireAccess(pool(), actor, { orgId });
  const types = await rows<{ key: string }>(pool(), 'SELECT key FROM project_type ORDER BY sort');
  const list = [];
  for (const type of types) {
    const v = (await effectiveVariant(pool(), orgId, type.key))!;
    const n = await one<{ tasks: string; criteria: string }>(
      pool(),
      `SELECT (SELECT count(*) FROM template_task WHERE variant_key = $1) AS tasks,
              (SELECT count(*) FROM template_gate_criterion WHERE variant_key = $1) AS criteria`,
      [v.key],
    );
    list.push({ projectType: type.key, customised: v.customised, tasks: v.seedTasks ? Number(n!.tasks) : 0, criteria: Number(n!.criteria) });
  }
  return list;
}

export async function getTemplate(actor: Actor, orgId: string, projectType: string): Promise<Template> {
  const db = pool();
  await requireAccess(db, actor, { orgId });
  const v = await effectiveVariant(db, orgId, projectType);
  if (!v) throw new NotFoundError();
  const [phases, gates, tasks, criteria, workstreams, moduleList, defaults] = await Promise.all([
    rows<{ sort: number; name: string }>(db, 'SELECT sort, name FROM template_phase WHERE variant_key = $1 ORDER BY sort', [v.key]),
    rows<{ code: string; name: string }>(db, 'SELECT code, name FROM template_gate WHERE variant_key = $1 ORDER BY sort', [v.key]),
    rows<TemplateTask & { start_pct: string; end_pct: string }>(
      db,
      'SELECT phase_sort, name, is_milestone, milestone_type, start_pct, end_pct FROM template_task WHERE variant_key = $1 ORDER BY phase_sort, sort',
      [v.key],
    ),
    rows<TemplateCriterion>(db, 'SELECT gate_code, text, category, mandatory FROM template_gate_criterion WHERE variant_key = $1 ORDER BY gate_code, sort', [v.key]),
    rows<TemplateWorkstream>(db, 'SELECT name, kind FROM template_workstream WHERE variant_key = $1 ORDER BY sort', [v.key]),
    rows<{ key: string; can_disable: boolean; default_enabled: boolean }>(db, 'SELECT key, can_disable, default_enabled FROM module ORDER BY sort'),
    rows<{ module_key: string; enabled: boolean }>(db, 'SELECT module_key, enabled FROM template_module_default WHERE variant_key = $1', [v.key]),
  ]);
  return {
    projectType,
    customised: v.customised,
    phases,
    gates,
    // A type that seeds no tasks (Custom) shows an empty list until the organisation adds some.
    tasks: v.seedTasks ? tasks.map((x) => ({ ...x, start_pct: Number(x.start_pct), end_pct: Number(x.end_pct) })) : [],
    criteria,
    workstreams,
    moduleList: moduleList.map((m) => ({ key: m.key, can_disable: m.can_disable })),
    modules: Object.fromEntries(moduleList.map((m) => [m.key, defaults.find((d) => d.module_key === m.key)?.enabled ?? m.default_enabled])),
  };
}

/** Makes the organisation's own copy of a template if it has none yet, and returns its key. */
async function ownCopy(db: PoolClient, actor: Actor, orgId: string, projectType: string): Promise<string> {
  const v = await effectiveVariant(db, orgId, projectType);
  if (!v) throw new NotFoundError();
  if (v.customised) return v.key;
  const key = `org_${orgId.replace(/-/g, '')}_${projectType}`;
  await db.query(
    `INSERT INTO template_variant (key, platform, method, org_id, base_key) SELECT $1, platform, method, $2, key FROM template_variant WHERE key = $3`,
    [key, orgId, v.key],
  );
  // Phases and gates are copied as they are; they are the frame the rest hangs on.
  await db.query('INSERT INTO template_phase (variant_key, sort, name, weight) SELECT $1, sort, name, weight FROM template_phase WHERE variant_key = $2', [key, v.key]);
  await db.query(
    'INSERT INTO template_gate (variant_key, code, sort, name, from_phase_sort, to_phase_sort) SELECT $1, code, sort, name, from_phase_sort, to_phase_sort FROM template_gate WHERE variant_key = $2',
    [key, v.key],
  );
  await db.query('INSERT INTO org_template (org_id, project_type, variant_key, updated_by) VALUES ($1, $2, $3, $4)', [orgId, projectType, key, actor.userId]);
  return key;
}

function clean(input: TemplateContent, phases: number[], gates: string[], modules: { key: string; can_disable: boolean }[]): TemplateContent {
  const bad = (field: string) => new ValidationError('error.fieldInvalid', { field });
  const list = <T>(value: unknown, max: number, field: string): T[] => {
    if (!Array.isArray(value) || value.length > max) throw bad(field);
    return value as T[];
  };
  const text = (value: unknown, max: number, field: string) => {
    const s = String(value ?? '').trim();
    if (!s || s.length > max) throw bad(field);
    return s;
  };
  const pct = (value: unknown) => {
    const n = Number(value);
    if (!Number.isFinite(n) || n < 0 || n > 100) throw bad('start_pct');
    return Math.round(n);
  };
  const tasks = list<TemplateTask>(input.tasks, 300, 'tasks').map((x) => {
    if (!phases.includes(Number(x.phase_sort))) throw bad('phase_id');
    const milestone = Boolean(x.is_milestone);
    const end = pct(x.end_pct);
    // A milestone is a single day, so it starts where it ends.
    const start = milestone ? end : pct(x.start_pct);
    if (end < start) throw new ValidationError('error.endBeforeStart');
    const type = milestone ? String(x.milestone_type ?? 'other') : null;
    if (type !== null && !MILESTONE_TYPES.includes(type)) throw bad('milestone_type');
    return { phase_sort: Number(x.phase_sort), name: text(x.name, 300, 'name'), is_milestone: milestone, milestone_type: type, start_pct: start, end_pct: end };
  });
  const criteria = list<TemplateCriterion>(input.criteria, 200, 'criteria').map((c) => {
    if (!gates.includes(String(c.gate_code)) || !CATEGORIES.includes(String(c.category))) throw bad('category');
    return { gate_code: String(c.gate_code), text: text(c.text, 500, 'text'), category: String(c.category), mandatory: Boolean(c.mandatory) };
  });
  const workstreams = list<TemplateWorkstream>(input.workstreams, 100, 'workstream_id').map((w) => {
    if (!KINDS.includes(String(w.kind))) throw bad('kind');
    return { name: text(w.name, 120, 'workstream_id'), kind: String(w.kind) };
  });
  if (new Set(workstreams.map((w) => w.name.toLowerCase())).size !== workstreams.length) throw new ValidationError('error.workstreamTwice');
  const chosen: Record<string, boolean> = {};
  for (const m of modules) {
    const on = input.modules?.[m.key];
    // A module that can never be switched off stays on, whatever was sent.
    chosen[m.key] = m.can_disable ? Boolean(on) : true;
  }
  return { tasks, criteria, workstreams, modules: chosen };
}

/** Saves an organisation's version of a template. New projects use it; existing projects do not change. */
export async function saveTemplate(actor: Actor, orgId: string, projectType: string, input: TemplateContent): Promise<void> {
  await tx(async (db) => {
    await requirePermission(db, actor, 'org.manage_settings', { orgId });
    const key = await ownCopy(db, actor, orgId, projectType);
    const phases = (await rows<{ sort: number }>(db, 'SELECT sort FROM template_phase WHERE variant_key = $1', [key])).map((p) => p.sort);
    const gates = (await rows<{ code: string }>(db, 'SELECT code FROM template_gate WHERE variant_key = $1', [key])).map((g) => g.code);
    const modules = await rows<{ key: string; can_disable: boolean }>(db, 'SELECT key, can_disable FROM module');
    const content = clean(input, phases, gates, modules);

    // Each list is replaced as a whole, numbered in the order it was sent.
    await db.query('DELETE FROM template_task WHERE variant_key = $1', [key]);
    const taskNo = new Map<number, number>();
    for (const x of content.tasks) {
      const sort = (taskNo.get(x.phase_sort) ?? 0) + 1;
      taskNo.set(x.phase_sort, sort);
      await db.query(
        'INSERT INTO template_task (variant_key, phase_sort, sort, name, is_milestone, milestone_type, start_pct, end_pct) VALUES ($1, $2, $3, $4, $5, $6, $7, $8)',
        [key, x.phase_sort, sort, x.name, x.is_milestone, x.milestone_type, x.start_pct, x.end_pct],
      );
    }
    await db.query('DELETE FROM template_gate_criterion WHERE variant_key = $1', [key]);
    const criterionNo = new Map<string, number>();
    for (const c of content.criteria) {
      const sort = (criterionNo.get(c.gate_code) ?? 0) + 1;
      criterionNo.set(c.gate_code, sort);
      await db.query('INSERT INTO template_gate_criterion (variant_key, gate_code, sort, text, category, mandatory) VALUES ($1, $2, $3, $4, $5, $6)', [
        key, c.gate_code, sort, c.text, c.category, c.mandatory,
      ]);
    }
    await db.query('DELETE FROM template_workstream WHERE variant_key = $1', [key]);
    for (const [i, w] of content.workstreams.entries()) {
      await db.query('INSERT INTO template_workstream (variant_key, sort, name, kind) VALUES ($1, $2, $3, $4)', [key, i + 1, w.name, w.kind]);
    }
    await db.query('DELETE FROM template_module_default WHERE variant_key = $1', [key]);
    for (const [moduleKey, enabled] of Object.entries(content.modules)) {
      await db.query('INSERT INTO template_module_default (variant_key, module_key, enabled) VALUES ($1, $2, $3)', [key, moduleKey, enabled]);
    }
    await db.query('UPDATE org_template SET updated_at = now(), updated_by = $3 WHERE org_id = $1 AND project_type = $2', [orgId, projectType, actor.userId]);
    await audit(db, actor, {
      orgId, action: 'updated', entityType: 'template', entityId: projectType, label: projectType,
      details: { tasks: content.tasks.length, criteria: content.criteria.length, workstreams: content.workstreams.length },
    });
  });
}

/** Throws away an organisation's version of a template; its new projects use the built-in one again. */
export async function resetTemplate(actor: Actor, orgId: string, projectType: string): Promise<void> {
  await tx(async (db) => {
    await requirePermission(db, actor, 'org.manage_settings', { orgId });
    const own = await one<{ variant_key: string; base_key: string }>(
      db,
      'SELECT o.variant_key, v.base_key FROM org_template o JOIN template_variant v ON v.key = o.variant_key WHERE o.org_id = $1 AND o.project_type = $2',
      [orgId, projectType],
    );
    if (!own) return;
    // Projects made from the copy keep everything they have; they only need to point at a template that still exists.
    await db.query('UPDATE project SET variant_key = $2 WHERE variant_key = $1', [own.variant_key, own.base_key]);
    await db.query('DELETE FROM template_variant WHERE key = $1 AND org_id = $2', [own.variant_key, orgId]);
    await audit(db, actor, { orgId, action: 'deleted', entityType: 'template', entityId: projectType, label: projectType, details: { reset: true } });
  });
}
