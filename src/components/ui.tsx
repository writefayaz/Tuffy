'use client';

import { Button, Label, MessageStrip, Tag } from '@ui5/webcomponents-react';
import { useState, useTransition, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { t } from '@/i18n';
import type { Result } from '@/app/actions';

export function Field({
  label,
  hint,
  required,
  wide,
  children,
}: {
  label: string;
  hint?: string;
  required?: boolean;
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <div className={wide ? 'field field-wide' : 'field'}>
      <Label required={required} showColon>
        {label}
      </Label>
      {children}
      {hint ? <span className="hint">{hint}</span> : null}
    </div>
  );
}

export function ErrorStrip({ error }: { error: string | null }) {
  if (!error) return null;
  return (
    <MessageStrip design="Negative" hideCloseButton style={{ marginBottom: '1rem' }}>
      {error}
    </MessageStrip>
  );
}

const HEALTH_DESIGN = { green: 'Positive', amber: 'Critical', red: 'Negative' } as const;

export function HealthTag({ health }: { health: 'green' | 'amber' | 'red' }) {
  return <Tag design={HEALTH_DESIGN[health]}>{t(`health.${health}`)}</Tag>;
}

export function StatusTag({ status }: { status: string }) {
  const design =
    status === 'completed' || status === 'passed' || status === 'met'
      ? 'Positive'
      : status === 'blocked' || status === 'failed' || status === 'not_met'
        ? 'Negative'
        : status === 'delayed' || status === 'on_hold'
          ? 'Critical'
          : status === 'in_progress'
            ? 'Information'
            : 'Neutral';
  return <Tag design={design}>{t(`status.${status}`)}</Tag>;
}

/**
 * Runs a server action, keeps the error it returns, and refreshes the page data on success.
 * Screens never decide whether a change is allowed; they only show what the server answered.
 */
export function useAction() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function run<T>(action: () => Promise<Result<T>>, onDone?: (data: T) => void) {
    setError(null);
    start(async () => {
      const result = await action();
      if (!result.ok) {
        setError(result.error);
        return;
      }
      router.refresh();
      onDone?.(result.data);
    });
  }

  return { run, error, setError, pending };
}

/**
 * A button for actions that cannot be undone. The first press asks, the second acts.
 * This keeps the confirmation on the page, where keyboard and screen-reader users find it.
 */
export function ConfirmButton({
  label,
  confirmLabel,
  design,
  disabled,
  onConfirm,
}: {
  label: string;
  confirmLabel: string;
  design?: 'Negative' | 'Default';
  disabled?: boolean;
  onConfirm: () => void;
}) {
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <Button design={design} disabled={disabled} onClick={() => setAsking(true)}>
        {label}
      </Button>
    );
  }
  return (
    <span className="row">
      <span className="small">{confirmLabel}</span>
      <Button design="Negative" disabled={disabled} onClick={onConfirm}>
        {t('app.yes')}
      </Button>
      <Button design="Transparent" onClick={() => setAsking(false)}>
        {t('app.no')}
      </Button>
    </span>
  );
}
