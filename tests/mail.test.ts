// Email notifications, tested with a real SMTP conversation against a small mail server
// that runs inside the test and keeps what it receives. No email leaves this machine.
import { randomUUID } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { SMTPServer } from 'smtp-server';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { migrate } from '../scripts/migrate.mjs';
import type { Actor } from '@/server/actor';
import { closePool, pool } from '@/server/db';
import { answerApproval, requestApproval } from '@/server/delivery';
import { mailSettings, setSenderForTests } from '@/server/mail';
import { digestHour, getMailPreferences, queueDigests, sendPending, sendTestMail, setMailPreferences } from '@/server/notifications';
import { createOrg } from '@/server/orgs';
import { createProject } from '@/server/projects';
import { saveRecord } from '@/server/records';

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

let smtp: SMTPServer;
const inbox: { to: string[]; raw: string }[] = [];
let owner: Actor;
let anna: Actor;
let bob: Actor;
let scope: { orgId: string; projectId: string };

const pending = async (userId: string) =>
  (await pool().query('SELECT kind, subject, body, link, attempts, sent_at FROM notification WHERE user_id = $1 AND sent_at IS NULL ORDER BY id', [userId])).rows;
/** Undoes the line folding email uses, so text can be searched. */
const readable = (raw: string) => raw.replace(/=\r?\n/g, '').replace(/=3D/g, '=');

suite('email', () => {
  beforeAll(async () => {
    await migrate(url);
    process.env.DATABASE_URL = url;
    smtp = new SMTPServer({
      authOptional: true,
      disabledCommands: ['STARTTLS'],
      onData(stream, session, done) {
        let raw = '';
        stream.on('data', (chunk) => (raw += chunk));
        stream.on('end', () => {
          inbox.push({ to: session.envelope.rcptTo.map((r) => r.address), raw });
          done();
        });
      },
    });
    await new Promise<void>((resolve) => smtp.listen(0, '127.0.0.1', resolve));
    process.env.SMTP_HOST = '127.0.0.1';
    process.env.SMTP_PORT = String((smtp.server.address() as AddressInfo).port);
    process.env.MAIL_FROM = 'Tuffy <tuffy@example.test>';
    process.env.APP_URL = 'https://tuffy.example.test/';

    const person = async (name: string): Promise<Actor> => {
      const email = `${randomUUID()}@example.test`;
      const row = await pool().query(`INSERT INTO app_user (email, name, password_hash) VALUES ($1, $2, 'x') RETURNING id`, [email, name]);
      return { userId: row.rows[0].id, name, email };
    };
    owner = await person('Olive Owner');
    const orgId = await createOrg(owner, { name: `Mail Works ${randomUUID().slice(0, 6)}` });
    anna = { ...(await person('placeholder')), name: 'Anna Lee' };
    bob = { ...(await person('placeholder')), name: 'Bob Roy' };
    for (const p of [anna, bob]) {
      await pool().query('UPDATE app_user SET name = $2 WHERE id = $1', [p.userId, p.name]);
      await pool().query(`INSERT INTO org_member (org_id, user_id, role_key) VALUES ($1, $2, 'project_manager')`, [orgId, p.userId]);
    }
    const projectId = await createProject(owner, orgId, { name: 'Mail project', projectType: 'custom', startDate: '2027-01-01', endDate: '2027-12-31' });
    scope = { orgId, projectId };
  });

  beforeEach(async () => {
    inbox.length = 0;
    setSenderForTests(null);
    await pool().query('UPDATE notification SET sent_at = now() WHERE sent_at IS NULL');
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => smtp.close(() => resolve()));
    await closePool();
  });

  it('reads its settings from the environment, and is off when any are missing', () => {
    expect(mailSettings({})).toBeNull();
    expect(mailSettings({ SMTP_HOST: 'smtp.example.com', MAIL_FROM: 'a@b.c' })).toBeNull();
    expect(mailSettings({ SMTP_HOST: 'smtp.example.com', MAIL_FROM: 'a@b.c', APP_URL: 'https://t/' })).toMatchObject({ port: 587, secure: false, appUrl: 'https://t' });
    expect(mailSettings({ SMTP_HOST: 'h', MAIL_FROM: 'a@b.c', APP_URL: 'https://t', SMTP_PORT: '465' })).toMatchObject({ port: 465, secure: true });
    expect(digestHour({})).toBe(7);
    expect(digestHour({ DIGEST_HOUR: '18' })).toBe(18);
    expect(digestHour({ DIGEST_HOUR: '99' })).toBe(7);
  });

  it('emails the person something is assigned to, over SMTP, once', async () => {
    await saveRecord(owner, scope, 'action', null, { description: 'Confirm the cutover window', assignee_user_id: anna.userId, due_date: '2027-03-01' });
    expect(await pending(anna.userId)).toHaveLength(1);
    expect(await sendPending()).toEqual({ sent: 1, failed: 0 });
    expect(inbox).toHaveLength(1);
    expect(inbox[0].to).toEqual([anna.email]);
    const text = readable(inbox[0].raw);
    expect(text).toContain('Subject: Assigned to you:');
    expect(text).toContain('Confirm the cutover window');
    expect(text).toContain('Hello Anna Lee,');
    expect(text).toContain('Olive Owner gave you this action in Mail project');
    expect(text).toContain(`https://tuffy.example.test/o/${scope.orgId}/p/${scope.projectId}/actions`);
    expect(await sendPending()).toEqual({ sent: 0, failed: 0 });
    expect(inbox).toHaveLength(1);
  });

  it('does not email people about their own changes, unchanged assignments or refused saves', async () => {
    const id = await saveRecord(anna, scope, 'action', null, { description: 'My own', assignee_user_id: anna.userId, due_date: '2027-03-01' });
    expect(await pending(anna.userId)).toHaveLength(0);
    // Edited by someone else, still assigned to Anna: nothing new to tell her.
    await saveRecord(owner, scope, 'action', id, { description: 'My own, reworded', assignee_user_id: anna.userId, due_date: '2027-03-01' });
    expect(await pending(anna.userId)).toHaveLength(0);
    // Handed to Bob: Bob is told.
    await saveRecord(owner, scope, 'action', id, { description: 'My own, reworded', assignee_user_id: bob.userId, due_date: '2027-03-01' });
    expect((await pending(bob.userId)).map((n) => n.kind)).toEqual(['assigned']);
    // A save that is refused queues nothing.
    await expect(saveRecord(owner, scope, 'action', null, { description: 'Bad date', assignee_user_id: anna.userId, due_date: 'soon' })).rejects.toThrow();
    expect(await pending(anna.userId)).toHaveLength(0);
  });

  it('emails the approver when asked, and the requester when answered', async () => {
    const id = await saveRecord(anna, scope, 'decision', null, { title: 'Use the standard credit check', description: 'No custom logic', category: 'process_design' });
    await requestApproval(anna, scope, 'decision', id, bob.userId);
    const asked = await pending(bob.userId);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ kind: 'approvalRequested', link: `/o/${scope.orgId}/p/${scope.projectId}/decisions` });
    expect(asked[0].subject).toContain('Your approval is needed');
    await answerApproval(bob, scope, 'decision', id, 'request_changes', 'Add the cost of the gap');
    const answered = await pending(anna.userId);
    expect(answered).toHaveLength(1);
    expect(answered[0].subject).toContain('Changes requested');
    expect(answered[0].body).toContain('Comment: Add the cost of the gap');
  });

  it('respects each person\'s choice, and skips disabled accounts', async () => {
    await setMailPreferences(anna, { notifications: false, digest: true });
    expect(await getMailPreferences(anna)).toEqual({ available: true, notifications: false, digest: true });
    await saveRecord(owner, scope, 'risk', null, { title: 'Quiet risk', owner_user_id: anna.userId });
    expect(await pending(anna.userId)).toHaveLength(0);
    await setMailPreferences(anna, { notifications: true, digest: true });
    await saveRecord(owner, scope, 'risk', null, { title: 'Loud risk', owner_user_id: anna.userId });
    expect(await pending(anna.userId)).toHaveLength(1);
    // Disabled after the email was queued: it is not sent.
    await pool().query('UPDATE app_user SET disabled = true WHERE id = $1', [anna.userId]);
    expect(await sendPending()).toEqual({ sent: 0, failed: 0 });
    await pool().query('UPDATE app_user SET disabled = false WHERE id = $1', [anna.userId]);
  });

  it('queues nothing when no mail server is set up', async () => {
    const host = process.env.SMTP_HOST;
    delete process.env.SMTP_HOST;
    await saveRecord(owner, scope, 'risk', null, { title: 'Unsent risk', owner_user_id: bob.userId });
    expect(await pending(bob.userId)).toHaveLength(0);
    expect((await getMailPreferences(bob)).available).toBe(false);
    await expect(sendTestMail(bob)).rejects.toMatchObject({ key: 'error.mailNotConfigured' });
    process.env.SMTP_HOST = host;
  });

  it('tries a failed email again later, and gives up after five attempts', async () => {
    await saveRecord(owner, scope, 'risk', null, { title: 'Flaky risk', owner_user_id: bob.userId });
    setSenderForTests(async () => { throw new Error('Connection refused'); });
    expect(await sendPending()).toEqual({ sent: 0, failed: 1 });
    const [row] = await pending(bob.userId);
    expect(row.attempts).toBe(1);
    // Not due again yet.
    expect(await sendPending()).toEqual({ sent: 0, failed: 0 });
    for (let i = 0; i < 4; i++) {
      await pool().query('UPDATE notification SET next_try_at = now() WHERE user_id = $1 AND sent_at IS NULL', [bob.userId]);
      await sendPending();
    }
    expect((await pending(bob.userId))[0].attempts).toBe(5);
    await pool().query('UPDATE notification SET next_try_at = now() WHERE user_id = $1 AND sent_at IS NULL', [bob.userId]);
    setSenderForTests(null);
    expect(await sendPending()).toEqual({ sent: 0, failed: 0 });
    expect(inbox).toHaveLength(0);
  });

  it('sends one digest a day to people with something waiting', async () => {
    await pool().query('UPDATE app_user SET last_digest_on = NULL WHERE id = ANY($1::uuid[])', [[owner.userId, anna.userId, bob.userId]]);
    // Other accounts in the shared test database are marked as already served, far into the future.
    await pool().query('UPDATE app_user SET last_digest_on = $1 WHERE id <> ALL($2::uuid[])', ['2099-01-01', [owner.userId, anna.userId, bob.userId]]);
    await pool().query(`UPDATE app_user SET email_digest = false WHERE id = $1`, [bob.userId]);
    await pool().query('UPDATE notification SET sent_at = now() WHERE sent_at IS NULL');
    // Anna has an overdue action; the owner has nothing; Bob has switched the digest off.
    await saveRecord(anna, scope, 'action', null, { description: 'Overdue thing', assignee_user_id: anna.userId, due_date: '2020-01-01' });
    await saveRecord(anna, scope, 'action', null, { description: 'Bob overdue', assignee_user_id: bob.userId, due_date: '2020-01-01' });
    await pool().query('UPDATE notification SET sent_at = now() WHERE sent_at IS NULL');
    expect(await queueDigests('2027-06-15')).toBe(1);
    const [digest] = await pending(anna.userId);
    expect(digest).toMatchObject({ kind: 'digest', link: `/o/${scope.orgId}/home` });
    expect(digest.body).toContain('Overdue (');
    expect(digest.body).toContain('Overdue thing');
    expect(await pending(owner.userId)).toHaveLength(0);
    expect(await pending(bob.userId)).toHaveLength(0);
    // Running again the same day sends nothing more.
    expect(await queueDigests('2027-06-15')).toBe(0);
    expect(await queueDigests('2027-06-16')).toBe(1);
    await sendPending();
    expect(readable(inbox[0].raw)).toContain('Subject: Your Tuffy summary for');
  });

  it('sends a test email on request', async () => {
    await sendTestMail(owner);
    expect(inbox).toHaveLength(1);
    expect(inbox[0].to).toEqual([owner.email]);
    setSenderForTests(async () => { throw new Error('nope'); });
    await expect(sendTestMail(owner)).rejects.toMatchObject({ key: 'error.mailFailed' });
  });
});
