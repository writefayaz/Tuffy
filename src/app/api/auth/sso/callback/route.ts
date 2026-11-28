import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { AppError } from '@/server/errors';
import { setSessionCookie } from '@/server/session';
import { readCallback, signInWithSso, ssoSettings, type SsoPending } from '@/server/sso';

export const dynamic = 'force-dynamic';

/** The identity provider sends the browser back here with a code. */
export async function GET(request: Request) {
  const settings = ssoSettings();
  if (!settings) return NextResponse.json({ error: 'Single sign-on is not set up.' }, { status: 404 });
  const jar = await cookies();
  const raw = jar.get('tuffy_sso')?.value;
  jar.delete({ name: 'tuffy_sso', path: '/api/auth/sso' });
  try {
    let pending: SsoPending | null = null;
    try {
      pending = raw ? (JSON.parse(raw) as SsoPending) : null;
    } catch {
      pending = null;
    }
    if (!pending?.state || !pending.nonce || !pending.verifier) throw new AppError('error.ssoExpired', 400);
    const claims = await readCallback(settings, new URL(request.url), pending);
    await setSessionCookie(await signInWithSso(settings, claims));
    return NextResponse.redirect(`${settings.appUrl}/`);
  } catch (err) {
    if (!(err instanceof AppError)) console.error(err);
    const key = err instanceof AppError ? err.key.replace('error.', '') : 'ssoFailed';
    return NextResponse.redirect(`${settings.appUrl}/sign-in?sso=${key}`);
  }
}
