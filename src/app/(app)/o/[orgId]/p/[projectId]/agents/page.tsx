import { AgentsView } from '@/components/AgentsView';
import { cutoverAssessment, gateReadiness } from '@/lib/agents';
import type { Activity } from '@/lib/delivery';
import { REGISTERS } from '@/lib/registers';
import { aiStatus, listProposals, listRuns } from '@/server/agents';
import { pool } from '@/server/db';
import { orNotFound, requireModule } from '@/server/page';
import { getProject, listGates } from '@/server/projects';
import { listRecords } from '@/server/records';
import { listReports } from '@/server/reports';
import { requireActor } from '@/server/session';

export default async function AgentsPage({ params }: { params: Promise<{ orgId: string; projectId: string }> }) {
  const { orgId, projectId } = await params;
  const scope = { orgId, projectId };
  const actor = await requireActor();
  const view = await orNotFound(getProject(actor, orgId, projectId));
  requireModule(view.modules, 'agents');
  const may = (p: string) => view.access.permissions.has(p);
  const on = (key: string) => view.modules.some((m) => m.key === key && m.enabled);

  // The two rules agents read what is in the project now. No AI is involved.
  const gates = on('gates') ? await listGates(actor, orgId, projectId) : [];
  const nextGate = gates.find((g) => g.status !== 'passed' && g.status !== 'conditionally_passed');
  const activities = on('cutover') ? await listRecords(actor, scope, 'cutover') : [];
  const [status, proposals, runs, reports] = await Promise.all([
    aiStatus(pool(), orgId),
    listProposals(actor, scope),
    listRuns(actor, scope),
    may('report.generate') ? listReports(actor, scope) : [],
  ]);

  return (
    <AgentsView
      scope={scope}
      gate={nextGate ? { name: `${nextGate.code} ${nextGate.name}`, verdict: gateReadiness(nextGate.criteria) } : null}
      // The browser adds its own clock; the server only says whether there is a runbook.
      activities={JSON.parse(JSON.stringify(activities)) as (Activity & { is_checkpoint?: boolean })[]}
      cutoverNow={activities.length > 0 ? cutoverAssessment(activities as unknown as Activity[], new Date().toISOString().slice(0, 16)) : null}
      ai={{ ...status, canRun: may('ai.generate') }}
      proposals={JSON.parse(JSON.stringify(proposals)).map((p: { register_key: string }) => ({
        ...p,
        module: REGISTERS[p.register_key].module,
        canAccept: may(REGISTERS[p.register_key].perms.create),
      }))}
      runs={JSON.parse(JSON.stringify(runs))}
      draftReports={reports.filter((r) => r.status === 'draft').map((r) => ({ id: r.id, label: r.record_no }))}
    />
  );
}
