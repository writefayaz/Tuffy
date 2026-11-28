import { normaliseEmail } from './accounts';
import { signInWithSso, type SsoClaims } from './sso';

// Clerk does the signing in and signing up. Tuffy then finds or makes its own account for
// that person and opens its own session, so roles, permissions and the audit log work the
// same whichever way someone came in.

/** The parts of a Clerk user that Tuffy reads. */
export interface ClerkPerson {
  id: string;
  firstName: string | null;
  lastName: string | null;
  primaryEmailAddress: { emailAddress: string; verification: { status: string } | null } | null;
}

/** What Clerk says about a person, in the shape the single sign-on code already understands. */
export function claimsFromClerk(user: ClerkPerson): SsoClaims {
  const address = user.primaryEmailAddress;
  const email = address?.emailAddress.includes('@') ? normaliseEmail(address.emailAddress) : null;
  const name = [user.firstName, user.lastName].filter(Boolean).join(' ').trim().slice(0, 120);
  return {
    issuer: 'clerk',
    subject: user.id,
    email,
    // Only an address Clerk has checked may be linked to an existing account.
    emailVerified: address?.verification?.status === 'verified',
    name: name || null,
  };
}

/** Finds or creates the Tuffy account for a Clerk user and opens a session. Returns the session token. */
export function signInWithClerk(user: ClerkPerson): Promise<string> {
  // Anyone Clerk lets in may have an account; who may register is decided in Clerk.
  return signInWithSso({ autoCreate: true, trustEmail: false, allowedDomains: [] }, claimsFromClerk(user), 'clerk');
}
