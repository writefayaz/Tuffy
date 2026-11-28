import { todayIso } from '@/lib/dates';
import { REGISTERS } from '@/lib/registers';
import type { RegisterProps } from '@/components/RegisterView';
import type { Actor } from './actor';
import { getProject } from './projects';
import { listVersions } from './documents';
import { getLookups, listRecords } from './records';

/** Loads everything a register screen needs, and works out what this person may do on it. */
export async function loadRegister(actor: Actor, orgId: string, projectId: string, registerKey: string): Promise<RegisterProps & { enabled: boolean }> {
  const def = REGISTERS[registerKey];
  const scope = { orgId, projectId };
  const view = await getProject(actor, orgId, projectId);
  const may = (p: string) => view.access.permissions.has(p);
  const [rows, lookups] = await Promise.all([listRecords(actor, scope, registerKey), getLookups(actor, scope)]);
  let produced: RegisterProps['produced'];
  if (registerKey === 'meeting') {
    const [actions, decisions] = await Promise.all([listRecords(actor, scope, 'action'), listRecords(actor, scope, 'decision')]);
    produced = [
      ...actions.map((a) => ({ meeting_id: String(a.meeting_id ?? ''), label: `${a.record_no} ${a.description}` })),
      ...decisions.map((d) => ({ meeting_id: String(d.meeting_id ?? ''), label: `${d.record_no} ${d.title}` })),
    ].filter((p) => p.meeting_id);
  }
  // Dependencies are judged against task dates; the Gantt chart draws them as arrows.
  // Rows of other registers that this one's figures and columns are worked out from.
  const needs: Record<string, string[]> = {
    dependency: ['task'], task: ['dependency'], contract: ['payment'], scenario: ['test_case'], test_case: ['test_case'],
    migration_object: ['migration_load'], course: ['audience', 'session'],
  };
  const other = (await Promise.all((needs[registerKey] ?? []).map((key) => listRecords(actor, scope, key)))).flat();
  const versions = registerKey === 'document' ? await listVersions(actor, scope) : undefined;
  return {
    related: JSON.parse(JSON.stringify(other)),
    versions: versions && JSON.parse(JSON.stringify(versions)),
    currency: view.project.currency,
    enabled: view.modules.some((m) => m.key === def.module && m.enabled),
    scope,
    registerKey,
    // Dates and timestamps must cross to the browser as plain text.
    rows: JSON.parse(JSON.stringify(rows)),
    lookups,
    can: {
      create: may(def.perms.create),
      edit: may(def.perms.edit),
      editOwn: Boolean(def.perms.editOwn && may(def.perms.editOwn.permission)),
      upload: may('document.upload'),
      raiseIssue: may('issue.create'),
      delete: may(def.perms.delete),
      approve: may(registerKey === 'change' ? 'change.approve' : 'decision.approve'),
      convert: may('risk.edit') && may('issue.create'),
      completeOwn: may('action.complete_own'),
      baseline: may('plan.import'),
      import: may('plan.import'),
    },
    meId: actor.userId,
    today: todayIso(),
    baselineSetAt: view.project.baseline_set_at ? new Date(view.project.baseline_set_at).toISOString() : null,
    projectSpan: { start: view.project.start_date, end: view.project.end_date },
    produced,
  };
}
