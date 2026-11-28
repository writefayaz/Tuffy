// Single sign-on, tested end to end against a small stand-in identity provider that runs
// inside the test: it serves discovery, signing keys and a token endpoint, and signs real
// ID tokens. Nothing here talks to a real provider.
import { createHash, randomUUID } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../scripts/migrate.mjs';
import { actorFromToken } from '@/server/accounts';
import { closePool, pool } from '@/server/db';
import { beginSso, readCallback, signInWithSso, ssoSettings, type SsoClaims, type SsoSettings } from '@/server/sso';

const url = process.env.TEST_DATABASE_URL;
const suite = url ? describe : describe.skip;

let server: Server;
let issuer: string;
let settings: SsoSettings;
/** What the stand-in provider will say about the person who "signs in" next. */
let person: Record<string, unknown> = {};
/** Lets a test make the provider misbehave. */
let tamper: (claims: Record<string, unknown>) => Record<string, unknown> = (c) => c;
const codes = new Map<string, { nonce: string; challenge: string }>();

suite('single sign-on', () => {
  beforeAll(async () => {
    await migrate(url);
    process.env.DATABASE_URL = url;
    const { publicKey, privateKey } = await generateKeyPair('RS256');
    const jwk = { ...(await exportJWK(publicKey)), kid: 'test-key', alg: 'RS256', use: 'sig' };
    server = createServer(async (req, res) => {
      const json = (body: unknown) => {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify(body));
      };
      if (req.url === '/.well-known/openid-configuration') {
        return json({
          issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, jwks_uri: `${issuer}/jwks`,
          response_types_supported: ['code'], subject_types_supported: ['public'], id_token_signing_alg_values_supported: ['RS256'],
          token_endpoint_auth_methods_supported: ['client_secret_post', 'client_secret_basic'],
        });
      }
      if (req.url === '/jwks') return json({ keys: [jwk] });
      if (req.url === '/token' && req.method === 'POST') {
        let body = '';
        for await (const chunk of req) body += chunk;
        const form = new URLSearchParams(body);
        const grant = codes.get(form.get('code') ?? '');
        // PKCE: the verifier sent now must hash to the challenge sent at the start.
        const challenge = createHash('sha256').update(form.get('code_verifier') ?? '').digest('base64url');
        if (!grant || challenge !== grant.challenge) {
          res.statusCode = 400;
          return json({ error: 'invalid_grant' });
        }
        const claims = tamper({ iss: issuer, aud: 'tuffy-client', nonce: grant.nonce, ...person });
        const idToken = await new SignJWT(claims).setProtectedHeader({ alg: 'RS256', kid: 'test-key' }).setIssuedAt().setExpirationTime('5m').sign(privateKey);
        return json({ access_token: 'unused', token_type: 'Bearer', id_token: idToken });
      }
      res.statusCode = 404;
      res.end();
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    settings = ssoSettings({
      OIDC_ISSUER: issuer, OIDC_CLIENT_ID: 'tuffy-client', OIDC_CLIENT_SECRET: 'test-secret-not-real', APP_URL: 'https://tuffy.example.test/',
    })!;
  });

  afterAll(async () => {
    await new Promise((resolve) => server.close(resolve));
    await closePool();
  });

  /** Plays the browser and the provider: starts a sign-in, "logs in" as `person`, and comes back. */
  async function roundTrip(change: (callback: URL, pending: { state: string; nonce: string; verifier: string }) => void = () => undefined): Promise<SsoClaims> {
    const { url: authorize, pending } = await beginSso(settings);
    const asked = new URL(authorize).searchParams;
    const code = randomUUID();
    codes.set(code, { nonce: asked.get('nonce')!, challenge: asked.get('code_challenge')! });
    const callback = new URL(`http://internal:3000/api/auth/sso/callback?code=${code}&state=${asked.get('state')}`);
    change(callback, pending);
    return readCallback(settings, callback, pending);
  }
  const mail = () => `${randomUUID()}@example.test`;
  const addUser = async (email: string, disabled = false) =>
    (await pool().query(`INSERT INTO app_user (email, name, password_hash, disabled) VALUES ($1, 'Existing Person', 'x', $2) RETURNING id`, [email, disabled])).rows[0].id as string;

  it('reads its settings from the environment, and is off when any are missing', () => {
    expect(ssoSettings({})).toBeNull();
    expect(ssoSettings({ OIDC_ISSUER: 'https://idp', OIDC_CLIENT_ID: 'a', OIDC_CLIENT_SECRET: 'b' })).toBeNull();
    expect(settings).toMatchObject({ appUrl: 'https://tuffy.example.test', autoCreate: false, trustEmail: false, allowedDomains: [], name: 'single sign-on' });
    const more = ssoSettings({ OIDC_ISSUER: 'https://idp', OIDC_CLIENT_ID: 'a', OIDC_CLIENT_SECRET: 'b', APP_URL: 'https://t', OIDC_NAME: 'Contoso', OIDC_AUTO_CREATE: 'true', OIDC_ALLOWED_DOMAINS: 'Contoso.com, example.org' });
    expect(more).toMatchObject({ name: 'Contoso', autoCreate: true, allowedDomains: ['contoso.com', 'example.org'] });
  });

  it('sends the browser to the provider with PKCE, state and nonce, and our public address', async () => {
    const { url: authorize, pending } = await beginSso(settings);
    const u = new URL(authorize);
    expect(u.origin + u.pathname).toBe(`${issuer}/authorize`);
    expect(Object.fromEntries(u.searchParams)).toMatchObject({
      client_id: 'tuffy-client', response_type: 'code', scope: 'openid email profile', code_challenge_method: 'S256',
      redirect_uri: 'https://tuffy.example.test/api/auth/sso/callback', state: pending.state, nonce: pending.nonce,
    });
    expect(u.searchParams.get('code_challenge')).toBe(createHash('sha256').update(pending.verifier).digest('base64url'));
  });

  it('accepts a correct answer from the provider and reads who it is', async () => {
    person = { sub: 'abc-123', email: 'Anna.Lee@Example.test', email_verified: true, name: 'Anna Lee' };
    expect(await roundTrip()).toEqual({ issuer, subject: 'abc-123', email: 'anna.lee@example.test', emailVerified: true, name: 'Anna Lee' });
  });

  it('refuses an answer that does not belong to this sign-in', async () => {
    person = { sub: 'abc-123', email: 'anna@example.test', email_verified: true };
    const refused = { key: 'error.ssoFailed' };
    await expect(roundTrip((callback) => callback.searchParams.set('state', 'someone-elses'))).rejects.toMatchObject(refused);
    await expect(roundTrip((_, pending) => { pending.verifier = 'x'.repeat(43); })).rejects.toMatchObject(refused);
    await expect(roundTrip((_, pending) => { pending.nonce = 'different'; })).rejects.toMatchObject(refused);
    await expect(roundTrip((callback) => callback.searchParams.set('code', 'made-up'))).rejects.toMatchObject(refused);
    // A token meant for another application, or from another issuer, is refused too.
    tamper = (c) => ({ ...c, aud: 'another-app' });
    await expect(roundTrip()).rejects.toMatchObject(refused);
    tamper = (c) => ({ ...c, iss: 'https://evil.example' });
    await expect(roundTrip()).rejects.toMatchObject(refused);
    tamper = (c) => c;
  });

  const claims = (more: Partial<SsoClaims> = {}): SsoClaims => ({ issuer, subject: randomUUID(), email: mail(), emailVerified: true, name: 'New Person', ...more });

  it('does not create accounts unless that is switched on', async () => {
    const c = claims();
    await expect(signInWithSso(settings, c)).rejects.toMatchObject({ key: 'error.ssoNoAccount' });
    const token = await signInWithSso({ ...settings, autoCreate: true }, c);
    expect(await actorFromToken(token)).toMatchObject({ email: c.email, name: 'New Person' });
    // The new account cannot be signed in to with a password.
    const { signIn } = await import('@/server/accounts');
    await expect(signIn(c.email!, '')).rejects.toMatchObject({ key: 'error.signInFailed' });
  });

  it('links to an existing account by email only when the email can be trusted', async () => {
    const email = mail();
    const userId = await addUser(email);
    const c = claims({ email, emailVerified: false });
    await expect(signInWithSso(settings, c)).rejects.toMatchObject({ key: 'error.ssoEmailUnverified' });
    await expect(signInWithSso({ ...settings, autoCreate: true }, c)).rejects.toMatchObject({ key: 'error.ssoEmailUnverified' });
    expect((await actorFromToken(await signInWithSso({ ...settings, trustEmail: true }, c)))!.userId).toBe(userId);

    const other = mail();
    const otherId = await addUser(other);
    expect((await actorFromToken(await signInWithSso(settings, claims({ email: other }))))!.userId).toBe(otherId);
  });

  it('recognises a linked person by the provider id afterwards, whatever email arrives', async () => {
    const email = mail();
    const userId = await addUser(email);
    const subject = randomUUID();
    await signInWithSso(settings, claims({ subject, email }));
    const later = await signInWithSso(settings, claims({ subject, email: mail(), emailVerified: false }));
    expect((await actorFromToken(later))!.userId).toBe(userId);
    // The same id at a different provider is a different person.
    await expect(signInWithSso(settings, claims({ issuer: 'https://other-idp.example', subject, email: null }))).rejects.toMatchObject({ key: 'error.ssoNoEmail' });
  });

  it('applies the domain list and refuses disabled accounts', async () => {
    const limited = { ...settings, autoCreate: true, allowedDomains: ['contoso.test'] };
    await expect(signInWithSso(limited, claims())).rejects.toMatchObject({ key: 'error.ssoDomain' });
    await expect(signInWithSso(limited, claims({ email: null }))).rejects.toMatchObject({ key: 'error.ssoDomain' });
    expect(await signInWithSso(limited, claims({ email: `${randomUUID()}@contoso.test` }))).toBeTruthy();
    const email = mail();
    await addUser(email, true);
    await expect(signInWithSso(settings, claims({ email }))).rejects.toMatchObject({ key: 'error.signInFailed' });
  });
});
