import { demoMode } from '@/lib/demo';
import type { Actor } from './actor';
import { insertUser, normaliseEmail } from './accounts';
import { audit } from './audit';
import { one, pool, rows, tx } from './db';
import { NotFoundError, ValidationError } from './errors';
import { requireAccess, requirePermission } from './permissions';

export interface Organisation {
  id: string;
  name: string;
  short_code: string;
  status: string;
  industry: string | null;
  country: string | null;
  primary_contact: string | null;
  contact_email: string | null;
  notes: string | null;
  reporting_currency: string;
  ai_enabled: boolean;
}

export interface OrgInput {
  name: string;
  shortCode?: string;
  industry?: string;
  country?: string;
  primaryContact?: string;
  contactEmail?: string;
  notes?: string;
  reportingCurrency?: string;
}

/** "Test Works" -> "TW"; one word -> its first three letters. */
export function suggestShortCode(name: string): string {
  const words = name
    .toUpperCase()
    .replace(/[^A-Z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return '';
  if (words.length === 1) return words[0].slice(0, 3);
  return words
    .map((w) => w[0])
    .join('')
    .slice(0, 5);
}

function cleanShortCode(value: string): string {
  const code = value.trim().toUpperCase();
  if (!/^[A-Z0-9]{2,6}$/.test(code)) throw new ValidationError('error.shortCodeInvalid');
  return code;
}

const text = (v: string | undefined) => (v && v.trim() ? v.trim() : null);

export async function listOrgs(actor: Actor) {
  return rows<Organisation & { role_key: string; is_owner: boolean; project_count: string }>(
    pool(),
    `SELECT o.*, m.role_key, m.is_owner,
            (SELECT count(*) FROM project p WHERE p.org_id = o.id AND p.archived_at IS NULL) AS project_count
     FROM organisation o JOIN org_member m ON m.org_id = o.id
     WHERE m.user_id = $1 ORDER BY o.name`,
    [actor.userId],
  );
}

/** Any signed-in person may create an organisation and becomes its owner. */
export async function createOrg(actor: Actor, input: OrgInput, options: { demoSetup?: boolean } = {}): Promise<string> {
  if (!input.name?.trim()) throw new ValidationError('error.nameRequired');
  const shortCode = cleanShortCode(input.shortCode?.trim() || suggestShortCode(input.name));
  return tx(async (db) => {
    // In demo mode a person works in the one organisation that was set up for them.
    if (demoMode() && !options.demoSetup) throw new ValidationError('error.demoOneOrg');
    const taken = await one(db, 'SELECT 1 FROM organisation WHERE upper(short_code) = $1', [shortCode]);
    if (taken) throw new ValidationError('error.shortCodeTaken');
    const org = await one<{ id: string }>(
      db,
      `INSERT INTO organisation (name, short_code, industry, country, primary_contact, contact_email, notes,
                                 reporting_currency, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id`,
      [
        input.name.trim(),
        shortCode,
        text(input.industry),
        text(input.country),
        text(input.primaryContact),
        text(input.contactEmail),
        text(input.notes),
        text(input.reportingCurrency) ?? 'USD',
        actor.userId,
      ],
    );
    await db.query(`INSERT INTO org_member (org_id, user_id, role_key, is_owner) VALUES ($1, $2, 'admin', true)`, [
      org!.id,
      actor.userId,
    ]);
    await audit(db, actor, {
      orgId: org!.id,
      action: 'created',
      entityType: 'organisation',
      entityId: org!.id,
      label: input.name.trim(),
    });
    return org!.id;
  });
}

export async function getOrg(actor: Actor, orgId: string) {
  const access = await requireAccess(pool(), actor, { orgId });
  const org = await one<Organisation>(pool(), 'SELECT * FROM organisation WHERE id = $1', [orgId]);
  if (!org) throw new NotFoundError();
  return { org, access };
}

export async function updateOrg(actor: Actor, orgId: string, input: OrgInput & { aiEnabled?: boolean }) {
  if (!input.name?.trim()) throw new ValidationError('error.nameRequired');
  await tx(async (db) => {
    await requirePermission(db, actor, 'org.manage_settings', { orgId });
    await db.query(
      `UPDATE organisation SET name = $2, industry = $3, country = $4, primary_contact = $5, contact_email = $6,
                               notes = $7, reporting_currency = $8, ai_enabled = $9
       WHERE id = $1`,
      [
        orgId,
        input.name.trim(),
        text(input.industry),
        text(input.country),
        text(input.primaryContact),
        text(input.contactEmail),
        text(input.notes),
        text(input.reportingCurrency) ?? 'USD',
        Boolean(input.aiEnabled),
      ],
    );
    await audit(db, actor, {
      orgId,
      action: 'updated',
      entityType: 'organisation',
      entityId: orgId,
      label: input.name.trim(),
    });
  });
}

// ------------------------------------------------------------------ team

export interface OrgMember {
  user_id: string;
  name: string;
  email: string;
  role_key: string;
  is_owner: boolean;
  disabled: boolean;
}

export async function listMembers(actor: Actor, orgId: string): Promise<OrgMember[]> {
  await requireAccess(pool(), actor, { orgId });
  return rows<OrgMember>(
    pool(),
    `SELECT u.id AS user_id, u.name, u.email, m.role_key, m.is_owner, u.disabled
     FROM org_member m JOIN app_user u ON u.id = m.user_id
     WHERE m.org_id = $1 ORDER BY m.is_owner DESC, u.name`,
    [orgId],
  );
}

async function assertRole(db: Parameters<typeof one>[0], role: string) {
  if (!(await one(db, 'SELECT 1 FROM role WHERE key = $1', [role]))) throw new ValidationError('error.roleUnknown');
}

/**
 * Adds a person to the organisation. If nobody has that email yet, an account is created
 * with the password given, which the admin passes on (there is no email sending yet).
 */
export async function addMember(
  actor: Actor,
  orgId: string,
  input: { name: string; email: string; role: string; password?: string },
): Promise<string> {
  return tx(async (db) => {
    await requirePermission(db, actor, 'org.manage_team', { orgId });
    await assertRole(db, input.role);
    const email = normaliseEmail(input.email ?? '');
    const existing = await one<{ id: string; name: string }>(db, 'SELECT id, name FROM app_user WHERE lower(email) = $1', [
      email,
    ]);
    const userId = existing?.id ?? (await insertUser(db, { name: input.name, email, password: input.password ?? '' }));
    const already = await one(db, 'SELECT 1 FROM org_member WHERE org_id = $1 AND user_id = $2', [orgId, userId]);
    if (already) throw new ValidationError('error.alreadyMember');
    await db.query('INSERT INTO org_member (org_id, user_id, role_key) VALUES ($1, $2, $3)', [orgId, userId, input.role]);
    await audit(db, actor, {
      orgId,
      action: 'invited',
      entityType: 'member',
      entityId: userId,
      label: existing?.name ?? input.name.trim(),
      details: { role: input.role },
    });
    return userId;
  });
}

export async function changeMemberRole(actor: Actor, orgId: string, userId: string, role: string) {
  await tx(async (db) => {
    await requirePermission(db, actor, 'org.manage_team', { orgId });
    await assertRole(db, role);
    const member = await one<{ is_owner: boolean; role_key: string; name: string }>(
      db,
      `SELECT m.is_owner, m.role_key, u.name FROM org_member m JOIN app_user u ON u.id = m.user_id
       WHERE m.org_id = $1 AND m.user_id = $2`,
      [orgId, userId],
    );
    if (!member) throw new NotFoundError();
    if (member.is_owner) throw new ValidationError('error.ownerFixed');
    await db.query('UPDATE org_member SET role_key = $3 WHERE org_id = $1 AND user_id = $2', [orgId, userId, role]);
    await audit(db, actor, {
      orgId,
      action: 'updated',
      entityType: 'member',
      entityId: userId,
      label: member.name,
      details: { from: member.role_key, to: role },
    });
  });
}

export async function removeMember(actor: Actor, orgId: string, userId: string) {
  await tx(async (db) => {
    await requirePermission(db, actor, 'org.manage_team', { orgId });
    const member = await one<{ is_owner: boolean; name: string }>(
      db,
      `SELECT m.is_owner, u.name FROM org_member m JOIN app_user u ON u.id = m.user_id
       WHERE m.org_id = $1 AND m.user_id = $2`,
      [orgId, userId],
    );
    if (!member) throw new NotFoundError();
    if (member.is_owner) throw new ValidationError('error.ownerFixed');
    await db.query(
      `DELETE FROM project_member WHERE user_id = $2 AND project_id IN (SELECT id FROM project WHERE org_id = $1)`,
      [orgId, userId],
    );
    await db.query('DELETE FROM org_member WHERE org_id = $1 AND user_id = $2', [orgId, userId]);
    await audit(db, actor, { orgId, action: 'revoked', entityType: 'member', entityId: userId, label: member.name });
  });
}

// ------------------------------------------------------------------ permission matrix and audit log

export async function getMatrix() {
  const [roles, permissions, grants] = await Promise.all([
    rows<{ key: string; sort: number; default_landing: string }>(pool(), 'SELECT * FROM role ORDER BY sort'),
    rows<{ key: string; group_key: string; sort: number }>(pool(), 'SELECT * FROM permission ORDER BY sort'),
    rows<{ role_key: string; permission_key: string }>(pool(), 'SELECT * FROM role_permission'),
  ]);
  return { roles, permissions, grants: grants.map((g) => `${g.role_key}:${g.permission_key}`) };
}

export interface AuditRow {
  id: string;
  at: string;
  user_name: string | null;
  action: string;
  entity_type: string;
  entity_label: string | null;
  project_name: string | null;
  details: Record<string, unknown> | null;
}

export async function listAudit(
  actor: Actor,
  orgId: string,
  filter: { action?: string; entityType?: string; userId?: string; limit?: number } = {},
): Promise<AuditRow[]> {
  await requirePermission(pool(), actor, 'org.view_audit_log', { orgId });
  const where = ['a.org_id = $1'];
  const params: unknown[] = [orgId];
  if (filter.action) where.push(`a.action = $${params.push(filter.action)}`);
  if (filter.entityType) where.push(`a.entity_type = $${params.push(filter.entityType)}`);
  if (filter.userId) where.push(`a.user_id = $${params.push(filter.userId)}`);
  params.push(Math.min(filter.limit ?? 200, 1000));
  return rows<AuditRow>(
    pool(),
    `SELECT a.id::text, to_char(a.at AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI') AS at, u.name AS user_name,
            a.action, a.entity_type, a.entity_label, p.name AS project_name, a.details
     FROM audit_log a
     LEFT JOIN app_user u ON u.id = a.user_id
     LEFT JOIN project p ON p.id = a.project_id
     WHERE ${where.join(' AND ')}
     ORDER BY a.id DESC LIMIT $${params.length}`,
    params,
  );
}
