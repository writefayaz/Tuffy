import { listOrgs } from '@/server/orgs';
import { requireActor } from '@/server/session';
import { OrgsView } from './OrgsView';

export default async function OrgsPage() {
  const orgs = await listOrgs(await requireActor());
  return (
    <OrgsView
      orgs={orgs.map((o) => ({
        id: o.id,
        name: o.name,
        shortCode: o.short_code,
        role: o.is_owner ? 'owner' : o.role_key,
        projects: Number(o.project_count),
      }))}
    />
  );
}
