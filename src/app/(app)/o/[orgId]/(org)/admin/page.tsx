import { t } from '@/i18n';
import { getMatrix, getOrg, listAudit, listMembers } from '@/server/orgs';
import { orNotFound } from '@/server/page';
import { requireActor } from '@/server/session';
import { getTemplate, listTemplates } from '@/server/templates';
import { AdminView } from './AdminView';

const SECTIONS = ['team', 'roles', 'audit', 'templates', 'settings'] as const;
const AUDIT_LIMIT = 300;

export default async function AdminPage({
  params,
  searchParams,
}: {
  params: Promise<{ orgId: string }>;
  searchParams: Promise<{ section?: string; action?: string; type?: string }>;
}) {
  const { orgId } = await params;
  const query = await searchParams;
  const section = SECTIONS.find((s) => s === query.section) ?? 'team';
  const actor = await requireActor();
  const { org, access } = await orNotFound(getOrg(actor, orgId));
  const may = (p: string) => access.permissions.has(p);
  if (!may('org.manage_team') && !may('org.view_audit_log')) {
    return <div className="tile">{t('admin.noAccess')}</div>;
  }
  const [members, matrix, audit] = await Promise.all([
    listMembers(actor, orgId),
    getMatrix(),
    section === 'audit' && may('org.view_audit_log')
      ? listAudit(actor, orgId, { action: query.action || undefined, entityType: query.type || undefined, limit: AUDIT_LIMIT })
      : Promise.resolve([]),
  ]);
  const templates = section === 'templates' ? await listTemplates(actor, orgId) : [];
  // On the Templates section, ?type= names the template that is open.
  const open = section === 'templates' ? templates.find((x) => x.projectType === query.type) : undefined;
  const template = open ? await getTemplate(actor, orgId, open.projectType) : null;
  return (
    <AdminView
      orgId={orgId}
      section={section}
      org={org}
      canTeam={may('org.manage_team')}
      canSettings={may('org.manage_settings')}
      members={members}
      matrix={matrix}
      audit={audit}
      templates={templates}
      template={template}
      auditFilter={{ action: query.action ?? '', type: query.type ?? '' }}
      auditLimit={AUDIT_LIMIT}
    />
  );
}
