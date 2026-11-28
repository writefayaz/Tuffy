import { orNotFound } from '@/server/page';
import { getWizardInfo } from '@/server/projects';
import { requireActor } from '@/server/session';
import { ProjectWizard } from './ProjectWizard';

export default async function NewProjectPage({ params }: { params: Promise<{ orgId: string }> }) {
  const { orgId } = await params;
  const info = await orNotFound(getWizardInfo(await requireActor(), orgId));
  return <ProjectWizard orgId={orgId} info={info} />;
}
