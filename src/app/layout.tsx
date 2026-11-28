import '@ui5/webcomponents-react/styles.css';
import './globals.css';
import { ClerkProvider } from '@clerk/nextjs';
import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import { t } from '@/i18n';
import { clerkSettings } from '@/lib/clerkSettings';
import { Providers } from './providers';

export const metadata: Metadata = {
  title: t('app.name'),
  description: t('app.tagline'),
};

export const dynamic = 'force-dynamic';

export default function RootLayout({ children }: { children: ReactNode }) {
  const clerk = clerkSettings();
  const page = (
    <Providers>
      <div className="app">
        <div className="app-main">{children}</div>
        <footer className="app-footer">
          {t('app.name')} · {t('app.disclaimer')}
        </footer>
      </div>
    </Providers>
  );
  return (
    <html lang="en">
      {/* Clerk is only loaded when its keys are set. */}
      <body>
        {clerk ? (
          // Every Clerk flow is told where Tuffy's own pages are. Otherwise Clerk falls back to the
          // addresses set on the Clerk application, which may belong to another site.
          <ClerkProvider
            publishableKey={clerk.publishableKey}
            signInUrl="/sign-in"
            signUpUrl="/sign-in"
            signInForceRedirectUrl="/api/auth/clerk"
            signUpForceRedirectUrl="/api/auth/clerk"
            signInFallbackRedirectUrl="/api/auth/clerk"
            signUpFallbackRedirectUrl="/api/auth/clerk"
            afterSignOutUrl="/sign-in"
          >
            {page}
          </ClerkProvider>
        ) : page}</body>
    </html>
  );
}
