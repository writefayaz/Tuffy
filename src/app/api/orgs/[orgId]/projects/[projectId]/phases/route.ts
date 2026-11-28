import { api } from '@/server/api';
import { addPhase, getProject } from '@/server/projects';

type Params = { params: Promise<{ orgId: string; projectId: string }> };

export async function GET(_request: Request, { params }: Params) {
  const { orgId, projectId } = await params;
  return api(async (actor) => (await getProject(actor, orgId, projectId)).phases);
}

export async function POST(request: Request, { params }: Params) {
  const scope = await params;
  const body = (await request.json().catch(() => ({}))) as { name?: string };
  return api(async (actor) => ({ id: await addPhase(actor, scope, body.name ?? '') }), 201);
}
