import { ReportsView } from '@/components/ReportsView';
import { todayIso } from '@/lib/dates';
import { orNotFound, requireModule } from '@/server/page';
import { getProject } from '@/server/projects';
import { listReports } from '@/server/reports';
import { requireActor } from '@/server/session';

export default async function StatusReportsPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgId: string; projectId: string }>;
  searchParams: Promise<{ report?: string }>;
}) {
  const { orgId, projectId } = await params;
  const actor = await requireActor();
  const view = await orNotFound(getProject(actor, orgId, projectId));
  requireModule(view.modules, 'status_reports');
  const reports = await listReports(actor, { orgId, projectId });
  const may = (p: string) => view.access.permissions.has(p);
  return (
    <ReportsView
      scope={{ orgId, projectId }}
      // Timestamps must cross to the browser as plain text.
      reports={JSON.parse(JSON.stringify(reports))}
      openId={(await searchParams).report ?? reports[0]?.id ?? null}
      today={todayIso()}
      can={{ write: may('report.generate'), finalize: may('report.finalize') }}
    />
  );
}
