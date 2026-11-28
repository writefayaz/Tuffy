// Clerk login: what Tuffy does with a person Clerk has signed in. Nothing here talks to Clerk.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../scripts/migrate.mjs';
import { clerkSettings } from '@/lib/clerkSettings';
import { actorFromToken, signUp } from '@/server/accounts';
import { claimsFromClerk, signInWithClerk, type ClerkPerson } from '@/server/clerk';
import { closePool, pool } from '@/server/db';

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

const mail = () => `clerk-${randomUUID().slice(0, 8)}@example.test`;
const person = (over: Partial<ClerkPerson> & { email?: string | null; verified?: boolean } = {}): ClerkPerson => ({
  id: over.id ?? `user_${randomUUID().replace(/-/g, '')}`,
  firstName: 'firstName' in over ? over.firstName! : 'Cleo',
  lastName: 'lastName' in over ? over.lastName! : 'Clerk',
  primaryEmailAddress:
    over.email === null ? null : { emailAddress: over.email ?? mail(), verification: { status: over.verified === false ? 'unverified' : 'verified' } },
});

describe('Clerk settings', () => {
  it('is on only when both keys are set', () => {
    expect(clerkSettings({})).toBeNull();
    expect(clerkSettings({ CLERK_PUBLISHABLE_KEY: 'pk_test_x' })).toBeNull();
    expect(clerkSettings({ CLERK_SECRET_KEY: 'sk_test_x' })).toBeNull();
    expect(clerkSettings({ CLERK_PUBLISHABLE_KEY: ' pk_test_x ', CLERK_SECRET_KEY: 'sk_test_x' })).toEqual({ publishableKey: 'pk_test_x', secretKey: 'sk_test_x' });
    // The name Clerk's own tools write is accepted too.
    expect(clerkSettings({ NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: 'pk_test_y', CLERK_SECRET_KEY: 'sk_test_x' })?.publishableKey).toBe('pk_test_y');
  });

  it('reads a Clerk user into the claims the sign-in code understands', () => {
    expect(claimsFromClerk(person({ id: 'user_1', email: 'Cleo@Example.TEST' }))).toEqual({
      issuer: 'clerk', subject: 'user_1', email: 'cleo@example.test', emailVerified: true, name: 'Cleo Clerk',
    });
    expect(claimsFromClerk(person({ firstName: null, lastName: null, verified: false }))).toMatchObject({ name: null, emailVerified: false });
    expect(claimsFromClerk(person({ email: null }))).toMatchObject({ email: null, emailVerified: false });
  });
});

suite('Clerk sign-in', () => {
  beforeAll(async () => {
    await migrate(url);
    process.env.DATABASE_URL = url;
  });
  afterAll(async () => {
    await closePool();
  });

  it('makes an account the first time and returns to it afterwards', async () => {
    const email = mail();
    const who = person({ email });
    const first = (await actorFromToken(await signInWithClerk(who)))!;
    expect(first).toMatchObject({ name: 'Cleo Clerk', email });
    // The same Clerk user gets the same account, even after changing their email in Clerk.
    const again = (await actorFromToken(await signInWithClerk({ ...who, primaryEmailAddress: { emailAddress: mail(), verification: { status: 'verified' } } })))!;
    expect(again.userId).toBe(first.userId);
    const log = await pool().query(`SELECT action, details FROM audit_log WHERE entity_id = $1 ORDER BY id`, [first.userId]);
    expect(log.rows.map((r) => r.action)).toEqual(['created', 'login', 'login']);
    expect(log.rows.every((r) => r.details.via === 'clerk')).toBe(true);
  });

  it('links to an existing account only through an email Clerk has checked', async () => {
    const email = mail();
    const existing = (await actorFromToken(await signUpFor(email)))!;
    await expect(signInWithClerk(person({ email, verified: false }))).rejects.toMatchObject({ key: 'error.ssoEmailUnverified' });
    expect((await actorFromToken(await signInWithClerk(person({ email }))))!.userId).toBe(existing.userId);
  });

  it('refuses a person with no email, or an unchecked one', async () => {
    await expect(signInWithClerk(person({ email: null }))).rejects.toMatchObject({ key: 'error.ssoNoEmail' });
    await expect(signInWithClerk(person({ verified: false }))).rejects.toMatchObject({ key: 'error.ssoEmailUnverified' });
  });

  it('keeps a disabled account out', async () => {
    const who = person();
    const actor = (await actorFromToken(await signInWithClerk(who)))!;
    await pool().query('UPDATE app_user SET disabled = true WHERE id = $1', [actor.userId]);
    await expect(signInWithClerk(who)).rejects.toMatchObject({ key: 'error.signInFailed' });
  });
});

async function signUpFor(email: string): Promise<string> {
  const before = process.env.ALLOW_SIGNUP;
  process.env.ALLOW_SIGNUP = 'true';
  try {
    return await signUp({ name: 'Already Here', email, password: 'correct-horse-battery' });
  } finally {
    process.env.ALLOW_SIGNUP = before;
  }
}
