import { formatDate } from '@/i18n';
import { orNotFound, requireModule } from '@/server/page';
import { getProject, listGates } from '@/server/projects';
import { requireActor } from '@/server/session';
import { GatesView } from './GatesView';

export default async function GatesPage({ params }: { params: Promise<{ orgId: string; projectId: string }> }) {
  const { orgId, projectId } = await params;
  const actor = await requireActor();
  const view = await orNotFound(getProject(actor, orgId, projectId));
  requireModule(view.modules, 'gates');
  const gates = await listGates(actor, orgId, projectId);
  return (
    <GatesView
      scope={{ orgId, projectId }}
      canCriteria={view.access.permissions.has('gate.edit_criteria')}
      canDecide={view.access.permissions.has('gate.decide')}
      canEdit={view.access.permissions.has('gate.edit')}
      gates={gates.map((g) => ({ ...g, planned: formatDate(g.planned_date), decided: formatDate(g.decision_date), due: formatDate(g.conditions_due) }))}
    />
  );
}
