import { t } from '@/i18n';
import { norm } from '@/lib/planImport';
import { REGISTERS } from '@/lib/registers';
import { wouldLoop } from '@/lib/rules';
import { MAX_SHEET_ROWS } from '@/lib/sheetImport';
import type { Actor } from './actor';
import { rows, tx, type Db } from './db';
import { AppError, PermissionError, ValidationError } from './errors';
import { requireAccess } from './permissions';
import { applyRules, checkValues, insertRecord, type RefCheck, type Scope, type Values } from './records';

// Imports of test cases and cutover activities. Both are all or nothing: every row passes
// the same checks as a record saved from the form, and one refused row stops the import.

interface ImportInput {
  rows: Values[];
  /** The file name, kept in the audit log. */
  source: string;
}

function checkSize(input: ImportInput): string {
  if (!Array.isArray(input.rows) || input.rows.length === 0) throw new ValidationError('error.importEmpty');
  if (input.rows.length > MAX_SHEET_ROWS) throw new ValidationError('error.importTooMany', { n: MAX_SHEET_ROWS });
  return String(input.source ?? '').slice(0, 120);
}

/** What a row may point at, loaded once instead of asking the database for every row. */
async function knownRefs(db: Db, scope: Scope): Promise<RefCheck> {
  const ids = async (sql: string, id: string) => new Set((await rows<{ id: string }>(db, sql, [id])).map((r) => r.id));
  const known: Record<string, Set<string>> = {
    user: await ids('SELECT user_id AS id FROM org_member WHERE org_id = $1', scope.orgId),
    workstream: await ids('SELECT id FROM project_workstream WHERE project_id = $1', scope.projectId),
    build: await ids('SELECT id FROM build_object WHERE project_id = $1', scope.projectId),
    scenario: await ids('SELECT id FROM test_scenario WHERE project_id = $1', scope.projectId),
    activity: await ids('SELECT id FROM cutover_activity WHERE project_id = $1', scope.projectId),
  };
  return (type, id) => known[type]?.has(id) ?? false;
}

/** Runs one row's checks and turns a refusal into a message that names the row. */
async function rowChecked<T>(index: number, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (!(err instanceof AppError) || err instanceof PermissionError) throw err;
    throw new ValidationError('error.importRow', { n: index + 1, reason: t(err.key, err.vars) });
  }
}

/**
 * Adds test cases. A row names its cycle and scenario; a scenario that does not exist yet
 * in that cycle is created. A case title may appear only once in a scenario.
 */
export async function importTestCases(actor: Actor, scope: Scope, input: ImportInput): Promise<{ created: number; scenarios: number }> {
  const source = checkSize(input);
  return tx(async (db) => {
    const access = await requireAccess(db, actor, scope);
    if (!access.permissions.has('test.create')) throw new PermissionError('test.create');
    const refExists = await knownRefs(db, scope);
    const scenarios = new Map(
      (await rows<{ id: string; cycle: string; title: string }>(db, 'SELECT id, cycle, title FROM test_scenario WHERE project_id = $1', [scope.projectId])).map((s) => [`${s.cycle}|${norm(s.title)}`, s.id]),
    );
    const taken = new Set(
      (await rows<{ scenario_id: string; title: string }>(db, 'SELECT scenario_id, title FROM test_case WHERE project_id = $1', [scope.projectId])).map((c) => `${c.scenario_id}|${norm(c.title)}`),
    );
    let made = 0;
    for (const [i, row] of input.rows.entries()) {
      await rowChecked(i, async () => {
        const key = `${row?.cycle}|${norm(String(row?.scenario ?? ''))}`;
        let scenarioId = scenarios.get(key);
        if (!scenarioId) {
          const values = await checkValues(REGISTERS.scenario, { title: row?.scenario, cycle: row?.cycle, business_process: row?.business_process, workstream_id: row?.workstream_id }, null, refExists);
          scenarioId = (await insertRecord(db, actor, scope, REGISTERS.scenario, values, { import: source })).id;
          scenarios.set(key, scenarioId);
          made += 1;
        }
        const duplicate = `${scenarioId}|${norm(String(row?.title ?? ''))}`;
        if (taken.has(duplicate)) throw new ValidationError('error.caseDuplicate');
        taken.add(duplicate);
        // The scenario was found or made a moment ago, so it is known even if it is new.
        const values = await checkValues(REGISTERS.test_case, { ...row, scenario_id: scenarioId }, null, (type, id) => (type === 'scenario' ? id === scenarioId : refExists(type, id)));
        await applyRules({ db, actor, scope, access, before: null, values }, 'test_case');
        await insertRecord(db, actor, scope, REGISTERS.test_case, values, { import: source });
      });
    }
    return { created: input.rows.length, scenarios: made };
  });
}

/**
 * Adds cutover activities to the runbook. A row may name its predecessor by sequence
 * number, either another row of the file or an activity already in the runbook.
 */
export async function importCutover(actor: Actor, scope: Scope, input: ImportInput): Promise<{ created: number }> {
  const source = checkSize(input);
  return tx(async (db) => {
    const access = await requireAccess(db, actor, scope);
    if (!access.permissions.has('cutover.edit')) throw new PermissionError('cutover.edit');
    const refExists = await knownRefs(db, scope);
    const existing = await rows<{ id: string; sequence: number; predecessor_id: string | null }>(db, 'SELECT id, sequence, predecessor_id FROM cutover_activity WHERE project_id = $1', [scope.projectId]);
    const bySequence = new Map(existing.map((a) => [a.sequence, a.id]));
    const inFile = new Set<number>();
    const inserted: { id: string; sequence: number; predecessor: number | null }[] = [];

    for (const [i, row] of input.rows.entries()) {
      await rowChecked(i, async () => {
        const values = await checkValues(REGISTERS.cutover, { ...row, predecessor_id: null }, null, refExists);
        await applyRules({ db, actor, scope, access, before: null, values }, 'cutover');
        const sequence = Number(values.sequence);
        if (inFile.has(sequence)) throw new ValidationError('error.sequenceDuplicate');
        inFile.add(sequence);
        const predecessor = row?.predecessor_sequence === null || row?.predecessor_sequence === undefined || row?.predecessor_sequence === '' ? null : Number(row.predecessor_sequence);
        if (predecessor !== null && (!Number.isInteger(predecessor) || predecessor === sequence)) throw new ValidationError('error.predecessorUnknown');
        const made = await insertRecord(db, actor, scope, REGISTERS.cutover, values, { import: source });
        inserted.push({ id: made.id, sequence, predecessor });
      });
    }
    // Now that every row exists, link each one to its predecessor. A row of the file wins over an older activity with the same number.
    for (const a of inserted) bySequence.set(a.sequence, a.id);
    const links = existing.filter((a) => a.predecessor_id).map((a) => ({ predecessor_id: a.predecessor_id!, successor_id: a.id }));
    for (const [i, a] of inserted.entries()) {
      if (a.predecessor === null) continue;
      const target = bySequence.get(a.predecessor);
      await rowChecked(i, async () => {
        if (!target) throw new ValidationError('error.predecessorUnknown');
        if (wouldLoop(links, target, a.id)) throw new ValidationError('error.dependencyLoop');
        links.push({ predecessor_id: target, successor_id: a.id });
        await db.query('UPDATE cutover_activity SET predecessor_id = $2 WHERE id = $1', [a.id, target]);
      });
    }
    return { created: inserted.length };
  });
}
