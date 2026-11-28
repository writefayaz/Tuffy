# Contributing to Tuffy

Thank you for helping. Tuffy is built for people who run SAP S/4HANA programmes, and
contributions from people who do that work are especially welcome: template content,
wording, and reports of where the tool does not match how projects are really run.

## Getting set up

You need Node.js 20 or newer and PostgreSQL 16.

1. `npm install`
2. Create two empty databases, for example `tuffy_dev` and `tuffy_test`.
3. Copy `.env.example` to `.env.local` and adjust the connection strings.
4. `npm run db:migrate`
5. `npm run dev`, then open http://localhost:3000 and create the first account.

Before you open a pull request:

- `npm run lint`
- `npm run typecheck`
- `TEST_DATABASE_URL=postgres://localhost:5432/tuffy_test npm test`

The database tests wipe the database named in `TEST_DATABASE_URL`. Never point it at
data you want to keep.

## Rules of the codebase

- **Permissions live in the data layer.** Every function in `src/server` that changes
  data calls `requirePermission` first. Screens only hide what the server would refuse.
- **Every write is audited.** Call `audit()` in the same transaction as the change.
- **Templates are data.** Phases, gates, criteria and starter tasks are rows in
  `db/migrations`, not code.
- **Migrations are append-only.** Add a new numbered file; never edit a released one.
- **No screen text in code.** Add it to `src/i18n/en.json` and use `t()`.
- **Test the rules.** Calculations and permission rules get unit tests.

## Content you may not contribute

Tuffy is an independent project. Please do not add:

- Text, task lists, accelerators or templates copied from SAP's own materials, or from any
  commercial product. Phase names of the SAP Activate method are fine; the wording of
  tasks and criteria must be your own.
- SAP logos, the Joule name or logo, or anything that makes Tuffy look like an SAP product.
- Code or assets owned by your employer, unless you have permission to publish them.

## Sign your work

Tuffy uses the [Developer Certificate of Origin](https://developercertificate.org/).
Add a sign-off line to every commit with `git commit -s`. It states that you wrote the
change or have the right to submit it under the Apache 2.0 licence.

## Reporting security problems

Please do not open a public issue. See [SECURITY.md](SECURITY.md).
