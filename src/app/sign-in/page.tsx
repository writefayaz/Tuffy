import { redirect } from 'next/navigation';
import { t } from '@/i18n';
import { signUpAllowed, userCount } from '@/server/accounts';
import { currentActor } from '@/server/session';
import { ssoSettings } from '@/server/sso';
import { SignInForm } from './SignInForm';

const SSO_ERRORS = ['ssoUnavailable', 'ssoFailed', 'ssoExpired', 'ssoDomain', 'ssoNoEmail', 'ssoEmailUnverified', 'ssoNoAccount', 'signInFailed'];

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ sso?: string }> }) {
  if (await currentActor()) redirect('/');
  const first = (await userCount()) === 0;
  const sso = ssoSettings();
  // Only known message keys are shown; anything else in the address is ignored.
  const problem = (await searchParams).sso;
  return (
    <SignInForm
      allowSignUp={await signUpAllowed()}
      firstAccount={first}
      // The first account is always made with a password, so there is a way in if the provider is down.
      ssoName={sso && !first ? sso.name : null}
      ssoError={problem && SSO_ERRORS.includes(problem) ? t(`error.${problem}`) : null}
    />
  );
}
