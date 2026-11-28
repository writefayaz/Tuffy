'use client';

import { Button, Card, CardHeader, Input, Link, Text } from '@ui5/webcomponents-react';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { signInAction, signUpAction } from '@/app/actions';
import { ErrorStrip, Field, useAction } from '@/components/ui';
import { t } from '@/i18n';

export function SignInForm({
  allowSignUp,
  firstAccount,
  ssoName,
  ssoError,
}: {
  allowSignUp: boolean;
  firstAccount: boolean;
  ssoName: string | null;
  ssoError: string | null;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<'in' | 'up'>(firstAccount ? 'up' : 'in');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { run, error, setError, pending } = useAction();

  function submit(e?: FormEvent) {
    e?.preventDefault();
    const action = mode === 'in' ? () => signInAction(email, password) : () => signUpAction({ name, email, password });
    run(action, () => router.replace('/'));
  }

  const title = mode === 'in' ? t('auth.signIn') : firstAccount ? t('auth.firstAccount') : t('auth.signUp');
  return (
    <div className="auth">
      <form className="auth-box" onSubmit={submit}>
        <Card header={<CardHeader titleText={t('app.name')} subtitleText={t('app.tagline')} />}>
          <div className="card-body stack">
            <h1 style={{ fontSize: '1.125rem', margin: '0.5rem 0 0' }}>{title}</h1>
            {mode === 'up' && firstAccount ? <Text>{t('auth.firstAccountText')}</Text> : null}
            <div>
              <ErrorStrip error={error ?? ssoError} />
              <div className="stack">
                {mode === 'up' ? (
                  <Field label={t('auth.name')} required>
                    <Input value={name} onInput={(e) => setName(e.target.value)} />
                  </Field>
                ) : null}
                <Field label={t('auth.email')} required>
                  <Input type="Email" value={email} onInput={(e) => setEmail(e.target.value)} />
                </Field>
                <Field label={t('auth.password')} required hint={mode === 'up' ? t('auth.passwordHint', { n: 10 }) : undefined}>
                  <Input
                    type="Password"
                    value={password}
                    onInput={(e) => setPassword(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') submit();
                    }}
                  />
                </Field>
              </div>
            </div>
            <Button design="Emphasized" disabled={pending} onClick={() => submit()}>
              {mode === 'in' ? t('auth.signIn') : t('auth.signUp')}
            </Button>
            {ssoName && mode === 'in' ? (
              // A plain link: the browser must leave the app for the identity provider.
              <a className="sso-button" href="/api/auth/sso/start">
                {t('auth.signInWith', { name: ssoName })}
              </a>
            ) : null}
            {allowSignUp && !firstAccount ? (
              <Link
                onClick={() => {
                  setError(null);
                  setMode(mode === 'in' ? 'up' : 'in');
                }}
              >
                {mode === 'in' ? t('auth.needAccount') : t('auth.haveAccount')}
              </Link>
            ) : mode === 'in' ? (
              <Text className="muted small">{t('auth.noAccount')}</Text>
            ) : null}
          </div>
        </Card>
      </form>
    </div>
  );
}
