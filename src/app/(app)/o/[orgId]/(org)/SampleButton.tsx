'use client';

import { Button } from '@ui5/webcomponents-react';
import { useRouter } from 'next/navigation';
import { createSampleProjectAction } from '@/app/actions';
import { ErrorStrip, useAction } from '@/components/ui';
import { t } from '@/i18n';

/** Creates the fictional sample programme and opens it. */
export function SampleButton({ orgId }: { orgId: string }) {
  const router = useRouter();
  const { run, error, pending } = useAction();
  return (
    <>
      <Button design="Transparent" disabled={pending} onClick={() => run(() => createSampleProjectAction(orgId), (id) => router.push(`/o/${orgId}/p/${id}/summary`))}>
        {pending ? t('projects.sampleWorking') : t('projects.sample')}
      </Button>
      <ErrorStrip error={error} />
    </>
  );
}
