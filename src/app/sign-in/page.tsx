import { auth } from '@clerk/nextjs/server';
import { redirect } from 'next/navigation';
import { t } from '@/i18n';
import { clerkSettings } from '@/lib/clerkSettings';
import { signUpAllowed, userCount } from '@/server/accounts';
import { currentActor } from '@/server/session';
import { ssoSettings } from '@/server/sso';
import { ClerkSignIn } from './ClerkSignIn';
import { SignInForm } from './SignInForm';

const SSO_ERRORS = ['ssoUnavailable', 'ssoFailed', 'ssoExpired', 'ssoDomain', 'ssoNoEmail', 'ssoEmailUnverified', 'ssoNoAccount', 'signInFailed'];

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ sso?: string; password?: string }> }) {
  if (await currentActor()) redirect('/');
  const first = (await userCount()) === 0;
  const sso = ssoSettings();
  // Only known message keys are shown; anything else in the address is ignored.
  const query = await searchParams;
  const problem = query.sso;
  const message = problem && SSO_ERRORS.includes(problem) ? t(`error.${problem}`) : null;
  // With Clerk on, people sign in and register there. The password form stays reachable at
  // /sign-in?password=1, for accounts made before Clerk and as a way in if Clerk is down.
  if (clerkSettings() && query.password !== '1') {
    // Already signed in with Clerk but not here yet: go and open the session.
    if (!problem && (await auth()).userId) redirect('/api/auth/clerk');
    return <ClerkSignIn problem={message} />;
  }
  return (
    <SignInForm
      allowSignUp={await signUpAllowed()}
      firstAccount={first}
      // The first account is always made with a password, so there is a way in if the provider is down.
      ssoName={sso && !first ? sso.name : null}
      ssoError={message}
    />
  );
}
