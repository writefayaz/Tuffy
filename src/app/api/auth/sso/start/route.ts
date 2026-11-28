import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { AppError } from '@/server/errors';
import { beginSso, ssoSettings } from '@/server/sso';

export const dynamic = 'force-dynamic';

/** Sends the browser to the identity provider. */
export async function GET() {
  const settings = ssoSettings();
  if (!settings) return NextResponse.json({ error: 'Single sign-on is not set up.' }, { status: 404 });
  try {
    const { url, pending } = await beginSso(settings);
    (await cookies()).set('tuffy_sso', JSON.stringify(pending), {
      httpOnly: true,
      // The provider sends the browser back with a top-level navigation, which "lax" allows.
      sameSite: 'lax',
      secure: settings.appUrl.startsWith('https:'),
      path: '/api/auth/sso',
      maxAge: 600,
    });
    return NextResponse.redirect(url);
  } catch (err) {
    const key = err instanceof AppError ? err.key.replace('error.', '') : 'ssoFailed';
    return NextResponse.redirect(`${settings.appUrl}/sign-in?sso=${key}`);
  }
}
