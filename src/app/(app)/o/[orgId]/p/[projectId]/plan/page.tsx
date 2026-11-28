import { notFound } from 'next/navigation';
import { RegisterView } from '@/components/RegisterView';
import { orNotFound } from '@/server/page';
import { loadRegister } from '@/server/registerPage';
import { requireActor } from '@/server/session';

export default async function PlanPage({ params }: { params: Promise<{ orgId: string; projectId: string }> }) {
  const { orgId, projectId } = await params;
  const { enabled, ...props } = await orNotFound(loadRegister(await requireActor(), orgId, projectId, 'task'));
  if (!enabled) notFound();
  return <RegisterView {...props} />;
}
