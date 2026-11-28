import type { ReactNode } from 'react';
import { SideNav, type NavEntry } from '@/components/SideNav';
import { t } from '@/i18n';
import { getOrg } from '@/server/orgs';
import { orNotFound } from '@/server/page';
import { requireActor } from '@/server/session';

export default async function OrgPagesLayout({ children, params }: { children: ReactNode; params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const { access } = await orNotFound(getOrg(await requireActor(), orgId));
  const entries: NavEntry[] = [
    { href: `/o/${orgId}/home`, text: t('nav.home'), icon: 'home' },
    { href: `/o/${orgId}`, text: t('nav.projects'), icon: 'folder', match: [`/o/${orgId}/new-project`], exact: true },
    { href: `/o/${orgId}/portfolio`, text: t('nav.portfolio'), icon: 'business-objects-experience' },
  ];
  if (access.permissions.has('org.manage_team') || access.permissions.has('org.view_audit_log')) {
    entries.push({ href: `/o/${orgId}/admin`, text: t('nav.admin'), icon: 'action-settings', fixed: true });
  }
  return (
    <div className="frame">
      <SideNav entries={entries} />
      <main className="frame-main">{children}</main>
    </div>
  );
}
