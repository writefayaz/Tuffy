import { createHash, randomBytes } from 'node:crypto';
import type { Actor } from './actor';
import { audit } from './audit';
import { one, pool, tx, type Db } from './db';
import { AppError, ValidationError } from './errors';
import { hashPassword, MIN_PASSWORD_LENGTH, verifyPassword } from './passwords';

const SESSION_DAYS = 14;

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

export function normaliseEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function validateNewUser(input: { name: string; email: string; password: string }) {
  if (!input.name?.trim()) throw new ValidationError('error.nameRequired');
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(input.email ?? '')) throw new ValidationError('error.emailInvalid');
  if ((input.password ?? '').length < MIN_PASSWORD_LENGTH) {
    throw new ValidationError('error.passwordTooShort', { n: MIN_PASSWORD_LENGTH });
  }
}

export async function insertUser(db: Db, input: { name: string; email: string; password: string }) {
  validateNewUser(input);
  const email = normaliseEmail(input.email);
  const existing = await one(db, 'SELECT 1 FROM app_user WHERE lower(email) = $1', [email]);
  if (existing) throw new ValidationError('error.emailTaken');
  const row = await one<{ id: string }>(
    db,
    'INSERT INTO app_user (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id',
    [email, input.name.trim(), await hashPassword(input.password)],
  );
  return row!.id;
}

export async function userCount(): Promise<number> {
  const row = await one<{ n: string }>(pool(), 'SELECT count(*) AS n FROM app_user');
  return Number(row!.n);
}

/** Anyone may create the first account. After that it needs ALLOW_SIGNUP=true. */
export async function signUpAllowed(): Promise<boolean> {
  return process.env.ALLOW_SIGNUP === 'true' || (await userCount()) === 0;
}

export async function signUp(input: { name: string; email: string; password: string }): Promise<string> {
  if (!(await signUpAllowed())) throw new AppError('error.signUpClosed', 403);
  return tx(async (db) => {
    const userId = await insertUser(db, input);
    await audit(db, { userId }, { orgId: null, action: 'created', entityType: 'user', entityId: userId, label: input.name.trim() });
    return createSession(db, userId);
  });
}

export async function createSession(db: Db, userId: string): Promise<string> {
  const token = randomBytes(32).toString('base64url');
  await db.query(
    `INSERT INTO session (token_hash, user_id, expires_at) VALUES ($1, $2, now() + make_interval(days => $3))`,
    [hashToken(token), userId, SESSION_DAYS],
  );
  return token;
}

/** After this many failed sign-ins for one email inside the window, further tries are refused. */
export const SIGN_IN_MAX_FAILURES = 5;
export const SIGN_IN_WINDOW_MINUTES = 15;

/**
 * Returns a session token, or throws the same error for a wrong email and a wrong password.
 * Failures are counted per email, for unknown emails too, so neither the error nor the
 * lock tells anyone whether an account exists.
 */
export async function signIn(email: string, password: string): Promise<string> {
  const address = normaliseEmail(email ?? '').slice(0, 320);
  const recent = await one<{ n: string }>(
    pool(),
    `SELECT count(*) AS n FROM sign_in_attempt WHERE email = $1 AND attempted_at > now() - make_interval(mins => $2)`,
    [address, SIGN_IN_WINDOW_MINUTES],
  );
  if (Number(recent?.n ?? 0) >= SIGN_IN_MAX_FAILURES) {
    throw new AppError('error.signInLocked', 429, { n: SIGN_IN_WINDOW_MINUTES });
  }
  const user = await one<{ id: string; password_hash: string; disabled: boolean }>(
    pool(),
    'SELECT id, password_hash, disabled FROM app_user WHERE lower(email) = $1',
    [address],
  );
  const ok = user ? await verifyPassword(password ?? '', user.password_hash) : false;
  if (!user || !ok || user.disabled) {
    await pool().query(`DELETE FROM sign_in_attempt WHERE attempted_at < now() - interval '1 day'`);
    await pool().query('INSERT INTO sign_in_attempt (email) VALUES ($1)', [address]);
    throw new AppError('error.signInFailed', 401);
  }
  return tx(async (db) => {
    await db.query('DELETE FROM sign_in_attempt WHERE email = $1', [address]);
    await db.query('DELETE FROM session WHERE expires_at < now()');
    await audit(db, { userId: user.id }, { orgId: null, action: 'login', entityType: 'user', entityId: user.id });
    return createSession(db, user.id);
  });
}

export async function signOut(token: string): Promise<void> {
  await pool().query('DELETE FROM session WHERE token_hash = $1', [hashToken(token)]);
}

export async function actorFromToken(token: string | undefined): Promise<Actor | null> {
  if (!token) return null;
  const row = await one<{
    id: string;
    name: string;
    email: string;
    view_as_role: string | null;
    view_as_org: string | null;
  }>(
    pool(),
    `SELECT u.id, u.name, u.email, s.view_as_role, s.view_as_org
     FROM session s JOIN app_user u ON u.id = s.user_id
     WHERE s.token_hash = $1 AND s.expires_at > now() AND NOT u.disabled`,
    [hashToken(token)],
  );
  if (!row) return null;
  return {
    userId: row.id,
    name: row.name,
    email: row.email,
    viewAs: row.view_as_role && row.view_as_org ? { orgId: row.view_as_org, role: row.view_as_role } : undefined,
  };
}

/** Stores the "view as role" choice on the session. Only real admins of the organisation may use it. */
export async function setViewAs(token: string, actor: Actor, orgId: string, role: string | null): Promise<void> {
  const member = await one<{ role_key: string; is_owner: boolean }>(
    pool(),
    'SELECT role_key, is_owner FROM org_member WHERE org_id = $1 AND user_id = $2',
    [orgId, actor.userId],
  );
  if (!member || !(member.is_owner || member.role_key === 'admin')) throw new AppError('error.forbidden', 403);
  if (role) {
    const exists = await one(pool(), 'SELECT 1 FROM role WHERE key = $1', [role]);
    if (!exists) throw new ValidationError('error.roleUnknown');
  }
  const clear = !role || role === 'admin';
  await pool().query('UPDATE session SET view_as_role = $2, view_as_org = $3 WHERE token_hash = $1', [
    hashToken(token),
    clear ? null : role,
    clear ? null : orgId,
  ]);
}
