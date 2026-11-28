# Clerk login

Tuffy can use [Clerk](https://clerk.com) for signing in and registering. It is optional and
switched on by two settings. Without them, Tuffy's own accounts and single sign-on
([sso.md](sso.md)) work as before.

## What it does

- The sign-in page shows Clerk's sign-in and sign-up form.
- The first time someone signs in, Tuffy makes its own account for them, linked to the
  Clerk user. Roles, permissions and the audit log work the same as for any other account.
- Everyone who registers is listed in your Clerk dashboard.
- Who may register (anyone, an allow list, a waiting list) is decided in Clerk, not in Tuffy.

## Set it up

1. In the Clerk dashboard, create an application (or pick one) and copy its two API keys.
2. Give them to the Tuffy server:

   ```
   CLERK_PUBLISHABLE_KEY=pk_...
   CLERK_SECRET_KEY=sk_...
   APP_URL=https://tuffy.example.com
   ```

   Locally they go in `.env.local`; with Docker Compose, in the `.env` file next to
   `docker-compose.yml`. `APP_URL` is the public address and is needed behind a proxy.
3. Restart Tuffy. The keys are read when the server starts, so one built image works for
   every installation.
4. In Clerk, require a verified email address (the default). Tuffy refuses a person whose
   email Clerk has not checked.

Use Clerk's development keys (`pk_test_`, `sk_test_`) while trying it and production keys
(`pk_live_`, `sk_live_`) on a real address; production keys need your own domain set up in Clerk.

## Good to know

- **Existing accounts.** A person whose verified Clerk email matches an existing Tuffy
  account gets that account. The password form is still at `/sign-in?password=1`.
- **The first account** on a new installation is always made with a password, so there is
  a way in if Clerk is unreachable.
- **A new person has no organisation.** After registering they can create one, or an
  administrator adds them to theirs by email.
- **Removing someone.** Deleting a user in Clerk stops new sign-ins. A session already open
  in Tuffy lasts until it ends (14 days at most) or the account is disabled in Tuffy.
- **Signing out** ends both the Tuffy and the Clerk session.

## Demo mode

For a public "come and try it" installation, also set:

```
DEMO_MODE=true
```

Then each person who registers:

- gets their own organisation, named after them, with the sample programme loaded;
- may create one project of their own next to the sample (an imported project counts);
- cannot create a second organisation;
- sees a notice at the top of every page that this is a demo and that data may be removed.

Visitors cannot see each other's organisations. The limits apply to everyone on the
installation, including you, so keep demo mode for the demo address only. Nothing is
removed automatically; clearing out old demo data is a database job you run yourself.
