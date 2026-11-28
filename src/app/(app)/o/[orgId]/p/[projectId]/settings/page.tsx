import { listMembers } from '@/server/orgs';
import { orNotFound } from '@/server/page';
import { getProject, listProjectMembers } from '@/server/projects';
import { requireActor } from '@/server/session';
import { getMatrix } from '@/server/orgs';
import { SettingsView } from './SettingsView';

const SECTIONS = ['profile', 'phases', 'modules', 'team'] as const;

export default async function SettingsPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgId: string; projectId: string }>;
  searchParams: Promise<{ section?: string }>;
}) {
  const { orgId, projectId } = await params;
  const wanted = (await searchParams).section;
  const section = SECTIONS.find((s) => s === wanted) ?? 'profile';
  const actor = await requireActor();
  const view = await orNotFound(getProject(actor, orgId, projectId));
  const [members, orgMembers, matrix] = await Promise.all([
    listProjectMembers(actor, { orgId, projectId }),
    listMembers(actor, orgId),
    getMatrix(),
  ]);
  return (
    <SettingsView
      scope={{ orgId, projectId }}
      section={section}
      canEdit={view.access.permissions.has('project.edit')}
      canBudget={view.access.permissions.has('budget.edit')}
      seesBudget={view.access.permissions.has('budget.view')}
      project={view.project}
      phases={view.phases.map((p) => ({ id: p.id, name: p.name, current: p.id === view.project.current_phase_id }))}
      modules={view.modules}
      members={members}
      candidates={orgMembers.filter((m) => !members.some((x) => x.user_id === m.user_id)).map((m) => ({ id: m.user_id, name: m.name }))}
      // Admin is an organisation role; it is not handed out per project.
      roles={matrix.roles.map((r) => r.key).filter((r) => r !== 'admin')}
    />
  );
}
