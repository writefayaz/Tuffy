import { randomUUID } from 'node:crypto';
import type { Actor } from './actor';
import { audit } from './audit';
import { one, pool, rows, tx, type Db } from './db';
import { PermissionError, ValidationError } from './errors';
import { requireAccess, requirePermission } from './permissions';
import { checkDemoLimit, nextProjectCode } from './projects';

// Moving a project between installations. Export writes one JSON file; import creates a
// new project from such a file.
//
// The tables and links are read from the database's own catalogue, so a table added later
// is covered without changing this file. On import the file is untrusted: table and column
// names always come from the catalogue, never from the file; every id is replaced by a new
// one; every link must point at something in the file or it is dropped.

export const FORMAT = 'tuffy-project';
export const VERSION = 1;
export const MAX_IMPORT_BYTES = 20 * 1024 * 1024;
const MAX_ROWS = 100_000;

/** Project tables that are deliberately not moved. */
const NOT_MOVED = ['audit_log', 'agent_run', 'agent_proposal', 'project_member', 'signature_request'];
/** Tables that belong to a project through a parent table instead of a project_id column. */
const CHILDREN: Record<string, { parent: string; column: string }> = {
  gate_criterion: { parent: 'quality_gate', column: 'gate_id' },
  resource_month: { parent: 'resource', column: 'resource_id' },
};

interface Catalogue {
  /** For each movable table: its columns, in order. */
  columns: Map<string, { name: string; json: boolean; nullable: boolean }[]>;
  /** For "table.column": the table it points at. */
  links: Map<string, string>;
  /** Movable tables other than project, parents before children. */
  order: string[];
}

async function catalogue(db: Db): Promise<Catalogue> {
  const cols = await rows<{ table_name: string; column_name: string; data_type: string; is_nullable: string }>(
    db,
    `SELECT table_name, column_name, data_type, is_nullable FROM information_schema.columns
     WHERE table_schema = current_schema() ORDER BY table_name, ordinal_position`,
  );
  const fks = await rows<{ table_name: string; column_name: string; ref_table: string }>(
    db,
    `SELECT tc.table_name, kcu.column_name, ccu.table_name AS ref_table
     FROM information_schema.table_constraints tc
     JOIN information_schema.key_column_usage kcu ON kcu.constraint_name = tc.constraint_name AND kcu.table_schema = tc.table_schema
     JOIN information_schema.constraint_column_usage ccu ON ccu.constraint_name = tc.constraint_name AND ccu.table_schema = tc.table_schema
     WHERE tc.constraint_type = 'FOREIGN KEY' AND tc.table_schema = current_schema()`,
  );
  const all = new Map<string, { name: string; json: boolean; nullable: boolean }[]>();
  for (const c of cols) all.set(c.table_name, [...(all.get(c.table_name) ?? []), { name: c.column_name, json: c.data_type === 'jsonb', nullable: c.is_nullable === 'YES' }]);
  const movable = [...all.keys()].filter((t) => t !== 'project' && !NOT_MOVED.includes(t) && (CHILDREN[t] || all.get(t)!.some((c) => c.name === 'project_id')));
  const columns = new Map([['project', all.get('project')!], ...movable.map((t): [string, Catalogue['columns'] extends Map<string, infer V> ? V : never] => [t, all.get(t)!])]);
  const links = new Map(fks.filter((f) => columns.has(f.table_name)).map((f) => [`${f.table_name}.${f.column_name}`, f.ref_table]));

  // A table must be loaded after every table it cannot exist without.
  const needs = (t: string) =>
    columns.get(t)!.filter((c) => !c.nullable).map((c) => links.get(`${t}.${c.name}`)).filter((r): r is string => Boolean(r) && r !== t && r !== 'project' && movable.includes(r!));
  const order: string[] = [];
  const visit = (t: string, path: string[] = []) => {
    if (order.includes(t) || path.includes(t)) return;
    for (const parent of needs(t)) visit(parent, [...path, t]);
    order.push(t);
  };
  movable.sort().forEach((t) => visit(t));
  return { columns, links, order };
}

export interface ProjectFile {
  format: string;
  version: number;
  exportedAt: string;
  /** The short code of the organisation the project came from; record numbers start with it. */
  shortCode: string;
  /** People the records mention, so they can be matched by email on import. */
  people: Record<string, { name: string; email: string }>;
  project: Record<string, unknown>;
  tables: Record<string, Record<string, unknown>[]>;
}

/** Everything in a project as one file. Uploaded document files and the audit log are not included. */
export async function exportProject(actor: Actor, scope: { orgId: string; projectId: string }): Promise<ProjectFile> {
  const db = pool();
  // The file holds budget figures and everything else, so it needs the right to manage the project and to see its money.
  const access = await requireAccess(db, actor, scope);
  for (const p of ['project.edit', 'budget.view']) if (!access.permissions.has(p)) throw new PermissionError(p);
  const cat = await catalogue(db);
  const project = await one<Record<string, unknown>>(db, 'SELECT * FROM project WHERE id = $1 AND org_id = $2', [scope.projectId, scope.orgId]);
  if (project) {
    // An organisation's own copy of a template exists only here; the file names the built-in one it came from.
    const variant = await one<{ key: string }>(db, 'SELECT coalesce(base_key, key) AS key FROM template_variant WHERE key = $1', [project.variant_key]);
    project.variant_key = variant!.key;
  }
  const org = await one<{ short_code: string }>(db, 'SELECT short_code FROM organisation WHERE id = $1', [scope.orgId]);
  const tables: ProjectFile['tables'] = {};
  for (const table of cat.order) {
    const child = CHILDREN[table];
    let list = child
      ? await rows<Record<string, unknown>>(db, `SELECT c.* FROM ${table} c JOIN ${child.parent} p ON p.id = c.${child.column} WHERE p.project_id = $1`, [scope.projectId])
      : await rows<Record<string, unknown>>(db, `SELECT * FROM ${table} WHERE project_id = $1`, [scope.projectId]);
    // A private dashboard belongs to one person here and means nothing elsewhere.
    if (table === 'dashboard') list = list.filter((d) => d.visibility === 'main');
    if (list.length > 0) tables[table] = list;
  }
  // Collect the people the records point at.
  const userIds = new Set<string>();
  for (const [table, list] of [['project', [project!]] as const, ...Object.entries(tables)]) {
    for (const c of cat.columns.get(table)!) {
      if (cat.links.get(`${table}.${c.name}`) !== 'app_user') continue;
      for (const row of list) if (row[c.name]) userIds.add(String(row[c.name]));
    }
  }
  const people = await rows<{ id: string; name: string; email: string }>(db, 'SELECT id, name, email FROM app_user WHERE id = ANY($1::uuid[])', [[...userIds]]);
  await tx((t) => audit(t, actor, { ...scope, action: 'updated', entityType: 'project', entityId: scope.projectId, label: String(project!.name), details: { exported: true } }));
  return {
    format: FORMAT,
    version: VERSION,
    exportedAt: new Date().toISOString(),
    shortCode: org!.short_code,
    people: Object.fromEntries(people.map((p) => [p.id, { name: p.name, email: p.email }])),
    project: project!,
    tables,
  };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/** Creates a new project in an organisation from an export file. Returns the new project's id. */
export async function importProject(actor: Actor, orgId: string, input: unknown): Promise<{ projectId: string; rows: number; unmatchedPeople: string[] }> {
  const file = input as ProjectFile;
  if (!isRecord(file) || file.format !== FORMAT || !isRecord(file.project) || !isRecord(file.tables)) throw new ValidationError('error.transferNotAFile');
  if (file.version !== VERSION) throw new ValidationError('error.transferVersion');
  const total = Object.values(file.tables).reduce((n, list) => n + (Array.isArray(list) ? list.length : 0), 0);
  if (total > MAX_ROWS) throw new ValidationError('error.transferTooBig');

  try {
    return await tx(async (db) => {
      await requirePermission(db, actor, 'project.create', { orgId });
      await checkDemoLimit(db, orgId);
      const cat = await catalogue(db);
      const org = await one<{ short_code: string }>(db, 'SELECT short_code FROM organisation WHERE id = $1', [orgId]);
      const members = await rows<{ user_id: string; email: string }>(
        db,
        'SELECT m.user_id, lower(u.email) AS email FROM org_member m JOIN app_user u ON u.id = m.user_id WHERE m.org_id = $1',
        [orgId],
      );
      const byEmail = new Map(members.map((m) => [m.email, m.user_id]));
      const people = isRecord(file.people) ? file.people : {};
      const unmatched = new Set<string>();
      /** The person in this organisation with the same email as the one the file names, if any. */
      const person = (oldId: unknown): string | null => {
        const known = people[String(oldId)];
        const email = isRecord(known) && typeof known.email === 'string' ? known.email.toLowerCase() : null;
        const found = email ? (byEmail.get(email) ?? null) : null;
        if (!found && isRecord(known) && typeof known.name === 'string') unmatched.add(known.name.slice(0, 80));
        return found;
      };

      // Every record gets a new id; links are followed through this map.
      const newProjectId = randomUUID();
      const ids = new Map<string, string>([[String(file.project.id), newProjectId]]);
      for (const table of cat.order) {
        for (const row of Array.isArray(file.tables[table]) ? file.tables[table] : []) {
          if (isRecord(row) && typeof row.id === 'string' && UUID.test(row.id)) ids.set(`${table}:${row.id}`, randomUUID());
        }
      }
      const oldPrefix = typeof file.shortCode === 'string' && file.shortCode ? `${file.shortCode}-` : null;
      const later: { table: string; id: string; column: string; value: string }[] = [];

      /** Builds and runs the insert for one row. Returns false when the row cannot be kept. */
      const insert = async (table: string, row: Record<string, unknown>, fixed: Record<string, unknown>): Promise<boolean> => {
        const names: string[] = [];
        const values: unknown[] = [];
        const newId = typeof row.id === 'string' ? (table === 'project' ? newProjectId : ids.get(`${table}:${row.id}`)) : undefined;
        for (const c of cat.columns.get(table)!) {
          let value: unknown;
          const target = cat.links.get(`${table}.${c.name}`);
          if (c.name in fixed) value = fixed[c.name];
          else if (c.name === 'id') value = newId;
          else if (!(c.name in row) || row[c.name] === null || row[c.name] === undefined) continue;
          else if (target === 'project') value = newProjectId;
          else if (target === 'app_user') {
            value = person(row[c.name]) ?? (c.nullable ? null : actor.userId);
          } else if (target && (target === table || cat.order.includes(target))) {
            const mapped = ids.get(`${target}:${row[c.name]}`);
            if (!mapped) {
              if (!c.nullable) return false;
              continue;
            }
            if (c.nullable && newId) {
              // Filled in once every row exists, so the order of rows does not matter.
              later.push({ table, id: newId, column: c.name, value: mapped });
              continue;
            }
            value = mapped;
          } else if (c.json) value = JSON.stringify(row[c.name]);
          else if (c.name === 'record_no' && oldPrefix && typeof row.record_no === 'string' && row.record_no.startsWith(oldPrefix)) {
            value = `${org!.short_code}-${row.record_no.slice(oldPrefix.length)}`;
          } else value = row[c.name];
          names.push(c.name);
          values.push(value);
        }
        await db.query(`INSERT INTO ${table} (${names.join(', ')}) VALUES (${names.map((_, i) => `$${i + 1}`).join(', ')})`, values);
        return true;
      };

      // The project itself. Its code must be free in this organisation.
      const wanted = typeof file.project.code === 'string' ? file.project.code.toUpperCase() : '';
      const taken = !/^[A-Z0-9][A-Z0-9-]{1,19}$/.test(wanted) || (await one(db, 'SELECT 1 FROM project WHERE org_id = $1 AND upper(code) = $2', [orgId, wanted]));
      // Only a built-in template can be named; anything else falls back to the one for the project type.
      const variant = await one<{ key: string }>(
        db,
        `SELECT coalesce((SELECT key FROM template_variant WHERE key = $1 AND org_id IS NULL),
                         (SELECT variant_key FROM project_type WHERE key = $2)) AS key`,
        [String(file.project.variant_key ?? ''), String(file.project.project_type ?? '')],
      );
      if (!variant?.key) throw new ValidationError('error.projectTypeUnknown');
      await insert('project', file.project, {
        org_id: orgId,
        variant_key: variant.key,
        code: taken ? await nextProjectCode(db, orgId, org!.short_code) : wanted,
        current_phase_id: null,
        created_by: actor.userId,
        archived_at: null,
      });

      let kept = 0;
      for (const table of cat.order) {
        for (const row of Array.isArray(file.tables[table]) ? file.tables[table] : []) {
          if (!isRecord(row)) continue;
          // Files are not in the export, so an imported document starts with none.
          const fixed: Record<string, unknown> = table === 'document' ? { version: 0 } : table === 'dashboard' ? { owner_user_id: actor.userId, visibility: 'main' } : {};
          if (await insert(table, row, fixed)) kept += 1;
        }
      }
      for (const u of later) await db.query(`UPDATE ${u.table} SET ${u.column} = $2 WHERE id = $1`, [u.id, u.value]);
      const phase = ids.get(`phase:${file.project.current_phase_id}`);
      if (phase) await db.query('UPDATE project SET current_phase_id = $2 WHERE id = $1', [newProjectId, phase]);

      // The person importing runs the new project, as when creating one.
      const member = await one<{ id: string }>(db, 'INSERT INTO project_member (project_id, user_id) VALUES ($1, $2) RETURNING id', [newProjectId, actor.userId]);
      await db.query(`INSERT INTO project_member_role (project_member_id, role_key) VALUES ($1, 'project_manager')`, [member!.id]);
      await audit(db, actor, {
        orgId, projectId: newProjectId, action: 'created', entityType: 'project', entityId: newProjectId, label: String(file.project.name ?? '').slice(0, 200),
        details: { imported: true, rows: kept, from: String(file.shortCode ?? '').slice(0, 20) },
      });
      return { projectId: newProjectId, rows: kept, unmatchedPeople: [...unmatched].sort() };
    });
  } catch (err) {
    // A value the database refuses (wrong type, broken rule) means the file is damaged or was edited.
    const code = (err as { code?: string }).code;
    if (typeof code === 'string' && /^(22|23|42)/.test(code)) {
      console.error('Project import refused:', (err as Error).message);
      throw new ValidationError('error.transferDamaged');
    }
    throw err;
  }
}
