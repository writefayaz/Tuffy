import { redirect } from 'next/navigation';
import { orNotFound } from '@/server/page';
import { getProject } from '@/server/projects';
import { requireActor } from '@/server/session';

// Where each specialist role lands when it opens a project. Everyone else starts on Summary.
const LANDING: [string, string][] = [
  ['functional_lead', 'scope'],
  ['technical_lead', 'build'],
  ['test_manager', 'testing'],
  ['data_migration_lead', 'migration'],
  ['cutover_manager', 'cutover'],
  ['training_lead', 'training'],
  ['change_manager', 'changes'],
];

export default async function ProjectIndex({ params }: { params: Promise<{ orgId: string; projectId: string }> }) {
  const { orgId, projectId } = await params;
  const view = await orNotFound(getProject(await requireActor(), orgId, projectId));
  const on = (key: string) => view.modules.some((m) => m.key === key && m.enabled);
  // Managers and administrators keep the overview, whatever else they hold.
  const overview = view.access.roles.some((r) => ['admin', 'project_manager', 'executive_sponsor'].includes(r));
  const landing = overview ? undefined : LANDING.find(([role, module]) => view.access.roles.includes(role) && on(module));
  redirect(`/o/${orgId}/p/${projectId}/${landing?.[1] ?? 'summary'}`);
}
