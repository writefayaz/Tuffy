import { createHash } from 'node:crypto';
import { REGISTERS } from '@/lib/registers';
import type { Actor } from './actor';
import { audit } from './audit';
import { one, pool, rows, tx } from './db';
import { NotFoundError, ValidationError } from './errors';
import { requireAccess, requirePermission } from './permissions';
import { loadRecord, type Scope } from './records';
import { readStoredFile, removeFiles, saveFile } from './storage';

export const MAX_DOCUMENT_BYTES = 50 * 1024 * 1024;

export interface DocumentVersion {
  id: string;
  document_id: string;
  version: number;
  file_name: string;
  size_bytes: string;
  note: string | null;
  uploaded_at: string;
  uploader: string | null;
}

/** Keeps the name people see free of path parts and control characters. */
function cleanName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? '';
  return base.replace(/[\u0000-\u001f\u007f"]/g, '').trim().slice(0, 200) || 'file';
}

/** Every file of every document in a project, newest first. */
export async function listVersions(actor: Actor, scope: Scope): Promise<DocumentVersion[]> {
  await requireAccess(pool(), actor, scope);
  return rows<DocumentVersion>(
    pool(),
    `SELECT v.id, v.document_id, v.version, v.file_name, v.size_bytes, v.note, v.uploaded_at, u.name AS uploader
     FROM document_version v JOIN document d ON d.id = v.document_id LEFT JOIN app_user u ON u.id = v.uploaded_by
     WHERE d.project_id = $1 ORDER BY v.document_id, v.version DESC`,
    [scope.projectId],
  );
}

/** Adds a file to a document as its next version. */
export async function addVersion(
  actor: Actor,
  scope: Scope,
  documentId: string,
  input: { fileName: string; bytes: Uint8Array; note?: string },
): Promise<number> {
  if (input.bytes.length === 0) throw new ValidationError('error.fileEmpty');
  if (input.bytes.length > MAX_DOCUMENT_BYTES) throw new ValidationError('error.fileTooBig');
  const fileName = cleanName(input.fileName);
  let key: string | null = null;
  try {
    return await tx(async (db) => {
      await requirePermission(db, actor, 'document.upload', scope);
      const doc = await loadRecord(db, REGISTERS.document, scope, documentId);
      // Lock the document so two uploads cannot take the same version number.
      const locked = await one<{ version: number }>(db, 'SELECT version FROM document WHERE id = $1 FOR UPDATE', [documentId]);
      const version = locked!.version + 1;
      key = await saveFile(scope.projectId, input.bytes);
      await db.query(
        `INSERT INTO document_version (document_id, version, file_name, size_bytes, sha256, storage_key, note, uploaded_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [documentId, version, fileName, input.bytes.length, createHash('sha256').update(input.bytes).digest('hex'), key,
          input.note?.trim().slice(0, 500) || null, actor.userId],
      );
      await db.query('UPDATE document SET version = $2, updated_at = now() WHERE id = $1', [documentId, version]);
      await audit(db, actor, {
        ...scope, action: 'updated', entityType: 'document', entityId: documentId,
        label: `${doc.record_no} ${doc.title}`.slice(0, 200), details: { fileAdded: fileName, version },
      });
      return version;
    });
  } catch (err) {
    // The database did not keep the version, so the file must not stay either.
    if (key) await removeFiles([key]);
    throw err;
  }
}

/** A stored file, for anyone who can open the project. */
export async function getVersionFile(actor: Actor, scope: Scope, versionId: string): Promise<{ fileName: string; bytes: Buffer }> {
  await requireAccess(pool(), actor, scope);
  if (!/^[0-9a-f-]{36}$/i.test(versionId)) throw new NotFoundError();
  const row = await one<{ file_name: string; storage_key: string }>(
    pool(),
    `SELECT v.file_name, v.storage_key FROM document_version v JOIN document d ON d.id = v.document_id
     WHERE v.id = $1 AND d.project_id = $2`,
    [versionId, scope.projectId],
  );
  if (!row) throw new NotFoundError();
  return { fileName: row.file_name, bytes: await readStoredFile(row.storage_key) };
}
