import { createHash, randomInt, timingSafeEqual } from 'node:crypto';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { t } from '@/i18n';
import type { Actor } from './actor';
import { audit } from './audit';
import { one, pool, rows, tx, type Db } from './db';
import { NotFoundError, PermissionError, ValidationError } from './errors';
import { mailSettings, sendMail } from './mail';
import { notify } from './notifications';
import { requireAccess, requirePermission } from './permissions';
import { nextRecordId } from './projects';
import type { Scope } from './records';
import { saveFile } from './storage';

// E-signature: a request to one or more people to sign a record as it stands.

export const TARGET_TYPES = ['gate', 'status_report', 'change', 'document', 'cutover'] as const;
export type TargetType = (typeof TARGET_TYPES)[number];
const CODE_MINUTES = 10;
const MAX_ATTEMPTS = 5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** JSON with keys in a fixed order, so the same content always hashes the same. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as object).sort().map((k) => `${JSON.stringify(k)}:${canonical((value as Record<string, unknown>)[k])}`).join(',')}}`;
  }
  return JSON.stringify(value ?? null);
}

export const fingerprintOf = (snapshot: unknown) => createHash('sha256').update(canonical(snapshot)).digest('hex');

/**
 * Reads a record as it stands now: its name, and the fields that make up what is being
 * signed. Fields that only track workflow (who approved, when it was last touched) are
 * left out, so they do not invalidate a signature.
 */
async function readTarget(db: Db, scope: Scope, type: string, id: string): Promise<{ label: string; snapshot: Record<string, unknown> }> {
  if (!UUID.test(id)) throw new NotFoundError();
  const p = [id, scope.projectId];
  switch (type) {
    case 'gate': {
      const gate = await one<Record<string, unknown>>(db, 'SELECT code, name, status, decision_date, conditions, conditions_due, notes FROM quality_gate WHERE id = $1 AND project_id = $2', p);
      if (!gate) throw new NotFoundError();
      const criteria = await rows(db, 'SELECT text, category, mandatory, status FROM gate_criterion WHERE gate_id = $1 ORDER BY sort, id', [id]);
      return { label: `${gate.code} ${gate.name}`, snapshot: { ...gate, criteria } };
    }
    case 'status_report': {
      const r = await one<Record<string, unknown>>(
        db,
        'SELECT record_no, report_type, period_start, period_end, status, commentary, achievements, planned_next, decisions_needed, snapshot AS figures FROM status_report WHERE id = $1 AND project_id = $2',
        p,
      );
      if (!r) throw new NotFoundError();
      if (r.status !== 'final') throw new ValidationError('error.signNeedsFinal');
      return { label: String(r.record_no), snapshot: r };
    }
    case 'change': {
      const c = await one<Record<string, unknown>>(
        db,
        'SELECT record_no, title, description, change_type, status, priority, budget_impact, timeline_impact_days, impact_description FROM change_request WHERE id = $1 AND project_id = $2',
        p,
      );
      if (!c) throw new NotFoundError();
      return { label: `${c.record_no} ${c.title}`, snapshot: c };
    }
    case 'document': {
      const d = await one<Record<string, unknown>>(db, 'SELECT record_no, title, doc_type, status, version FROM document WHERE id = $1 AND project_id = $2', p);
      if (!d) throw new NotFoundError();
      const file = await one<{ file_name: string; sha256: string; size_bytes: string }>(db, 'SELECT file_name, sha256, size_bytes FROM document_version WHERE document_id = $1 ORDER BY version DESC LIMIT 1', [id]);
      if (!file) throw new ValidationError('error.signNeedsFile');
      // What is signed is the file itself: its own SHA-256 is part of the fingerprint.
      return { label: `${d.record_no} ${d.title}`, snapshot: { ...d, file_name: file.file_name, file_sha256: file.sha256, file_size: Number(file.size_bytes) } };
    }
    case 'cutover': {
      const a = await one<Record<string, unknown>>(
        db,
        'SELECT record_no, sequence, title, category, status, planned_start, planned_end, actual_start, actual_end, is_checkpoint FROM cutover_activity WHERE id = $1 AND project_id = $2',
        p,
      );
      if (!a) throw new NotFoundError();
      if (!a.is_checkpoint) throw new ValidationError('error.signNeedsCheckpoint');
      return { label: `${a.record_no} ${a.title}`, snapshot: a };
    }
    default:
      throw new ValidationError('error.valueInvalid');
  }
}

/** The copy stored in the database goes through JSON, so compare like with like. */
const settled = (snapshot: unknown) => JSON.parse(JSON.stringify(snapshot)) as Record<string, unknown>;

export interface SignatureRequest {
  id: string;
  record_no: string;
  target_type: TargetType;
  target_label: string;
  snapshot: Record<string, unknown>;
  fingerprint: string;
  sign_order: 'sequential' | 'parallel';
  message: string | null;
  status: 'pending' | 'completed' | 'declined' | 'cancelled' | 'changed';
  requested_by: string | null;
  requested_by_name: string | null;
  created_at: string;
  completed_at: string | null;
  certificate_document_id: string | null;
  signers: { user_id: string; name: string; position: number; status: string; signed_name: string | null; signed_at: string | null; decline_reason: string | null }[];
  /** True when the person asking may sign now. */
  myTurn: boolean;
}

const SIGNERS = `SELECT s.request_id, s.user_id, u.name, s.position, s.status, s.signed_name, s.signed_at, s.decline_reason
                 FROM signature_signer s JOIN app_user u ON u.id = s.user_id`;

function turnOf(request: { status: string; sign_order: string }, signers: SignatureRequest['signers'], userId: string): boolean {
  if (request.status !== 'pending') return false;
  const mine = signers.find((s) => s.user_id === userId && s.status === 'waiting');
  if (!mine) return false;
  return request.sign_order === 'parallel' || mine.position === Math.min(...signers.filter((s) => s.status === 'waiting').map((s) => s.position));
}

export async function listSignatureRequests(actor: Actor, scope: Scope): Promise<SignatureRequest[]> {
  await requireAccess(pool(), actor, scope);
  const list = await rows<Omit<SignatureRequest, 'signers' | 'myTurn'>>(
    pool(),
    `SELECT r.id, r.record_no, r.target_type, r.target_label, r.snapshot, r.fingerprint, r.sign_order, r.message, r.status, r.requested_by,
            u.name AS requested_by_name, r.created_at, r.completed_at, r.certificate_document_id
     FROM signature_request r LEFT JOIN app_user u ON u.id = r.requested_by WHERE r.project_id = $1 ORDER BY r.created_at DESC`,
    [scope.projectId],
  );
  const signers = await rows<SignatureRequest['signers'][number] & { request_id: string }>(
    pool(),
    `${SIGNERS} WHERE s.request_id = ANY($1::uuid[]) ORDER BY s.position`,
    [list.map((r) => r.id)],
  );
  return list.map((r) => {
    const mine = signers.filter((s) => s.request_id === r.id);
    return { ...r, signers: mine, myTurn: turnOf(r, mine, actor.userId) };
  });
}

/** Asks one or more people to sign a record as it stands. */
export async function requestSignatures(
  actor: Actor,
  scope: Scope,
  input: { targetType: string; targetId: string; signerIds: string[]; order: string; message?: string },
): Promise<string> {
  const signerIds = [...new Set(Array.isArray(input.signerIds) ? input.signerIds : [])];
  if (signerIds.length === 0 || signerIds.length > 10 || !signerIds.every((id) => UUID.test(id))) throw new ValidationError('error.signersRequired');
  if (!['sequential', 'parallel'].includes(input.order)) throw new ValidationError('error.valueInvalid');
  return tx(async (db) => {
    await requirePermission(db, actor, 'signature.request', scope);
    const { label, snapshot } = await readTarget(db, scope, input.targetType, input.targetId);
    const members = await rows<{ user_id: string }>(db, 'SELECT user_id FROM org_member WHERE org_id = $1 AND user_id = ANY($2::uuid[])', [scope.orgId, signerIds]);
    if (members.length !== signerIds.length) throw new ValidationError('error.notOrgMember');
    const org = await one<{ short_code: string }>(db, 'SELECT short_code FROM organisation WHERE id = $1', [scope.orgId]);
    const recordNo = await nextRecordId(db, org!.short_code, scope.projectId, 'SIG');
    const frozen = settled(snapshot);
    const row = await one<{ id: string }>(
      db,
      `INSERT INTO signature_request (project_id, record_no, target_type, target_id, target_label, snapshot, fingerprint, sign_order, message, requested_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
      [scope.projectId, recordNo, input.targetType, input.targetId, label.slice(0, 300), JSON.stringify(frozen), fingerprintOf(frozen), input.order,
        input.message?.trim().slice(0, 2000) || null, actor.userId],
    );
    for (const [i, userId] of signerIds.entries()) {
      await db.query('INSERT INTO signature_signer (request_id, user_id, position) VALUES ($1, $2, $3)', [row!.id, userId, i + 1]);
    }
    await audit(db, actor, { ...scope, action: 'created', entityType: 'signature_request', entityId: row!.id, label: `${recordNo} ${label}`.slice(0, 200), details: { signers: signerIds.length, order: input.order } });
    // Tell whoever can sign now: everyone, or only the first in line.
    for (const userId of input.order === 'parallel' ? signerIds : signerIds.slice(0, 1)) await tellSigner(db, actor, scope, userId, label);
    return row!.id;
  });
}

async function tellSigner(db: Db, actor: Actor, scope: Scope, userId: string, label: string) {
  if (userId === actor.userId) return;
  await notify(db, { userId, kind: 'signatureRequested', vars: { title: label, by: actor.name }, link: `/o/${scope.orgId}/p/${scope.projectId}/signatures` });
}

interface Loaded {
  request: { id: string; record_no: string; target_type: string; target_id: string; target_label: string; fingerprint: string; sign_order: string; status: string; requested_by: string | null };
  signers: SignatureRequest['signers'];
}

async function load(db: Db, scope: Scope, id: string): Promise<Loaded> {
  const request = UUID.test(id)
    ? await one<Loaded['request']>(db, 'SELECT id, record_no, target_type, target_id, target_label, fingerprint, sign_order, status, requested_by FROM signature_request WHERE id = $1 AND project_id = $2', [id, scope.projectId])
    : undefined;
  if (!request) throw new NotFoundError();
  const signers = await rows<SignatureRequest['signers'][number]>(db, `${SIGNERS} WHERE s.request_id = $1 ORDER BY s.position`, [id]);
  return { request, signers };
}

/**
 * Checks that it is this person's turn and that the record is still what was shown.
 * A record that has changed ends the request: nobody can sign something they did not see.
 */
async function readyToSign(db: Db, actor: Actor, scope: Scope, id: string): Promise<Loaded> {
  await requireAccess(db, actor, scope);
  const loaded = await load(db, scope, id);
  if (loaded.request.status !== 'pending') throw new ValidationError('error.signNotPending');
  if (!turnOf(loaded.request, loaded.signers, actor.userId)) throw new PermissionError('signature.sign');
  const now = await readTarget(db, scope, loaded.request.target_type, loaded.request.target_id).catch(() => null);
  if (!now || fingerprintOf(settled(now.snapshot)) !== loaded.request.fingerprint) {
    // Recorded outside the caller's transaction, so it stays even though the caller fails.
    await pool().query(`UPDATE signature_request SET status = 'changed' WHERE id = $1 AND status = 'pending'`, [id]);
    throw new ValidationError('error.signChanged');
  }
  return loaded;
}

const hashCode = (signerKey: string, code: string) => createHash('sha256').update(`${signerKey}:${code}`).digest('hex');

/** Emails the signer a six-digit code, valid for ten minutes. */
export async function sendSigningCode(actor: Actor, scope: Scope, id: string): Promise<void> {
  const settings = mailSettings();
  if (!settings) throw new ValidationError('error.signNeedsMail');
  const { request } = await readyToSign(pool(), actor, scope, id);
  const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  await pool().query(
    `UPDATE signature_signer SET code_hash = $3, code_expires_at = now() + make_interval(mins => $4), code_attempts = 0 WHERE request_id = $1 AND user_id = $2`,
    [id, actor.userId, hashCode(`${id}:${actor.userId}`, code), CODE_MINUTES],
  );
  try {
    await sendMail(settings, {
      to: actor.email,
      subject: t('mail.codeSubject', { title: request.record_no }),
      text: [t('mail.greeting', { name: actor.name }), '', t('mail.codeBody', { code, title: `${request.record_no} ${request.target_label}`, minutes: CODE_MINUTES })].join('\n'),
    });
  } catch (err) {
    console.error('Signing code email failed:', err instanceof Error ? err.message : err);
    throw new ValidationError('error.mailFailed');
  }
}

/** Signs with the emailed code and a typed name. When the last person signs, the certificate is filed. */
export async function signRequest(actor: Actor, scope: Scope, id: string, input: { code: string; name: string }): Promise<void> {
  const name = String(input.name ?? '').trim();
  if (name.length < 2 || name.length > 120) throw new ValidationError('error.signNameRequired');
  await readyToSign(pool(), actor, scope, id);
  const signer = await one<{ id: string; code_hash: string | null; expired: boolean; code_attempts: number }>(
    pool(),
    'SELECT id, code_hash, coalesce(code_expires_at < now(), true) AS expired, code_attempts FROM signature_signer WHERE request_id = $1 AND user_id = $2',
    [id, actor.userId],
  );
  if (!signer?.code_hash || signer.expired) throw new ValidationError('error.codeExpired');
  if (signer.code_attempts >= MAX_ATTEMPTS) throw new ValidationError('error.codeLocked');
  const given = Buffer.from(hashCode(`${id}:${actor.userId}`, String(input.code ?? '').replace(/\s/g, '')));
  if (!timingSafeEqual(given, Buffer.from(signer.code_hash))) {
    // Counted on its own, so the attempt is recorded although this call fails.
    await pool().query('UPDATE signature_signer SET code_attempts = code_attempts + 1 WHERE id = $1', [signer.id]);
    throw new ValidationError('error.codeWrong');
  }
  await tx(async (db) => {
    const { request } = await readyToSign(db, actor, scope, id);
    await db.query(`UPDATE signature_signer SET status = 'signed', signed_name = $2, signed_at = now(), code_hash = NULL, code_expires_at = NULL WHERE id = $1 AND status = 'waiting'`, [signer.id, name]);
    await audit(db, actor, { ...scope, action: 'updated', entityType: 'signature_request', entityId: id, label: `${request.record_no} ${request.target_label}`.slice(0, 200), details: { signed: true, fingerprint: request.fingerprint } });
    const after = await load(db, scope, id);
    const waiting = after.signers.filter((s) => s.status === 'waiting');
    if (waiting.length === 0) await complete(db, actor, scope, id);
    else if (request.sign_order === 'sequential') await tellSigner(db, actor, scope, waiting[0].user_id, request.target_label);
  });
}

/** Declines to sign. That ends the request for everyone. */
export async function declineRequest(actor: Actor, scope: Scope, id: string, reason: string): Promise<void> {
  const why = String(reason ?? '').trim();
  if (!why) throw new ValidationError('error.declineReasonRequired');
  await tx(async (db) => {
    await requireAccess(db, actor, scope);
    const { request, signers } = await load(db, scope, id);
    if (request.status !== 'pending') throw new ValidationError('error.signNotPending');
    if (!turnOf(request, signers, actor.userId)) throw new PermissionError('signature.sign');
    await db.query(`UPDATE signature_signer SET status = 'declined', decline_reason = $3, code_hash = NULL WHERE request_id = $1 AND user_id = $2`, [id, actor.userId, why.slice(0, 1000)]);
    await db.query(`UPDATE signature_request SET status = 'declined', completed_at = now() WHERE id = $1`, [id]);
    await audit(db, actor, { ...scope, action: 'updated', entityType: 'signature_request', entityId: id, label: `${request.record_no} ${request.target_label}`.slice(0, 200), details: { declined: true } });
    if (request.requested_by && request.requested_by !== actor.userId) {
      await notify(db, { userId: request.requested_by, kind: 'signatureDeclined', vars: { title: request.target_label, by: actor.name, reason: why.slice(0, 500) }, link: `/o/${scope.orgId}/p/${scope.projectId}/signatures` });
    }
  });
}

/** Withdraws a request that is still open. */
export async function cancelRequest(actor: Actor, scope: Scope, id: string): Promise<void> {
  await tx(async (db) => {
    await requirePermission(db, actor, 'signature.request', scope);
    const { request } = await load(db, scope, id);
    if (request.status !== 'pending') throw new ValidationError('error.signNotPending');
    await db.query(`UPDATE signature_request SET status = 'cancelled', completed_at = now() WHERE id = $1`, [id]);
    await audit(db, actor, { ...scope, action: 'updated', entityType: 'signature_request', entityId: id, label: `${request.record_no} ${request.target_label}`.slice(0, 200), details: { cancelled: true } });
  });
}

/** The standard PDF fonts cover Western European characters only; anything else becomes "?". */
const printable = (text: string) => text.replace(/[^\x20-\x7E -ÿ]/g, '?');

/** Builds the one-page certificate. */
export async function certificatePdf(input: { title: string; recordNo: string; fingerprint: string; requestedBy: string; signers: { name: string; signedName: string; signedAt: string }[] }): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(printable(`${t('signatures.certificate')}: ${input.recordNo}`));
  const page = pdf.addPage([595, 842]);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let y = 780;
  const WIDTH = 595 - 2 * 56;
  /** Writes text, breaking it into as many lines as it needs to stay inside the page. */
  const line = (text: string, size = 11, font = regular, gap = 18) => {
    const words = printable(text).split(' ');
    let current = '';
    const flush = () => {
      page.drawText(current, { x: 56, y, size, font });
      y -= size + 3;
      current = '';
    };
    for (const word of words) {
      const next = current ? `${current} ${word}` : word;
      if (current && font.widthOfTextAtSize(next, size) > WIDTH) flush();
      current = current ? `${current} ${word}` : word;
    }
    flush();
    y -= gap - (size + 3);
  };
  line(t('signatures.certificate'), 20, bold, 30);
  line(`${input.recordNo}  ${input.title}`, 12, bold, 24);
  line(t('signatures.certRequestedBy', { name: input.requestedBy }));
  line(t('signatures.certFingerprint'), 11, bold, 16);
  line(input.fingerprint, 9, regular, 26);
  line(t('signatures.certSigners'), 11, bold, 18);
  for (const s of input.signers) {
    line(`${s.signedName}  (${s.name})`, 11, regular, 14);
    line(t('signatures.certSignedAt', { at: s.signedAt }), 9, regular, 20);
  }
  y -= 10;
  line(t('signatures.certNote1'), 9, regular, 13);
  line(t('signatures.certNote2'), 9, regular, 13);
  return pdf.save();
}

/** Everyone has signed: file the certificate in the document register and close the request. */
async function complete(db: Db, actor: Actor, scope: Scope, id: string): Promise<void> {
  const { request, signers } = await load(db, scope, id);
  const requester = request.requested_by ? await one<{ name: string }>(db, 'SELECT name FROM app_user WHERE id = $1', [request.requested_by]) : null;
  const bytes = await certificatePdf({
    title: request.target_label,
    recordNo: request.record_no,
    fingerprint: request.fingerprint,
    requestedBy: requester?.name ?? '',
    signers: signers.map((s) => ({ name: s.name, signedName: s.signed_name ?? '', signedAt: new Date(String(s.signed_at)).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' })),
  });
  const org = await one<{ short_code: string }>(db, 'SELECT short_code FROM organisation WHERE id = $1', [scope.orgId]);
  const docNo = await nextRecordId(db as never, org!.short_code, scope.projectId, 'DOC');
  const title = t('signatures.certTitle', { title: `${request.record_no} ${request.target_label}` }).slice(0, 300);
  const doc = await one<{ id: string }>(
    db,
    `INSERT INTO document (project_id, record_no, title, doc_type, status, version, author_user_id, created_by)
     VALUES ($1, $2, $3, 'signoff_certificate', 'approved', 1, $4, $4) RETURNING id`,
    [scope.projectId, docNo, title, request.requested_by],
  );
  const key = await saveFile(scope.projectId, bytes);
  await db.query(
    `INSERT INTO document_version (document_id, version, file_name, size_bytes, sha256, storage_key, uploaded_by) VALUES ($1, 1, $2, $3, $4, $5, $6)`,
    [doc!.id, `${request.record_no}-certificate.pdf`, bytes.length, createHash('sha256').update(bytes).digest('hex'), key, request.requested_by],
  );
  await db.query(`UPDATE signature_request SET status = 'completed', completed_at = now(), certificate_document_id = $2 WHERE id = $1`, [id, doc!.id]);
  await audit(db, actor, { ...scope, action: 'created', entityType: 'document', entityId: doc!.id, label: `${docNo} ${title}`.slice(0, 200), details: { certificateFor: request.record_no } });
  if (request.requested_by && request.requested_by !== actor.userId) {
    await notify(db, { userId: request.requested_by, kind: 'signatureCompleted', vars: { title: request.target_label }, link: `/o/${scope.orgId}/p/${scope.projectId}/signatures` });
  }
}

/** What can be put up for signature in a project, for the request form. */
export async function listSignable(actor: Actor, scope: Scope): Promise<Record<TargetType, { id: string; label: string }[]>> {
  await requireAccess(pool(), actor, scope);
  const q = (sql: string) => rows<{ id: string; label: string }>(pool(), sql, [scope.projectId]);
  const [gate, status_report, change, document, cutover] = await Promise.all([
    q(`SELECT id, code || ' ' || name AS label FROM quality_gate WHERE project_id = $1 ORDER BY sort`),
    q(`SELECT id, record_no AS label FROM status_report WHERE project_id = $1 AND status = 'final' ORDER BY period_end DESC`),
    q(`SELECT id, record_no || ' ' || title AS label FROM change_request WHERE project_id = $1 ORDER BY created_at DESC`),
    q(`SELECT id, record_no || ' ' || title AS label FROM document WHERE project_id = $1 AND version > 0 ORDER BY created_at DESC`),
    q(`SELECT id, record_no || ' ' || title AS label FROM cutover_activity WHERE project_id = $1 AND is_checkpoint ORDER BY sequence`),
  ]);
  return { gate, status_report, change, document, cutover };
}
