import type { Actor } from './actor';
import { one, rows, type Db } from './db';
import { NotFoundError, PermissionError } from './errors';

/** Organisation roles that reach every project of the organisation without being added to it. */
export const ORG_WIDE_ROLES = ['admin', 'project_manager', 'executive_sponsor'];

export interface Scope {
  orgId: string;
  projectId?: string;
}

export interface Access {
  /** Roles the person really holds in this scope. */
  realRoles: string[];
  /** Roles in force right now. Differs from realRoles only while "view as role" is on. */
  roles: string[];
  permissions: Set<string>;
  isAdmin: boolean;
  viewingAs: string | null;
}

/**
 * Pure rule for which roles apply. Kept free of database calls so it can be unit tested.
 * - The organisation owner and organisation admins are Admin everywhere.
 * - Inside a project, the project roles win over the organisation role.
 * - Without project roles, only an organisation-wide role reaches the project.
 */
export function resolveRoles(input: {
  orgRole: string | null;
  isOwner: boolean;
  projectRoles: string[] | null;
  inProject: boolean;
  viewAs: string | null;
}): { real: string[]; effective: string[] } {
  let real: string[] = [];
  const orgRole = input.isOwner ? 'admin' : input.orgRole;
  if (orgRole === 'admin') real = ['admin'];
  else if (orgRole && input.inProject) {
    if (input.projectRoles && input.projectRoles.length > 0) real = [...input.projectRoles].sort();
    else if (ORG_WIDE_ROLES.includes(orgRole)) real = [orgRole];
  } else if (orgRole) real = [orgRole];

  const effective = input.viewAs && real.includes('admin') ? [input.viewAs] : real;
  return { real, effective };
}

export async function getAccess(db: Db, actor: Actor, scope: Scope): Promise<Access> {
  const member = await one<{ role_key: string; is_owner: boolean }>(
    db,
    'SELECT role_key, is_owner FROM org_member WHERE org_id = $1 AND user_id = $2',
    [scope.orgId, actor.userId],
  );
  let projectRoles: string[] | null = null;
  if (member && scope.projectId) {
    const project = await one<{ id: string }>(db, 'SELECT id FROM project WHERE id = $1 AND org_id = $2', [
      scope.projectId,
      scope.orgId,
    ]);
    if (!project) throw new NotFoundError();
    projectRoles = (
      await rows<{ role_key: string }>(
        db,
        `SELECT r.role_key FROM project_member m
         JOIN project_member_role r ON r.project_member_id = m.id
         WHERE m.project_id = $1 AND m.user_id = $2`,
        [scope.projectId, actor.userId],
      )
    ).map((r) => r.role_key);
  }
  const viewAs = actor.viewAs && actor.viewAs.orgId === scope.orgId ? actor.viewAs.role : null;
  const { real, effective } = resolveRoles({
    orgRole: member?.role_key ?? null,
    isOwner: member?.is_owner ?? false,
    projectRoles,
    inProject: Boolean(scope.projectId),
    viewAs,
  });
  const granted =
    effective.length === 0
      ? []
      : await rows<{ permission_key: string }>(
          db,
          'SELECT DISTINCT permission_key FROM role_permission WHERE role_key = ANY($1)',
          [effective],
        );
  return {
    realRoles: real,
    roles: effective,
    permissions: new Set(granted.map((g) => g.permission_key)),
    isAdmin: real.includes('admin'),
    viewingAs: effective !== real && viewAs ? viewAs : null,
  };
}

/** Reading needs no permission, only a role in the scope. Outsiders get "not found". */
export async function requireAccess(db: Db, actor: Actor, scope: Scope): Promise<Access> {
  const access = await getAccess(db, actor, scope);
  if (access.roles.length === 0) throw new NotFoundError();
  return access;
}

export async function can(db: Db, actor: Actor, permission: string, scope: Scope): Promise<boolean> {
  return (await getAccess(db, actor, scope)).permissions.has(permission);
}

/** The single gate every write goes through. */
export async function requirePermission(db: Db, actor: Actor, permission: string, scope: Scope): Promise<Access> {
  const access = await requireAccess(db, actor, scope);
  if (!access.permissions.has(permission)) throw new PermissionError(permission);
  return access;
}
