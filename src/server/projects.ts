import type { PoolClient } from 'pg';
import { DEMO_PROJECT_LIMIT, demoMode } from '@/lib/demo';
import { effectiveVariant } from './templates';
import { isIsoDate, placeInSpan, spreadPhases, todayIso } from '@/lib/dates';
import { overallHealth, scheduleHealth, type HealthTask, type Rag, type ScheduleHealth } from '@/lib/health';
import type { Actor } from './actor';
import { audit, type AuditEvent } from './audit';
import { one, pool, rows, tx, type Db } from './db';
import { NotFoundError, ValidationError } from './errors';
import { ORG_WIDE_ROLES, requireAccess, requirePermission, type Access } from './permissions';

// ------------------------------------------------------------------ types

export interface Phase {
  id: string;
  name: string;
  sort: number;
  start_date: string | null;
  end_date: string | null;
}

export interface Project {
  id: string;
  org_id: string;
  name: string;
  code: string;
  description: string | null;
  platform: string;
  method: string;
  project_type: string;
  current_phase_id: string | null;
  start_date: string;
  end_date: string;
  status: string;
  scope_status: string | null;
  health_override: Rag | null;
  budget: string | null;
  currency: string;
  contingency: string | null;
  forecast_at_completion: string | null;
  baseline_set_at: Date | null;
}

export interface Task extends HealthTask {
  id: string;
  phase_id: string | null;
  name: string;
  priority: string;
  milestone_type: string | null;
  assignee_name: string | null;
  sort: number;
}

export interface ProjectInput {
  name: string;
  code?: string;
  description?: string;
  projectType: string;
  startDate: string;
  endDate: string;
  status?: string;
  scopeStatus?: string;
  healthOverride?: string;
  /** 1-based position of the phase the project is in today. Defaults to the first. */
  currentPhase?: number;
  budget?: string | number | null;
  currency?: string;
  contingency?: string | number | null;
  forecastAtCompletion?: string | number | null;
}

const STATUSES = ['planning', 'in_progress', 'on_hold', 'completed', 'cancelled', 'closed'];
const SCOPE_STATUSES = ['baselined', 'changed', 'under_review'];
const RAG = ['green', 'amber', 'red'];

const text = (v: string | undefined | null) => (v && v.trim() ? v.trim() : null);

function money(value: string | number | null | undefined, key: string): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) throw new ValidationError(key);
  return n;
}

function validateProjectFields(input: ProjectInput) {
  if (!input.name?.trim()) throw new ValidationError('error.nameRequired');
  if (!isIsoDate(input.startDate) || !isIsoDate(input.endDate)) throw new ValidationError('error.datesRequired');
  if (input.endDate <= input.startDate) throw new ValidationError('error.endBeforeStart');
  if (input.status && !STATUSES.includes(input.status)) throw new ValidationError('error.valueInvalid');
  if (input.scopeStatus && !SCOPE_STATUSES.includes(input.scopeStatus)) throw new ValidationError('error.valueInvalid');
  if (input.healthOverride && !RAG.includes(input.healthOverride)) throw new ValidationError('error.valueInvalid');
  if (input.currency && !/^[A-Z]{3}$/.test(input.currency)) throw new ValidationError('error.currencyInvalid');
}

// ------------------------------------------------------------------ wizard information

export async function getWizardInfo(actor: Actor, orgId: string) {
  await requirePermission(pool(), actor, 'project.create', { orgId });
  // An organisation's own copy of a template wins over the built-in one, and always seeds its tasks.
  const types = await rows<{
    key: string;
    seed_tasks: boolean;
    phases: string;
    gates: string;
    tasks: string;
    milestones: string;
  }>(
    pool(),
    `SELECT t.key, (t.seed_tasks OR o.variant_key IS NOT NULL) AS seed_tasks,
       (SELECT count(*) FROM template_phase p WHERE p.variant_key = coalesce(o.variant_key, t.variant_key)) AS phases,
       (SELECT count(*) FROM template_gate g WHERE g.variant_key = coalesce(o.variant_key, t.variant_key)) AS gates,
       (SELECT count(*) FROM template_task k WHERE k.variant_key = coalesce(o.variant_key, t.variant_key) AND NOT k.is_milestone) AS tasks,
       (SELECT count(*) FROM template_task k WHERE k.variant_key = coalesce(o.variant_key, t.variant_key) AND k.is_milestone) AS milestones
     FROM project_type t LEFT JOIN org_template o ON o.project_type = t.key AND o.org_id = $1 ORDER BY t.sort`,
    [orgId],
  );
  const phases = await rows<{ sort: number; name: string }>(
    pool(),
    `SELECT sort, name FROM template_phase WHERE variant_key = 'sap_activate_new_implementation' ORDER BY sort`,
  );
  const org = await one<{ short_code: string; reporting_currency: string }>(
    pool(),
    'SELECT short_code, reporting_currency FROM organisation WHERE id = $1',
    [orgId],
  );
  return {
    types: types.map((t) => ({
      key: t.key,
      phases: Number(t.phases),
      gates: Number(t.gates),
      tasks: t.seed_tasks ? Number(t.tasks) : 0,
      milestones: t.seed_tasks ? Number(t.milestones) : 0,
    })),
    phases,
    suggestedCode: await nextProjectCode(pool(), orgId, org!.short_code),
    currency: org!.reporting_currency,
  };
}

export async function nextProjectCode(db: Db, orgId: string, shortCode: string): Promise<string> {
  const row = await one<{ n: string }>(db, 'SELECT count(*) AS n FROM project WHERE org_id = $1', [orgId]);
  let n = Number(row!.n) + 1;
  for (;;) {
    const code = `${shortCode}-${String(n).padStart(3, '0')}`;
    if (!(await one(db, 'SELECT 1 FROM project WHERE org_id = $1 AND upper(code) = $2', [orgId, code]))) return code;
    n += 1;
  }
}

// ------------------------------------------------------------------ create (with seeding)

/** In demo mode an organisation holds the sample and one more project. */
export async function checkDemoLimit(db: Db, orgId: string): Promise<void> {
  if (!demoMode()) return;
  const row = await one<{ n: string }>(db, 'SELECT count(*) AS n FROM project WHERE org_id = $1', [orgId]);
  if (Number(row!.n) >= DEMO_PROJECT_LIMIT) throw new ValidationError('error.demoProjectLimit');
}

/**
 * Creates a project and seeds it from its template: phases spread over the project dates,
 * starter tasks and milestones, quality gates with criteria, workstreams and module switches.
 * Everything, including one audit entry per seeded phase, task, gate and criterion,
 * is written in a single transaction.
 */
export async function createProject(actor: Actor, orgId: string, input: ProjectInput): Promise<string> {
  validateProjectFields(input);
  const budget = money(input.budget, 'error.amountInvalid');
  const contingency = money(input.contingency, 'error.amountInvalid');
  const forecast = money(input.forecastAtCompletion, 'error.amountInvalid');

  return tx(async (db) => {
    await requirePermission(db, actor, 'project.create', { orgId });
    await checkDemoLimit(db, orgId);
    // The organisation's own version of the template, if it has changed it.
    const chosen = await effectiveVariant(db, orgId, input.projectType);
    if (!chosen) throw new ValidationError('error.projectTypeUnknown');
    const type = { variant_key: chosen.key, seed_tasks: chosen.seedTasks };
    const variant = await one<{ platform: string; method: string }>(
      db,
      'SELECT platform, method FROM template_variant WHERE key = $1',
      [type.variant_key],
    );
    const org = await one<{ short_code: string; reporting_currency: string }>(
      db,
      'SELECT short_code, reporting_currency FROM organisation WHERE id = $1',
      [orgId],
    );
    const code = (text(input.code) ?? (await nextProjectCode(db, orgId, org!.short_code))).toUpperCase();
    if (!/^[A-Z0-9][A-Z0-9-]{1,19}$/.test(code)) throw new ValidationError('error.codeInvalid');
    if (await one(db, 'SELECT 1 FROM project WHERE org_id = $1 AND upper(code) = $2', [orgId, code])) {
      throw new ValidationError('error.codeTaken');
    }

    const project = await one<{ id: string }>(
      db,
      `INSERT INTO project (org_id, name, code, description, platform, method, project_type, variant_key,
                            start_date, end_date, status, scope_status, health_override, budget, currency,
                            contingency, forecast_at_completion, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) RETURNING id`,
      [
        orgId,
        input.name.trim(),
        code,
        text(input.description),
        variant!.platform,
        variant!.method,
        input.projectType,
        type.variant_key,
        input.startDate,
        input.endDate,
        input.status ?? 'planning',
        input.scopeStatus ?? null,
        input.healthOverride && input.healthOverride !== 'green' ? input.healthOverride : null,
        budget,
        input.currency ?? org!.reporting_currency,
        contingency,
        forecast,
        actor.userId,
      ],
    );
    const projectId = project!.id;
    const events: AuditEvent[] = [
      { orgId, projectId, action: 'created', entityType: 'project', entityId: projectId, label: input.name.trim() },
    ];
    const seeded = (entityType: string, entityId: string, label: string): AuditEvent => ({
      orgId,
      projectId,
      action: 'seeded',
      entityType,
      entityId,
      label,
    });

    // Phases, spread over the project dates by template weight.
    const tplPhases = await rows<{ sort: number; name: string; weight: string }>(
      db,
      'SELECT sort, name, weight FROM template_phase WHERE variant_key = $1 ORDER BY sort',
      [type.variant_key],
    );
    const spans = spreadPhases(
      input.startDate,
      input.endDate,
      tplPhases.map((p) => Number(p.weight)),
    );
    const phaseIdBySort = new Map<number, string>();
    for (const [i, p] of tplPhases.entries()) {
      const row = await one<{ id: string }>(
        db,
        'INSERT INTO phase (project_id, name, sort, start_date, end_date) VALUES ($1, $2, $3, $4, $5) RETURNING id',
        [projectId, p.name, p.sort, spans[i].start, spans[i].end],
      );
      phaseIdBySort.set(p.sort, row!.id);
      events.push(seeded('phase', row!.id, p.name));
    }
    const currentSort = tplPhases[Math.min(Math.max((input.currentPhase ?? 1) - 1, 0), tplPhases.length - 1)].sort;
    await db.query('UPDATE project SET current_phase_id = $2 WHERE id = $1', [projectId, phaseIdBySort.get(currentSort)]);

    // Starter tasks and milestones.
    if (type.seed_tasks) {
      const tplTasks = await rows<{
        phase_sort: number;
        sort: number;
        name: string;
        is_milestone: boolean;
        milestone_type: string | null;
        start_pct: string;
        end_pct: string;
      }>(db, 'SELECT * FROM template_task WHERE variant_key = $1 ORDER BY phase_sort, sort', [type.variant_key]);
      for (const t of tplTasks) {
        const span = spans[tplPhases.findIndex((p) => p.sort === t.phase_sort)];
        const placed = placeInSpan(span, Number(t.start_pct), Number(t.end_pct));
        const row = await one<{ id: string }>(
          db,
          `INSERT INTO task (project_id, phase_id, name, start_date, end_date, is_milestone, milestone_type, sort)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
          [projectId, phaseIdBySort.get(t.phase_sort), t.name, placed.start, placed.end, t.is_milestone, t.milestone_type, t.sort],
        );
        events.push(seeded(t.is_milestone ? 'milestone' : 'task', row!.id, t.name));
      }
    }

    // Quality gates and their criteria. A gate is planned for the last day of its "from" phase.
    const tplGates = await rows<{ code: string; sort: number; name: string; from_phase_sort: number; to_phase_sort: number | null }>(
      db,
      'SELECT * FROM template_gate WHERE variant_key = $1 ORDER BY sort',
      [type.variant_key],
    );
    for (const g of tplGates) {
      const from = tplPhases.findIndex((p) => p.sort === g.from_phase_sort);
      const gate = await one<{ id: string }>(
        db,
        `INSERT INTO quality_gate (project_id, code, name, sort, from_phase_id, to_phase_id, planned_date)
         VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
        [
          projectId,
          g.code,
          g.name,
          g.sort,
          phaseIdBySort.get(g.from_phase_sort),
          g.to_phase_sort === null ? null : phaseIdBySort.get(g.to_phase_sort),
          spans[from].end,
        ],
      );
      events.push(seeded('quality_gate', gate!.id, `${g.code} ${g.name}`));
      const criteria = await rows<{ sort: number; text: string; category: string; mandatory: boolean }>(
        db,
        'SELECT sort, text, category, mandatory FROM template_gate_criterion WHERE variant_key = $1 AND gate_code = $2 ORDER BY sort',
        [type.variant_key, g.code],
      );
      for (const c of criteria) {
        const row = await one<{ id: string }>(
          db,
          'INSERT INTO gate_criterion (gate_id, sort, text, category, mandatory) VALUES ($1, $2, $3, $4, $5) RETURNING id',
          [gate!.id, c.sort, c.text, c.category, c.mandatory],
        );
        events.push(seeded('gate_criterion', row!.id, c.text));
      }
    }

    // Workstreams and module switches: one audit entry each, naming every row.
    const workstreams = await rows<{ name: string }>(
      db,
      `INSERT INTO project_workstream (project_id, name, kind, sort)
       SELECT $1, name, kind, sort FROM template_workstream WHERE variant_key = $2 ORDER BY sort
       RETURNING name`,
      [projectId, type.variant_key],
    );
    events.push({
      orgId,
      projectId,
      action: 'seeded',
      entityType: 'workstream_list',
      label: `${workstreams.length} workstreams`,
      details: { names: workstreams.map((w) => w.name) },
    });
    const modules = await rows<{ module_key: string }>(
      db,
      // A module is on or off as the project type's template says, else by its own default.
      `INSERT INTO project_module (project_id, module_key, enabled)
       SELECT $1, m.key, coalesce(d.enabled, m.default_enabled)
       FROM module m LEFT JOIN template_module_default d ON d.module_key = m.key AND d.variant_key = $2
       ORDER BY m.sort RETURNING module_key`,
      [projectId, type.variant_key],
    );
    events.push({
      orgId,
      projectId,
      action: 'seeded',
      entityType: 'module_list',
      label: `${modules.length} modules`,
      details: { modules: modules.map((m) => m.module_key) },
    });

    // The creator runs the project.
    const member = await one<{ id: string }>(
      db,
      'INSERT INTO project_member (project_id, user_id) VALUES ($1, $2) RETURNING id',
      [projectId, actor.userId],
    );
    await db.query(`INSERT INTO project_member_role (project_member_id, role_key) VALUES ($1, 'project_manager')`, [
      member!.id,
    ]);
    events.push({
      orgId,
      projectId,
      action: 'invited',
      entityType: 'project_member',
      entityId: actor.userId,
      label: actor.name,
      details: { roles: ['project_manager'] },
    });

    await audit(db, actor, events);
    return projectId;
  });
}

// ------------------------------------------------------------------ read

export interface ProjectView {
  project: Project;
  phases: Phase[];
  currentPhaseIndex: number;
  schedule: ScheduleHealth;
  health: Rag;
  access: Access;
  modules: { key: string; area: string; enabled: boolean; can_disable: boolean }[];
  /** Null when there is no budget to measure against yet. */
  budgetHealth: Rag | null;
}

export async function loadTasks(db: Db, projectId: string): Promise<Task[]> {
  return rows<Task>(
    db,
    `SELECT t.id, t.phase_id, t.name, t.status, t.priority, t.start_date, t.end_date, t.progress, t.is_milestone,
            t.milestone_type, t.sort, coalesce(u.name, t.assignee_text) AS assignee_name
     FROM task t LEFT JOIN app_user u ON u.id = t.assignee_user_id
     WHERE t.project_id = $1 ORDER BY t.start_date, t.sort`,
    [projectId],
  );
}

/** Budget figures are removed for anyone without "see the budget". */
/**
 * Budget health for the overall rating. A project with no budget to measure against, or
 * with nothing spent or planned yet, has no budget rating.
 */
async function budgetRating(db: Db, projectId: string): Promise<Rag | null> {
  const { loadForecast } = await import('./money');
  const f = await loadForecast(db, projectId);
  return f.bac > 0 && f.eac > 0 ? f.health : null;
}

function hideBudget(project: Project, access: Access): Project {
  if (access.permissions.has('budget.view')) return project;
  return { ...project, budget: null, contingency: null, forecast_at_completion: null };
}

export async function getProject(actor: Actor, orgId: string, projectId: string): Promise<ProjectView> {
  const db = pool();
  const access = await requireAccess(db, actor, { orgId, projectId });
  const project = await one<Project>(db, 'SELECT * FROM project WHERE id = $1 AND org_id = $2', [projectId, orgId]);
  if (!project) throw new NotFoundError();
  const [phases, tasks, modules] = await Promise.all([
    rows<Phase>(db, 'SELECT id, name, sort, start_date, end_date FROM phase WHERE project_id = $1 ORDER BY sort', [projectId]),
    loadTasks(db, projectId),
    rows<{ key: string; area: string; enabled: boolean; can_disable: boolean }>(
      db,
      `SELECT m.key, m.area, m.can_disable, coalesce(pm.enabled, m.default_enabled) AS enabled
       FROM module m LEFT JOIN project_module pm ON pm.module_key = m.key AND pm.project_id = $1
       ORDER BY m.sort`,
      [projectId],
    ),
  ]);
  const schedule = scheduleHealth(tasks, todayIso());
  const budget = modules.some((m) => m.key === 'budget' && m.enabled) ? await budgetRating(db, projectId) : null;
  return {
    project: hideBudget(project, access),
    phases,
    currentPhaseIndex: phases.findIndex((p) => p.id === project.current_phase_id),
    schedule,
    budgetHealth: budget,
    health: overallHealth([schedule.rating, budget], project.health_override),
    access,
    modules,
  };
}

export interface ProjectCard {
  id: string;
  name: string;
  code: string;
  status: string;
  project_type: string;
  health: Rag;
  phaseName: string | null;
  phaseIndex: number;
  phaseCount: number;
  donePct: number;
  budget: string | null;
  currency: string;
  nextMilestone: { name: string; date: string } | null;
  endDate: string;
}

/** Projects the person can open: all of them for organisation-wide roles, otherwise only their own. */
export async function listProjects(actor: Actor, orgId: string): Promise<ProjectCard[]> {
  const db = pool();
  const access = await requireAccess(db, actor, { orgId });
  const seesAll = access.roles.some((r) => ORG_WIDE_ROLES.includes(r)) || access.viewingAs !== null;
  const projects = await rows<Project>(
    db,
    `SELECT p.* FROM project p
     WHERE p.org_id = $1 AND p.archived_at IS NULL
       AND ($2 OR EXISTS (SELECT 1 FROM project_member m WHERE m.project_id = p.id AND m.user_id = $3))
     ORDER BY p.created_at DESC`,
    [orgId, seesAll, actor.userId],
  );
  const today = todayIso();
  const cards: ProjectCard[] = [];
  for (const p of projects) {
    const [phases, tasks] = await Promise.all([
      rows<Phase>(db, 'SELECT id, name, sort, start_date, end_date FROM phase WHERE project_id = $1 ORDER BY sort', [p.id]),
      loadTasks(db, p.id),
    ]);
    const schedule = scheduleHealth(tasks, today);
    const index = phases.findIndex((ph) => ph.id === p.current_phase_id);
    const next = tasks
      .filter((t) => t.is_milestone && t.status !== 'completed' && t.end_date >= today)
      .sort((a, b) => a.end_date.localeCompare(b.end_date))[0];
    cards.push({
      id: p.id,
      name: p.name,
      code: p.code,
      status: p.status,
      project_type: p.project_type,
      health: overallHealth([schedule.rating, await budgetRating(db, p.id)], p.health_override),
      phaseName: index >= 0 ? phases[index].name : null,
      phaseIndex: index,
      phaseCount: phases.length,
      donePct: schedule.donePct,
      budget: access.permissions.has('budget.view') ? p.budget : null,
      currency: p.currency,
      nextMilestone: next ? { name: next.name, date: next.end_date } : null,
      endDate: p.end_date,
    });
  }
  return cards;
}

export async function listTasks(actor: Actor, orgId: string, projectId: string): Promise<Task[]> {
  await requireAccess(pool(), actor, { orgId, projectId });
  return loadTasks(pool(), projectId);
}

export interface GateView {
  id: string;
  code: string;
  name: string;
  status: string;
  planned_date: string | null;
  decision_date: string | null;
  conditions: string | null;
  conditions_due: string | null;
  from_phase: string;
  to_phase: string | null;
  criteria: { id: string; text: string; category: string; status: string; mandatory: boolean }[];
}

export async function listGates(actor: Actor, orgId: string, projectId: string): Promise<GateView[]> {
  const db = pool();
  await requireAccess(db, actor, { orgId, projectId });
  const gates = await rows<Omit<GateView, 'criteria'>>(
    db,
    `SELECT g.id, g.code, g.name, g.status, g.planned_date, g.decision_date, g.conditions, g.conditions_due,
            f.name AS from_phase, t.name AS to_phase
     FROM quality_gate g JOIN phase f ON f.id = g.from_phase_id LEFT JOIN phase t ON t.id = g.to_phase_id
     WHERE g.project_id = $1 ORDER BY g.sort`,
    [projectId],
  );
  const criteria = await rows<GateView['criteria'][number] & { gate_id: string }>(
    db,
    `SELECT c.id, c.gate_id, c.text, c.category, c.status, c.mandatory
     FROM gate_criterion c JOIN quality_gate g ON g.id = c.gate_id
     WHERE g.project_id = $1 ORDER BY c.sort`,
    [projectId],
  );
  return gates.map((g) => ({ ...g, criteria: criteria.filter((c) => c.gate_id === g.id) }));
}

// ------------------------------------------------------------------ update

type Scoped = { orgId: string; projectId: string };

async function editing<T>(actor: Actor, scope: Scoped, fn: (db: PoolClient) => Promise<T>): Promise<T> {
  return tx(async (db) => {
    await requirePermission(db, actor, 'project.edit', scope);
    return fn(db);
  });
}

export async function updateProject(
  actor: Actor,
  scope: Scoped,
  input: Omit<ProjectInput, 'projectType' | 'currentPhase' | 'code'>,
) {
  validateProjectFields({ ...input, projectType: 'n/a' });
  await tx(async (db) => {
    const access = await requirePermission(db, actor, 'project.edit', scope);
    const before = await one<Project>(db, 'SELECT * FROM project WHERE id = $1', [scope.projectId]);
    // Money fields change only for people allowed to edit the budget.
    const mayBudget = access.permissions.has('budget.edit');
    const pick = (value: ProjectInput['budget'], current: string | null) =>
      mayBudget && value !== undefined ? money(value, 'error.amountInvalid') : current;
    await db.query(
      `UPDATE project SET name = $2, description = $3, start_date = $4, end_date = $5, status = $6,
                          scope_status = $7, health_override = $8, budget = $9, currency = $10,
                          contingency = $11, forecast_at_completion = $12
       WHERE id = $1`,
      [
        scope.projectId,
        input.name.trim(),
        text(input.description),
        input.startDate,
        input.endDate,
        input.status ?? before!.status,
        input.scopeStatus ?? null,
        input.healthOverride && input.healthOverride !== 'green' ? input.healthOverride : null,
        pick(input.budget, before!.budget),
        mayBudget && input.currency ? input.currency : before!.currency,
        pick(input.contingency, before!.contingency),
        pick(input.forecastAtCompletion, before!.forecast_at_completion),
      ],
    );
    await audit(db, actor, {
      ...scope,
      action: 'updated',
      entityType: 'project',
      entityId: scope.projectId,
      label: input.name.trim(),
    });
  });
}

// ------------------------------------------------------------------ phases

async function loadPhase(db: Db, scope: Scoped, phaseId: string): Promise<Phase> {
  const phase = await one<Phase>(db, 'SELECT id, name, sort, start_date, end_date FROM phase WHERE id = $1 AND project_id = $2', [
    phaseId,
    scope.projectId,
  ]);
  if (!phase) throw new NotFoundError();
  return phase;
}

export async function addPhase(actor: Actor, scope: Scoped, name: string) {
  if (!name?.trim()) throw new ValidationError('error.nameRequired');
  return editing(actor, scope, async (db) => {
    const row = await one<{ id: string }>(
      db,
      `INSERT INTO phase (project_id, name, sort)
       SELECT $1, $2, coalesce(max(sort), 0) + 1 FROM phase WHERE project_id = $1 RETURNING id`,
      [scope.projectId, name.trim()],
    );
    await audit(db, actor, { ...scope, action: 'created', entityType: 'phase', entityId: row!.id, label: name.trim() });
    return row!.id;
  });
}

export async function renamePhase(actor: Actor, scope: Scoped, phaseId: string, name: string) {
  if (!name?.trim()) throw new ValidationError('error.nameRequired');
  await editing(actor, scope, async (db) => {
    const phase = await loadPhase(db, scope, phaseId);
    await db.query('UPDATE phase SET name = $2 WHERE id = $1', [phaseId, name.trim()]);
    await audit(db, actor, {
      ...scope,
      action: 'updated',
      entityType: 'phase',
      entityId: phaseId,
      label: name.trim(),
      details: { from: phase.name },
    });
  });
}

export async function movePhase(actor: Actor, scope: Scoped, phaseId: string, direction: 'up' | 'down') {
  await editing(actor, scope, async (db) => {
    const phases = await rows<Phase>(db, 'SELECT id, name, sort FROM phase WHERE project_id = $1 ORDER BY sort', [
      scope.projectId,
    ]);
    const i = phases.findIndex((p) => p.id === phaseId);
    if (i < 0) throw new NotFoundError();
    const j = direction === 'up' ? i - 1 : i + 1;
    if (j < 0 || j >= phases.length) return;
    await db.query('UPDATE phase SET sort = $2 WHERE id = $1', [phases[i].id, phases[j].sort]);
    await db.query('UPDATE phase SET sort = $2 WHERE id = $1', [phases[j].id, phases[i].sort]);
    await audit(db, actor, {
      ...scope,
      action: 'updated',
      entityType: 'phase',
      entityId: phaseId,
      label: phases[i].name,
      details: { moved: direction },
    });
  });
}

/** A phase that a quality gate starts from or leads to cannot be removed. */
export async function removePhase(actor: Actor, scope: Scoped, phaseId: string) {
  await editing(actor, scope, async (db) => {
    const phase = await loadPhase(db, scope, phaseId);
    const used = await one(db, 'SELECT 1 FROM quality_gate WHERE from_phase_id = $1 OR to_phase_id = $1', [phaseId]);
    if (used) throw new ValidationError('error.phaseUsedByGate');
    await db.query('DELETE FROM phase WHERE id = $1', [phaseId]);
    await audit(db, actor, { ...scope, action: 'deleted', entityType: 'phase', entityId: phaseId, label: phase.name });
  });
}

export async function setCurrentPhase(actor: Actor, scope: Scoped, phaseId: string) {
  await editing(actor, scope, async (db) => {
    const phase = await loadPhase(db, scope, phaseId);
    await db.query('UPDATE project SET current_phase_id = $2 WHERE id = $1', [scope.projectId, phaseId]);
    await audit(db, actor, {
      ...scope,
      action: 'updated',
      entityType: 'project',
      entityId: scope.projectId,
      label: phase.name,
      details: { currentPhase: phase.name },
    });
  });
}

// ------------------------------------------------------------------ modules

/** Switching a module off hides its tab and keeps its data. Summary cannot be switched off. */
export async function setModule(actor: Actor, scope: Scoped, moduleKey: string, enabled: boolean) {
  await editing(actor, scope, async (db) => {
    const mod = await one<{ can_disable: boolean }>(db, 'SELECT can_disable FROM module WHERE key = $1', [moduleKey]);
    if (!mod) throw new NotFoundError();
    if (!mod.can_disable && !enabled) throw new ValidationError('error.moduleFixed');
    await db.query(
      `INSERT INTO project_module (project_id, module_key, enabled) VALUES ($1, $2, $3)
       ON CONFLICT (project_id, module_key) DO UPDATE SET enabled = excluded.enabled`,
      [scope.projectId, moduleKey, enabled],
    );
    await audit(db, actor, {
      ...scope,
      action: 'updated',
      entityType: 'module',
      entityId: moduleKey,
      label: moduleKey,
      details: { enabled },
    });
  });
}

// ------------------------------------------------------------------ project team

export interface ProjectMember {
  user_id: string;
  name: string;
  email: string;
  roles: string[];
}

export async function listProjectMembers(actor: Actor, scope: Scoped): Promise<ProjectMember[]> {
  await requireAccess(pool(), actor, scope);
  return rows<ProjectMember>(
    pool(),
    `SELECT u.id AS user_id, u.name, u.email,
            coalesce(array_agg(r.role_key ORDER BY ro.sort) FILTER (WHERE r.role_key IS NOT NULL), '{}') AS roles
     FROM project_member m
     JOIN app_user u ON u.id = m.user_id
     LEFT JOIN project_member_role r ON r.project_member_id = m.id
     LEFT JOIN role ro ON ro.key = r.role_key
     WHERE m.project_id = $1 GROUP BY u.id, u.name, u.email ORDER BY u.name`,
    [scope.projectId],
  );
}

/** Adds an organisation member to the project, or replaces their project roles. At least one role. */
export async function setProjectMember(actor: Actor, scope: Scoped, userId: string, roles: string[]) {
  const unique = [...new Set(roles)];
  if (unique.length === 0) throw new ValidationError('error.roleRequired');
  // Admin is an organisation role. It is not handed out per project.
  if (unique.includes('admin')) throw new ValidationError('error.roleNotForProjects');
  await editing(actor, scope, async (db) => {
    const user = await one<{ name: string }>(
      db,
      `SELECT u.name FROM org_member m JOIN app_user u ON u.id = m.user_id WHERE m.org_id = $1 AND m.user_id = $2`,
      [scope.orgId, userId],
    );
    if (!user) throw new ValidationError('error.notOrgMember');
    const known = await rows<{ key: string }>(db, 'SELECT key FROM role WHERE key = ANY($1)', [unique]);
    if (known.length !== unique.length) throw new ValidationError('error.roleUnknown');
    const member = await one<{ id: string }>(
      db,
      `INSERT INTO project_member (project_id, user_id) VALUES ($1, $2)
       ON CONFLICT (project_id, user_id) DO UPDATE SET user_id = excluded.user_id RETURNING id`,
      [scope.projectId, userId],
    );
    await db.query('DELETE FROM project_member_role WHERE project_member_id = $1', [member!.id]);
    await db.query(
      'INSERT INTO project_member_role (project_member_id, role_key) SELECT $1, unnest($2::text[])',
      [member!.id, unique],
    );
    await audit(db, actor, {
      ...scope,
      action: 'invited',
      entityType: 'project_member',
      entityId: userId,
      label: user.name,
      details: { roles: unique },
    });
  });
}

export async function removeProjectMember(actor: Actor, scope: Scoped, userId: string) {
  await editing(actor, scope, async (db) => {
    const row = await one<{ name: string }>(
      db,
      `DELETE FROM project_member m USING app_user u
       WHERE m.project_id = $1 AND m.user_id = $2 AND u.id = m.user_id RETURNING u.name`,
      [scope.projectId, userId],
    );
    if (!row) throw new NotFoundError();
    await audit(db, actor, { ...scope, action: 'revoked', entityType: 'project_member', entityId: userId, label: row.name });
  });
}

// ------------------------------------------------------------------ record numbers

/** Next human-readable record number for a project, for example TW-RISK-014. */
export async function nextRecordId(db: PoolClient, orgShortCode: string, projectId: string, recordType: string) {
  const row = await one<{ last_value: number }>(
    db,
    `INSERT INTO id_sequence (project_id, record_type, last_value) VALUES ($1, $2, 1)
     ON CONFLICT (project_id, record_type) DO UPDATE SET last_value = id_sequence.last_value + 1
     RETURNING last_value`,
    [projectId, recordType],
  );
  return `${orgShortCode}-${recordType}-${String(row!.last_value).padStart(3, '0')}`;
}
