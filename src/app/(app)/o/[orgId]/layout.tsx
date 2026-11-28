import type { ReactNode } from 'react';
import { ViewAsBar } from '@/components/ViewAsBar';
import { getMatrix, getOrg } from '@/server/orgs';
import { orNotFound } from '@/server/page';
import { requireActor } from '@/server/session';

export default async function OrgLayout({ children, params }: { children: ReactNode; params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const { access } = await orNotFound(getOrg(await requireActor(), orgId));
  const roles = access.isAdmin ? (await getMatrix()).roles.map((r) => r.key) : [];
  return (
    <>
      {access.isAdmin ? <ViewAsBar orgId={orgId} roles={roles} viewingAs={access.viewingAs} /> : null}
      {children}
    </>
  );
}
