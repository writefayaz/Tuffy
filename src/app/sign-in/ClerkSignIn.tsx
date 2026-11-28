'use client';

import { SignIn } from '@clerk/nextjs';
import { MessageStrip } from '@ui5/webcomponents-react';
import Link from 'next/link';
import { t } from '@/i18n';

/** Sign-in and sign-up through Clerk. Afterwards Clerk sends the browser on to open the Tuffy session. */
export function ClerkSignIn({ problem }: { problem: string | null }) {
  return (
    <div className="auth">
      <div className="stack" style={{ alignItems: 'center' }}>
        <div style={{ textAlign: 'center' }}>
          <h1 style={{ fontSize: '1.5rem', margin: 0 }}>{t('app.name')}</h1>
          <p className="muted">{t('app.tagline')}</p>
        </div>
        {problem ? (
          <MessageStrip design="Negative" hideCloseButton>
            {problem}
          </MessageStrip>
        ) : null}
        <SignIn routing="hash" withSignUp forceRedirectUrl="/api/auth/clerk" signUpForceRedirectUrl="/api/auth/clerk" />
        <Link className="small" href="/sign-in?password=1">
          {t('auth.withPassword')}
        </Link>
      </div>
    </div>
  );
}
