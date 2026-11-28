import { redirect } from 'next/navigation';
import { ensureDemoWorkspace } from '@/server/demo';
import { listOrgs } from '@/server/orgs';
import { requireActor } from '@/server/session';

/** With exactly one organisation there is nothing to choose, so go straight to its projects. */
export default async function Home() {
  const actor = await requireActor();
  // In demo mode a newcomer gets a workspace with the sample programme and lands in it.
  const made = await ensureDemoWorkspace(actor);
  if (made) redirect(`/o/${made}`);
  const orgs = await listOrgs(actor);
  redirect(orgs.length === 1 ? `/o/${orgs[0].id}` : '/orgs');
}
