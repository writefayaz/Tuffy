import { auth, clerkClient } from '@clerk/nextjs/server';
import { NextResponse } from 'next/server';
import { clerkSettings } from '@/lib/clerkSettings';
import { actorFromToken } from '@/server/accounts';
import { signInWithClerk } from '@/server/clerk';
import { ensureDemoWorkspace } from '@/server/demo';
import { AppError } from '@/server/errors';
import { setSessionCookie } from '@/server/session';

export const dynamic = 'force-dynamic';

/** Clerk sends the browser here after a sign-in or sign-up. Opens the Tuffy session for that person. */
export async function GET(request: Request) {
  if (!clerkSettings()) return NextResponse.json({ error: 'Clerk login is not set up.' }, { status: 404 });
  // Behind a proxy the server sees an internal address, so prefer the public one when it is set.
  const to = (path: string) => NextResponse.redirect(new URL(path, process.env.APP_URL || request.url));
  try {
    const { userId } = await auth();
    if (!userId) return to('/sign-in');
    const user = await (await clerkClient()).users.getUser(userId);
    const token = await signInWithClerk(user);
    await setSessionCookie(token);
    // In demo mode, have the workspace ready before the first page loads.
    const actor = await actorFromToken(token);
    if (actor) await ensureDemoWorkspace(actor);
    return to('/');
  } catch (err) {
    if (!(err instanceof AppError)) console.error(err);
    const key = err instanceof AppError ? err.key.replace('error.', '') : 'ssoFailed';
    return to(`/sign-out?problem=${key}`);
  }
}
