import { SignaturesView } from '@/components/SignaturesView';
import { mailSettings } from '@/server/mail';
import { orNotFound, requireModule } from '@/server/page';
import { getProject } from '@/server/projects';
import { getLookups } from '@/server/records';
import { requireActor } from '@/server/session';
import { listSignable, listSignatureRequests } from '@/server/signatures';

export default async function SignaturesPage({ params }: { params: Promise<{ orgId: string; projectId: string }> }) {
  const { orgId, projectId } = await params;
  const scope = { orgId, projectId };
  const actor = await requireActor();
  const view = await orNotFound(getProject(actor, orgId, projectId));
  requireModule(view.modules, 'signatures');
  const canRequest = view.access.permissions.has('signature.request');
  const [requests, signable, lookups] = await Promise.all([listSignatureRequests(actor, scope), canRequest ? listSignable(actor, scope) : null, getLookups(actor, scope)]);
  return (
    <SignaturesView
      scope={scope}
      // Timestamps must cross to the browser as plain text.
      requests={JSON.parse(JSON.stringify(requests))}
      signable={signable}
      people={lookups.user}
      me={{ id: actor.userId, name: actor.name, email: actor.email }}
      canRequest={canRequest}
      mailReady={Boolean(mailSettings())}
    />
  );
}
