import { PortfolioView } from '@/components/PortfolioView';
import { todayIso } from '@/lib/dates';
import { getOrg } from '@/server/orgs';
import { orNotFound } from '@/server/page';
import { getPortfolio } from '@/server/portfolio';
import { requireActor } from '@/server/session';

export default async function PortfolioPage({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const actor = await requireActor();
  const { access } = await orNotFound(getOrg(actor, orgId));
  const portfolio = await getPortfolio(actor, orgId);
  return <PortfolioView orgId={orgId} portfolio={portfolio} today={todayIso()} canManageRates={access.permissions.has('org.manage_settings')} />;
}
