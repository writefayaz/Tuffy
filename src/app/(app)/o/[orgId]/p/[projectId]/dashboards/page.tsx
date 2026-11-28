import { DashboardView } from '@/components/DashboardView';
import { getDashboard, listDashboards } from '@/server/dashboards';
import { orNotFound, requireModule } from '@/server/page';
import { getProject } from '@/server/projects';
import { requireActor } from '@/server/session';

export default async function DashboardsPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgId: string; projectId: string }>;
  searchParams: Promise<{ dashboard?: string }>;
}) {
  const { orgId, projectId } = await params;
  const scope = { orgId, projectId };
  const actor = await requireActor();
  const view = await orNotFound(getProject(actor, orgId, projectId));
  requireModule(view.modules, 'dashboards');
  const list = await listDashboards(actor, scope);
  const openId = (await searchParams).dashboard ?? list[0]?.id;
  const open = openId ? await orNotFound(getDashboard(actor, scope, openId)) : null;
  return (
    <DashboardView
      scope={scope}
      list={list.map((d) => ({ id: d.id, name: d.name, visibility: d.visibility }))}
      open={open}
      canManageMain={view.access.permissions.has('dashboard.manage')}
    />
  );
}
