'use client';

import { Button, CheckBox, MessageStrip } from '@ui5/webcomponents-react';
import { useState } from 'react';
import { sendTestMailAction, setMailPreferencesAction } from '@/app/actions';
import { ErrorStrip, useAction } from '@/components/ui';
import { t } from '@/i18n';

/** What this person is emailed about. Hidden behind a summary so it stays out of the way. */
export function MailPreferences({ initial, email }: { initial: { available: boolean; notifications: boolean; digest: boolean }; email: string }) {
  const { run, error, pending } = useAction();
  const [prefs, setPrefs] = useState({ notifications: initial.notifications, digest: initial.digest });
  const [sent, setSent] = useState(false);
  const save = (next: typeof prefs) => {
    setPrefs(next);
    run(() => setMailPreferencesAction(next));
  };
  return (
    <details className="tile section">
      <summary>
        <strong>{t('mail.settings')}</strong> <span className="muted small">{email}</span>
      </summary>
      <div className="stack" style={{ marginTop: '0.75rem', gap: '0.5rem' }}>
        <ErrorStrip error={error} />
        {!initial.available ? (
          <MessageStrip design="Information" hideCloseButton>
            {t('mail.notSetUp')}
          </MessageStrip>
        ) : null}
        <CheckBox text={t('mail.wantNotifications')} checked={prefs.notifications} disabled={pending} onChange={(e) => save({ ...prefs, notifications: e.target.checked })} />
        <CheckBox text={t('mail.wantDigest')} checked={prefs.digest} disabled={pending} onChange={(e) => save({ ...prefs, digest: e.target.checked })} />
        {initial.available ? (
          <div className="row">
            <Button disabled={pending} onClick={() => run(() => sendTestMailAction(), () => setSent(true))}>
              {t('mail.sendTest')}
            </Button>
            {sent ? <span className="small muted">{t('mail.testSent', { email })}</span> : null}
          </div>
        ) : null}
      </div>
    </details>
  );
}
