import { redirect } from 'next/navigation';
import { listOrgs } from '@/server/orgs';
import { requireActor } from '@/server/session';

/** With exactly one organisation there is nothing to choose, so go straight to its projects. */
export default async function Home() {
  const orgs = await listOrgs(await requireActor());
  redirect(orgs.length === 1 ? `/o/${orgs[0].id}` : '/orgs');
}
