'use client';

import { Button, MessageStrip } from '@ui5/webcomponents-react';
import { useRouter } from 'next/navigation';
import { useRef, useState } from 'react';
import { t } from '@/i18n';

/** Creates a project from a file exported from this or another installation. */
export function ImportProjectButton({ orgId }: { orgId: string }) {
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function upload(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setError(null);
    const body = new FormData();
    body.append('file', file);
    const response = await fetch(`/api/orgs/${orgId}/projects/import`, { method: 'POST', body }).catch(() => null);
    const answer = (await response?.json().catch(() => null)) as { projectId?: string; unmatchedPeople?: string[]; error?: string } | null;
    setBusy(false);
    if (!response?.ok || !answer?.projectId) {
      setError(answer?.error ?? t('error.unexpected'));
      return;
    }
    const people = answer.unmatchedPeople ?? [];
    router.push(`/o/${orgId}/p/${answer.projectId}/summary${people.length > 0 ? `?unmatched=${people.length}` : ''}`);
    router.refresh();
  }

  return (
    <>
      <input ref={input} type="file" accept=".json,application/json" hidden aria-label={t('projects.import')} onChange={(e) => { void upload(e.target.files?.[0]); e.target.value = ''; }} />
      <Button design="Transparent" disabled={busy} onClick={() => input.current?.click()}>
        {busy ? t('projects.importWorking') : t('projects.import')}
      </Button>
      {error ? (
        <MessageStrip design="Negative" onClose={() => setError(null)}>
          {error}
        </MessageStrip>
      ) : null}
    </>
  );
}
