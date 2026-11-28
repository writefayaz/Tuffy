'use client';

import { useClerk } from '@clerk/nextjs';
import { useSearchParams } from 'next/navigation';
import { Suspense, useEffect } from 'react';
import { t } from '@/i18n';

// Ends the Clerk session in the browser, then returns to the sign-in page. Only reached
// when Clerk login is on; the Tuffy session has already been closed by then.
function Leave() {
  const clerk = useClerk();
  const problem = useSearchParams().get('problem');
  useEffect(() => {
    if (!clerk.loaded) return;
    void clerk.signOut({ redirectUrl: problem ? `/sign-in?sso=${encodeURIComponent(problem)}` : '/sign-in' });
  }, [clerk, clerk.loaded, problem]);
  return <p className="muted" style={{ padding: '2rem' }}>{t('auth.signingOut')}</p>;
}

export default function SignOutPage() {
  return (
    <Suspense>
      <Leave />
    </Suspense>
  );
}
