import { redirect } from 'next/navigation';
import { signUpAllowed, userCount } from '@/server/accounts';
import { currentActor } from '@/server/session';
import { SignInForm } from './SignInForm';

export default async function SignInPage() {
  if (await currentActor()) redirect('/');
  const first = (await userCount()) === 0;
  return <SignInForm allowSignUp={await signUpAllowed()} firstAccount={first} />;
}
