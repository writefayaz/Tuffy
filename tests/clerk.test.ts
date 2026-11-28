// Clerk login: what Tuffy does with a person Clerk has signed in. Nothing here talks to Clerk.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../scripts/migrate.mjs';
import { clerkSettings } from '@/lib/clerkSettings';
import { actorFromToken, signUp } from '@/server/accounts';
import { claimsFromClerk, signInWithClerk, type ClerkPerson } from '@/server/clerk';
import { closePool, pool } from '@/server/db';
import { ensureDemoWorkspace } from '@/server/demo';
import { createOrg, listOrgs } from '@/server/orgs';
import { createProject, listProjects } from '@/server/projects';
import { createSampleProject } from '@/server/sample';
import { exportProject, importProject } from '@/server/transfer';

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

suite('demo mode', () => {
  beforeAll(async () => {
    await migrate(url);
    process.env.DATABASE_URL = url;
  });
  afterAll(async () => {
    delete process.env.DEMO_MODE;
    await closePool();
  });
  const project = { projectType: 'new_implementation', startDate: '2028-01-01', endDate: '2028-12-31', budget: 1000, currency: 'USD' };

  it('does nothing when demo mode is off', async () => {
    delete process.env.DEMO_MODE;
    const actor = (await actorFromToken(await signInWithClerk(person())))!;
    expect(await ensureDemoWorkspace(actor)).toBeNull();
    expect(await listOrgs(actor)).toEqual([]);
  });

  it('gives a newcomer one workspace with the sample programme, once', async () => {
    process.env.DEMO_MODE = 'true';
    const actor = (await actorFromToken(await signInWithClerk(person({ firstName: 'Dana', lastName: 'Demo' }))))!;
    // Two page loads at the same moment still make one workspace.
    const [a, b] = await Promise.all([ensureDemoWorkspace(actor), ensureDemoWorkspace(actor)]);
    expect(a).toBeTruthy();
    expect(b).toBe(a);
    const orgs = await listOrgs(actor);
    expect(orgs).toHaveLength(1);
    expect(orgs[0].name).toBe("Dana's workspace");
    const projects = await listProjects(actor, a!);
    expect(projects.map((p) => p.name)).toEqual([expect.stringContaining('(sample)')]);
    // Coming back later changes nothing.
    expect(await ensureDemoWorkspace(actor)).toBeNull();
    expect(await listOrgs(actor)).toHaveLength(1);

    // One project of their own, and no more by any route.
    const own = await createProject(actor, a!, { ...project, name: 'My own project' });
    await expect(createProject(actor, a!, { ...project, name: 'One too many' })).rejects.toMatchObject({ key: 'error.demoProjectLimit' });
    await expect(createSampleProject(actor, a!)).rejects.toMatchObject({ key: 'error.demoProjectLimit' });
    const file = await exportProject(actor, { orgId: a!, projectId: own });
    await expect(importProject(actor, a!, JSON.parse(JSON.stringify(file)))).rejects.toMatchObject({ key: 'error.demoProjectLimit' });
    expect(await listProjects(actor, a!)).toHaveLength(2);
    // And no second organisation.
    await expect(createOrg(actor, { name: 'Another one' })).rejects.toMatchObject({ key: 'error.demoOneOrg' });
  });

  it('keeps each visitor in their own workspace', async () => {
    process.env.DEMO_MODE = 'true';
    const one = (await actorFromToken(await signInWithClerk(person())))!;
    const two = (await actorFromToken(await signInWithClerk(person())))!;
    const first = (await ensureDemoWorkspace(one))!;
    const second = (await ensureDemoWorkspace(two))!;
    expect(second).not.toBe(first);
    await expect(listProjects(two, first)).rejects.toBeTruthy();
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
