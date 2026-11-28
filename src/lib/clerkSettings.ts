// Clerk login is optional. It is on when both keys are set in the server's environment.
// This file is read by the middleware too, so it must not import anything that needs Node.

export interface ClerkSettings {
  publishableKey: string;
  secretKey: string;
}

/** The Clerk keys from the environment, or null when Clerk login is not set up. */
export function clerkSettings(env: Record<string, string | undefined> = process.env): ClerkSettings | null {
  // Read at run time, so one built image serves every installation.
  const publishableKey = (env.CLERK_PUBLISHABLE_KEY || env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY || '').trim();
  const secretKey = (env.CLERK_SECRET_KEY || '').trim();
  return publishableKey && secretKey ? { publishableKey, secretKey } : null;
}
