import type { Actor } from './actor';
import type { Db } from './db';

export interface AuditEvent {
  orgId: string | null;
  projectId?: string | null;
  action: 'created' | 'updated' | 'deleted' | 'login' | 'invited' | 'revoked' | 'seeded';
  entityType: string;
  entityId?: string | null;
  label?: string | null;
  details?: Record<string, unknown> | null;
}

/**
 * Writes audit rows. Every data-layer write calls this inside its own transaction,
 * so a change can never be saved without its audit entry.
 */
export async function audit(db: Db, actor: Pick<Actor, 'userId'> | null, events: AuditEvent | AuditEvent[]) {
  const list = Array.isArray(events) ? events : [events];
  if (list.length === 0) return;
  const values: unknown[] = [];
  const tuples = list.map((e, i) => {
    const o = i * 8;
    values.push(
      actor?.userId ?? null,
      e.orgId,
      e.projectId ?? null,
      e.action,
      e.entityType,
      e.entityId ?? null,
      e.label ?? null,
      e.details ? JSON.stringify(e.details) : null,
    );
    return `($${o + 1}, $${o + 2}, $${o + 3}, $${o + 4}, $${o + 5}, $${o + 6}, $${o + 7}, $${o + 8})`;
  });
  await db.query(
    `INSERT INTO audit_log (user_id, org_id, project_id, action, entity_type, entity_id, entity_label, details)
     VALUES ${tuples.join(', ')}`,
    values,
  );
}
