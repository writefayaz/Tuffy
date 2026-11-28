import { randomBytes } from 'node:crypto';
import * as oidc from 'openid-client';
import { createSession, normaliseEmail } from './accounts';
import { audit } from './audit';
import { one, tx } from './db';
import { AppError } from './errors';
import { hashPassword } from './passwords';

// Single sign-on with OpenID Connect. Each installation points Tuffy at its own identity
// provider (Microsoft Entra ID, Okta, Google, Keycloak, ...) through environment settings.
// The flow is the authorisation code flow with PKCE; the library checks the signature,
// issuer, audience, expiry, state and nonce of what comes back.

export interface SsoSettings {
  issuer: string;
  clientId: string;
  clientSecret: string;
  /** The public address of this installation, for example https://tuffy.example.com */
  appUrl: string;
  /** The label on the sign-in button. */
  name: string;
  /** Create an account for someone who signs in and has none. */
  autoCreate: boolean;
  /** Link to an existing account by email even when the provider does not say the email is verified. */
  trustEmail: boolean;
  /** If set, only people whose email is in one of these domains may sign in. */
  allowedDomains: string[];
}

/** Reads the settings from the environment. Null when single sign-on is not set up. */
export function ssoSettings(env: Record<string, string | undefined> = process.env): SsoSettings | null {
  const { OIDC_ISSUER, OIDC_CLIENT_ID, OIDC_CLIENT_SECRET, APP_URL } = env;
  if (!OIDC_ISSUER || !OIDC_CLIENT_ID || !OIDC_CLIENT_SECRET || !APP_URL) return null;
  return {
    issuer: OIDC_ISSUER,
    clientId: OIDC_CLIENT_ID,
    clientSecret: OIDC_CLIENT_SECRET,
    appUrl: APP_URL.replace(/\/+$/, ''),
    name: env.OIDC_NAME?.trim() || 'single sign-on',
    autoCreate: env.OIDC_AUTO_CREATE === 'true',
    trustEmail: env.OIDC_TRUST_EMAIL === 'true',
    allowedDomains: (env.OIDC_ALLOWED_DOMAINS ?? '').split(',').map((d) => d.trim().toLowerCase()).filter(Boolean),
  };
}

export const redirectUri = (settings: SsoSettings) => `${settings.appUrl}/api/auth/sso/callback`;

const configs = new Map<string, Promise<oidc.Configuration>>();

/** Fetches the provider's own description of itself once, and keeps it. */
function providerConfig(settings: SsoSettings): Promise<oidc.Configuration> {
  const key = `${settings.issuer}|${settings.clientId}`;
  if (!configs.has(key)) {
    const issuer = new URL(settings.issuer);
    // Plain http is accepted only for a provider on this machine, which is how tests and local trials run.
    const local = issuer.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(issuer.hostname);
    const loading = oidc.discovery(issuer, settings.clientId, settings.clientSecret, undefined, local ? { execute: [oidc.allowInsecureRequests] } : undefined);
    // A failed lookup must not be remembered, or one outage would break sign-in until a restart.
    loading.catch(() => configs.delete(key));
    configs.set(key, loading);
  }
  return configs.get(key)!;
}

/** What the browser must hand back at the end, kept in a short-lived cookie. */
export interface SsoPending {
  state: string;
  nonce: string;
  verifier: string;
}

/** Starts a sign-in: where to send the browser, and what to remember until it returns. */
export async function beginSso(settings: SsoSettings): Promise<{ url: string; pending: SsoPending }> {
  const config = await providerConfig(settings).catch(() => {
    throw new AppError('error.ssoUnavailable', 502);
  });
  const pending = { state: oidc.randomState(), nonce: oidc.randomNonce(), verifier: oidc.randomPKCECodeVerifier() };
  const url = oidc.buildAuthorizationUrl(config, {
    redirect_uri: redirectUri(settings),
    scope: 'openid email profile',
    code_challenge: await oidc.calculatePKCECodeChallenge(pending.verifier),
    code_challenge_method: 'S256',
    state: pending.state,
    nonce: pending.nonce,
  });
  return { url: url.href, pending };
}

export interface SsoClaims {
  issuer: string;
  subject: string;
  email: string | null;
  emailVerified: boolean;
  name: string | null;
}

/** Finishes a sign-in: exchanges the code, checks the answer and returns who the provider says this is. */
export async function readCallback(settings: SsoSettings, callbackUrl: URL, pending: SsoPending): Promise<SsoClaims> {
  const config = await providerConfig(settings).catch(() => {
    throw new AppError('error.ssoUnavailable', 502);
  });
  // The provider redirected to our public address; check against that, not the internal one the server sees.
  const current = new URL(redirectUri(settings));
  current.search = callbackUrl.search;
  let claims: oidc.IDToken | undefined;
  try {
    const tokens = await oidc.authorizationCodeGrant(config, current, {
      pkceCodeVerifier: pending.verifier,
      expectedState: pending.state,
      expectedNonce: pending.nonce,
      idTokenExpected: true,
    });
    claims = tokens.claims();
  } catch (err) {
    console.error('Single sign-on callback refused:', err instanceof Error ? err.message : err);
    throw new AppError('error.ssoFailed', 401);
  }
  if (!claims?.sub) throw new AppError('error.ssoFailed', 401);
  const email = typeof claims.email === 'string' && claims.email.includes('@') ? normaliseEmail(claims.email) : null;
  const name = typeof claims.name === 'string' && claims.name.trim() ? claims.name.trim().slice(0, 120) : null;
  return { issuer: String(claims.iss), subject: claims.sub, email, emailVerified: claims.email_verified === true, name };
}

/**
 * Finds or creates the account for someone the provider has vouched for, and opens a
 * session. Order: the stored link to this provider identity; else an existing account with
 * the same email, if that email can be trusted; else a new account, if that is allowed.
 */
export async function signInWithSso(
  settings: Pick<SsoSettings, 'autoCreate' | 'trustEmail' | 'allowedDomains'>,
  claims: SsoClaims,
  via: 'sso' | 'clerk' = 'sso',
): Promise<string> {
  if (settings.allowedDomains.length > 0) {
    const domain = claims.email?.split('@')[1] ?? '';
    if (!settings.allowedDomains.includes(domain)) throw new AppError('error.ssoDomain', 403);
  }
  return tx(async (db) => {
    let user = await one<{ id: string; disabled: boolean }>(
      db,
      'SELECT u.id, u.disabled FROM user_identity i JOIN app_user u ON u.id = i.user_id WHERE i.issuer = $1 AND i.subject = $2',
      [claims.issuer, claims.subject],
    );
    if (!user) {
      if (!claims.email) throw new AppError('error.ssoNoEmail', 403);
      const existing = await one<{ id: string; disabled: boolean }>(db, 'SELECT id, disabled FROM app_user WHERE lower(email) = $1', [claims.email]);
      if (existing) {
        // Linking by an unverified email would let someone claim another person's account.
        if (!claims.emailVerified && !settings.trustEmail) throw new AppError('error.ssoEmailUnverified', 403);
        user = existing;
      } else {
        if (!settings.autoCreate) throw new AppError('error.ssoNoAccount', 403);
        if (!claims.emailVerified && !settings.trustEmail) throw new AppError('error.ssoEmailUnverified', 403);
        // The account has no usable password: its hash is of random bytes nobody knows.
        const created = await one<{ id: string }>(
          db,
          'INSERT INTO app_user (email, name, password_hash) VALUES ($1, $2, $3) RETURNING id',
          [claims.email, claims.name ?? claims.email.split('@')[0], await hashPassword(randomBytes(32).toString('base64url'))],
        );
        await audit(db, { userId: created!.id }, { orgId: null, action: 'created', entityType: 'user', entityId: created!.id, label: claims.name ?? claims.email, details: { via } });
        user = { id: created!.id, disabled: false };
      }
      await db.query('INSERT INTO user_identity (issuer, subject, user_id) VALUES ($1, $2, $3)', [claims.issuer, claims.subject, user.id]);
    }
    if (user.disabled) throw new AppError('error.signInFailed', 401);
    await audit(db, { userId: user.id }, { orgId: null, action: 'login', entityType: 'user', entityId: user.id, details: { via } });
    return createSession(db, user.id);
  });
}
