import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { actorFromToken } from './accounts';
import type { Actor } from './actor';

const COOKIE = 'tuffy_session';

export async function sessionToken(): Promise<string | undefined> {
  return (await cookies()).get(COOKIE)?.value;
}

export async function setSessionCookie(token: string) {
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    sameSite: 'lax',
    // Set COOKIE_SECURE=false only when serving over plain http on a private network.
    secure: process.env.NODE_ENV === 'production' && process.env.COOKIE_SECURE !== 'false',
    path: '/',
    maxAge: 14 * 24 * 60 * 60,
  });
}

export async function clearSessionCookie() {
  (await cookies()).delete(COOKIE);
}

export async function currentActor(): Promise<Actor | null> {
  return actorFromToken(await sessionToken());
}

/** For pages: sends anyone who is not signed in to the sign-in page. */
export async function requireActor(): Promise<Actor> {
  const actor = await currentActor();
  if (!actor) redirect('/sign-in');
  return actor;
}
