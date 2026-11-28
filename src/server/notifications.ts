import { t, formatDate, type Vars } from '@/i18n';
import { todayIso } from '@/lib/dates';
import type { Actor } from './actor';
import { one, pool, rows, tx, type Db } from './db';
import { ValidationError } from './errors';
import { mailSettings, sendMail } from './mail';

// Email notifications and the daily digest.

const MAX_ATTEMPTS = 5;
const clean = (text: string) => text.replace(/[\r\n]+/g, ' ').trim();

export interface Notice {
  userId: string;
  /** Names the message in the translation file: mail.<kind>Subject and mail.<kind>Body. */
  kind: string;
  vars: Vars;
  /** A path inside the app, for example /o/<org>/p/<project>/actions */
  link: string;
}

/**
 * Queues an email for a person, inside the caller's transaction, so it is only sent if
 * the change it reports is saved. Does nothing when mail is not set up, when the person
 * has switched notifications off, or when their account is disabled.
 */
export async function notify(db: Db, notice: Notice): Promise<void> {
  if (!mailSettings()) return;
  await db.query(
    `INSERT INTO notification (user_id, kind, subject, body, link)
     SELECT id, $2, $3, $4, $5 FROM app_user WHERE id = $1 AND email_notifications AND NOT disabled`,
    [notice.userId, notice.kind, clean(t(`mail.${notice.kind}Subject`, notice.vars)).slice(0, 200), t(`mail.${notice.kind}Body`, notice.vars), notice.link],
  );
}

/**
 * Sends queued emails. Rows are locked while they are sent, so several copies of the app
 * can run this at once. A failed email is tried again later, up to five times.
 */
export async function sendPending(limit = 20): Promise<{ sent: number; failed: number }> {
  const settings = mailSettings();
  if (!settings) return { sent: 0, failed: 0 };
  return tx(async (db) => {
    const due = await rows<{ id: string; subject: string; body: string; link: string | null; email: string; name: string; attempts: number }>(
      db,
      `SELECT n.id, n.subject, n.body, n.link, u.email, u.name, n.attempts
       FROM notification n JOIN app_user u ON u.id = n.user_id
       WHERE n.sent_at IS NULL AND n.attempts < $1 AND n.next_try_at <= now() AND NOT u.disabled
       ORDER BY n.created_at LIMIT $2 FOR UPDATE OF n SKIP LOCKED`,
      [MAX_ATTEMPTS, limit],
    );
    let sent = 0;
    let failed = 0;
    for (const n of due) {
      const text = [
        t('mail.greeting', { name: n.name }),
        '',
        n.body,
        ...(n.link ? ['', `${settings.appUrl}${n.link}`] : []),
        '',
        t('mail.footer', { url: `${settings.appUrl}/` }),
      ].join('\n');
      try {
        await sendMail(settings, { to: n.email, subject: n.subject, text });
        await db.query('UPDATE notification SET sent_at = now(), last_error = NULL WHERE id = $1', [n.id]);
        sent += 1;
      } catch (err) {
        // Wait longer after each failure: 5, 10, 15, 20 minutes.
        await db.query(
          `UPDATE notification SET attempts = attempts + 1, last_error = $2, next_try_at = now() + make_interval(mins => 5 * (attempts + 1)) WHERE id = $1`,
          [n.id, String(err instanceof Error ? err.message : err).slice(0, 500)],
        );
        failed += 1;
      }
    }
    return { sent, failed };
  });
}

/** The hour of the day, on the server's clock, from which the digest goes out. */
export function digestHour(env: Record<string, string | undefined> = process.env): number {
  const hour = Number(env.DIGEST_HOUR);
  return Number.isInteger(hour) && hour >= 0 && hour <= 23 ? hour : 7;
}

/**
 * Queues today's digest for everyone who wants one and has something waiting. Each person
 * is claimed first, so they get at most one digest a day however often this runs.
 */
export async function queueDigests(today = localToday()): Promise<number> {
  if (!mailSettings()) return 0;
  const { myWork } = await import('./delivery');
  const people = await rows<{ id: string; name: string; email: string }>(
    pool(),
    `UPDATE app_user SET last_digest_on = $1
     WHERE email_digest AND NOT disabled AND (last_digest_on IS NULL OR last_digest_on < $1)
     RETURNING id, name, email`,
    [today],
  );
  let queued = 0;
  for (const person of people) {
    const actor: Actor = { userId: person.id, name: person.name, email: person.email };
    const orgs = await rows<{ org_id: string; name: string }>(
      pool(),
      'SELECT m.org_id, o.name FROM org_member m JOIN organisation o ON o.id = m.org_id WHERE m.user_id = $1 ORDER BY o.name',
      [person.id],
    );
    const lines: string[] = [];
    let firstOrg: string | null = null;
    for (const org of orgs) {
      const work = await myWork(actor, org.org_id).catch(() => null);
      if (!work) continue;
      const overdue = work.work.filter((w) => w.overdue);
      const soon = work.work.filter((w) => !w.overdue && w.due && w.due <= addWeek(today));
      const section = (title: string, items: typeof work.work) =>
        items.length > 0
          ? [`${title} (${items.length})`, ...items.slice(0, 10).map((w) => `  - ${clean(w.title)}${w.due ? `, ${formatDate(w.due)}` : ''} · ${w.projectName}`), ...(items.length > 10 ? [`  ${t('mail.andMore', { n: items.length - 10 })}`] : []), '']
          : [];
      const body = [...section(t('home.overdue'), overdue), ...section(t('mail.dueSoon'), soon), ...section(t('home.waiting'), work.approvals), ...section(t('home.risksIssues'), work.risksAndIssues)];
      if (body.length === 0) continue;
      firstOrg ??= org.org_id;
      lines.push(...(orgs.length > 1 ? [`== ${org.name} ==`, ''] : []), ...body);
    }
    if (lines.length === 0) continue;
    await pool().query('INSERT INTO notification (user_id, kind, subject, body, link) VALUES ($1, $2, $3, $4, $5)', [
      person.id, 'digest', t('mail.digestSubject', { date: formatDate(today) }), [t('mail.digestIntro'), '', ...lines].join('\n').trimEnd(), `/o/${firstOrg}/home`,
    ]);
    queued += 1;
  }
  return queued;
}

/** Today's date on the server's own clock, the clock the digest hour is read from. */
function localToday(): string {
  const d = new Date();
  return todayIso(new Date(d.getTime() - d.getTimezoneOffset() * 60_000));
}

function addWeek(today: string): string {
  return new Date(Date.parse(`${today}T00:00:00Z`) + 7 * 86_400_000).toISOString().slice(0, 10);
}

// ---------------------------------------------------------------- preferences

export interface MailPreferences {
  /** False when this installation has no mail server set up. */
  available: boolean;
  notifications: boolean;
  digest: boolean;
}

export async function getMailPreferences(actor: Actor): Promise<MailPreferences> {
  const row = await one<{ email_notifications: boolean; email_digest: boolean }>(pool(), 'SELECT email_notifications, email_digest FROM app_user WHERE id = $1', [actor.userId]);
  return { available: Boolean(mailSettings()), notifications: Boolean(row?.email_notifications), digest: Boolean(row?.email_digest) };
}

export async function setMailPreferences(actor: Actor, input: { notifications: boolean; digest: boolean }): Promise<void> {
  await pool().query('UPDATE app_user SET email_notifications = $2, email_digest = $3 WHERE id = $1', [actor.userId, Boolean(input.notifications), Boolean(input.digest)]);
}

/** Sends the signed-in person a test email straight away, so a new mail setup can be checked. */
export async function sendTestMail(actor: Actor): Promise<void> {
  const settings = mailSettings();
  if (!settings) throw new ValidationError('error.mailNotConfigured');
  try {
    await sendMail(settings, { to: actor.email, subject: t('mail.testSubject'), text: [t('mail.greeting', { name: actor.name }), '', t('mail.testBody'), '', `${settings.appUrl}/`].join('\n') });
  } catch (err) {
    console.error('Test email failed:', err instanceof Error ? err.message : err);
    throw new ValidationError('error.mailFailed');
  }
}

// ---------------------------------------------------------------- the background loop

const state = globalThis as { tuffyMailLoop?: NodeJS.Timeout };

/** Starts the once-a-minute loop that sends queued emails and the daily digest. Safe to call twice. */
export function startMailLoop(): void {
  if (state.tuffyMailLoop || !mailSettings()) return;
  const tick = async () => {
    try {
      if (new Date().getHours() >= digestHour()) await queueDigests();
      await sendPending();
    } catch (err) {
      console.error('Mail loop:', err instanceof Error ? err.message : err);
    }
  };
  console.log(`Mail: sending through ${mailSettings()!.host}; daily summary from ${String(digestHour()).padStart(2, '0')}:00.`);
  state.tuffyMailLoop = setInterval(tick, 60_000);
  // Do not keep the process alive just for this timer.
  state.tuffyMailLoop.unref();
}
