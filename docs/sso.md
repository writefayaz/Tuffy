# Single sign-on

Tuffy can let people sign in through your organisation's identity provider, using OpenID
Connect. It works with any provider that supports the standard, including Microsoft Entra
ID, Okta, Google Workspace and Keycloak. Password sign-in keeps working alongside it.

Single sign-on is set up once per installation, by whoever runs the server.

## 1. Register Tuffy at your identity provider

Create an application (often called a "web app" or "OIDC client") with:

| Setting | Value |
|---|---|
| Type | Web application, authorisation code flow |
| Redirect URI | `https://YOUR-TUFFY-ADDRESS/api/auth/sso/callback` |
| Scopes | `openid`, `email`, `profile` |

Note the **issuer address**, the **client ID** and a **client secret**.

Where to find the issuer address:

| Provider | Issuer address |
|---|---|
| Microsoft Entra ID | `https://login.microsoftonline.com/YOUR-TENANT-ID/v2.0` |
| Okta | `https://YOUR-DOMAIN.okta.com` (or your custom authorisation server) |
| Google Workspace | `https://accounts.google.com` |
| Keycloak | `https://YOUR-HOST/realms/YOUR-REALM` |

The issuer is right when `ISSUER/.well-known/openid-configuration` opens in a browser and
shows a page of settings.

## 2. Give Tuffy the settings

Set these as environment variables, or in the `.env` file next to `docker-compose.yml`,
then restart Tuffy.

| Setting | Needed | What it is |
|---|---|---|
| `APP_URL` | Yes | The public address of Tuffy, for example `https://tuffy.example.com` |
| `OIDC_ISSUER` | Yes | The issuer address from step 1 |
| `OIDC_CLIENT_ID` | Yes | The client ID |
| `OIDC_CLIENT_SECRET` | Yes | The client secret |
| `OIDC_NAME` | No | The label on the button, for example `Contoso`. Shown as "Sign in with Contoso" |
| `OIDC_AUTO_CREATE` | No | `true` creates an account for anyone who signs in and has none. Default: off |
| `OIDC_ALLOWED_DOMAINS` | No | Only these email domains may sign in, for example `contoso.com,contoso.ae` |
| `OIDC_TRUST_EMAIL` | No | `true` matches accounts by email even when the provider does not confirm the email is verified. See below |

When all four needed settings are present, the sign-in page shows the button.

## How people are matched to accounts

1. The first time someone signs in, Tuffy looks for an account with the same email
   address and links it to their identity at the provider.
2. From then on they are recognised by the provider's own id for them, so a later change
   of email address does not matter.
3. If there is no account with that email, they are refused, unless `OIDC_AUTO_CREATE` is
   `true`. A new account belongs to no organisation until an administrator adds it.

So the usual way to work is: an administrator adds a person under Administration, Team,
with their work email, and the person then signs in with single sign-on.

### Unverified email addresses

Matching by email is only safe when the provider vouches for the address. Tuffy links by
email only if the provider sends `email_verified: true`.

**Microsoft Entra ID does not send that claim.** For Entra, set `OIDC_TRUST_EMAIL=true`,
and make sure the `email` claim comes from a field users cannot edit themselves. In a
normal single-tenant setup, where your administrators control the directory, that is the
case. Do not set it for a multi-tenant application or a provider where people can set
their own email without verification.

To restrict sign-in further, set `OIDC_ALLOWED_DOMAINS`.

## Things to know

- The **first account** on an installation is always created with a password, so there
  is a way in if the identity provider is unavailable.
- Tuffy does not sign people out at the provider, and does not read groups or roles from
  it. Roles are given inside Tuffy.
- Removing someone at the provider stops new sign-ins. An open session in Tuffy lasts up
  to 14 days; to end it at once, remove the person from the team in Tuffy.
- An account created by single sign-on has no usable password.

## If it does not work

| Message | Likely cause |
|---|---|
| The identity provider could not be reached | Wrong `OIDC_ISSUER`, or the server cannot reach it |
| Single sign-on did not complete | Wrong client secret, or the redirect URI at the provider does not match `APP_URL` exactly |
| The sign-in took too long | The browser blocked the cookie, or more than 10 minutes passed |
| You have no account here yet | Add the person in Tuffy, or set `OIDC_AUTO_CREATE=true` |
| The identity provider has not confirmed your email address | See "Unverified email addresses" above |

The server log has the precise reason for a refused sign-in.
