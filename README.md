# Tuffy

Open-source project management for SAP S/4HANA programmes, built around the SAP Activate
method.

> **Status: early development.** See "What works today".
>
> Tuffy is a community project. It is not an SAP product and is not affiliated with or
> endorsed by SAP SE.

## What works today

- Sign-in with email and password; the first account sets up the installation.
- Organisations, with a team and 13 roles.
- A four-step wizard that creates a project and seeds it: six SAP Activate phases spread
  over the project dates, six quality gates with 29 criteria, 24 starter tasks, seven
  milestones and a workstream list.
- A plan you can edit: tasks grouped by phase, milestones, a read-only Gantt chart at
  week, month or quarter scale, and a baseline that shows how far each task has slipped.
- Plan import from an Excel workbook, a CSV file or MS Project XML. You check the column
  matching and read a preview before anything is saved; rows with problems are listed
  and left out. An import can add to the plan or replace it.
- RAID registers: risks with a heat map and scoring, issues, actions and decisions, each
  with its own record numbers, filters, and export to CSV or Excel.
- A scope register, and change requests with budget and timeline impact. An approved
  change request raises the project's revised budget.
- A WRICEF registry with six stages per object (functional spec, technical spec,
  development, unit, integration and acceptance test), as a table or a board, with
  transport numbers. A linked specification document drives its stage.
- A document register with file upload and versions. Files are stored on disk.
- Task dependencies of four types with lag. Tuffy does not reschedule; it flags links whose
  dates conflict and draws all of them as arrows on the Gantt chart.
- Project templates for a new implementation, a system conversion and an upgrade, each
  with its own starter plan and gate criteria. Conversions and upgrades add registers
  for conversion runs, simplification items and custom code.
- An organisation can change its templates: the starter tasks, gate criteria, workstreams
  and modules a new project of each type begins with. The built-in ones stay as they are.
- Budget lines, a cost log, people with a monthly allocation grid, and fixed-fee
  contracts with payment milestones.
- A budget forecast: budget, actual, burn rate, forecast at completion and variance,
  by month and by category, with the rows behind each figure. Each cost is counted once.
  Budget health feeds the project's overall health.
- Testing: scenarios and test cases in six cycles, pass rate, a WRICEF coverage table,
  and one press to raise a linked issue from a failed case. Test cases and cutover
  activities can be imported from Excel or CSV.
- Cutover: a runbook with planned and actual times, live variance against the clock,
  delays that carry down the chain, go/no-go checkpoints that need a named sign-off,
  and a default 15-step runbook generated for the project type.
- Data migration: objects and their loads per cycle, with error rate against target.
- Training: courses, audiences and sessions, with readiness.
- Templates for a phased rollout (with a waves register) and a support contract (with a
  service-level register), next to new implementation, system conversion and upgrade.
- Status reports: generated from the project's figures, edited as a draft, then frozen.
  A final report never changes, whatever happens to the project afterwards.
- A portfolio view of every project you can open, with six tables (status, budget,
  schedule, RAID, quality, resources) and totals in the organisation's reporting
  currency, using exchange rates you enter by hand.
- Dashboards built from templates (executive, RAID, testing, cutover, budget) with five
  kinds of widget. Reports and dashboards print to PDF from the browser.
- Agents. Two work by rules and are always on: gate readiness and cutover slippage. Three
  use AI and are off by default: one reads meeting notes and proposes risks, issues,
  actions and decisions; one writes a health opinion; one drafts a status report. An AI
  agent only proposes, and a person accepts, edits or rejects each proposal.
- Single sign-on with OpenID Connect, set up per installation for your own identity
  provider. Password sign-in stays available.
- Email through any SMTP server: a message when something is assigned to you or needs
  your approval, and a daily summary of what is waiting. Each person can switch it off.
- Project export and import, to move a project between installations as one file.
- E-signature on gates, final status reports, change requests, documents and cutover
  checkpoints: a frozen copy with a fingerprint, a one-time code by email, and a PDF
  certificate filed in the document register.
- Risk-to-issue conversion, bulk completion of actions, and an approval flow for decisions.
- Quality gates: tailor each gate's criteria, mark them met, then pass, pass with
  conditions or fail. Passing moves
  the project to its next phase.
- Meetings and lessons learned.
- "My work": what is overdue, due this week, waiting for your approval, and yours to manage.
- Project settings: profile, phases, module switches and a project team in which one
  person may hold several roles.
- A permission matrix that the server enforces on every change, and an audit log of
  every change.
- "View as role", so an administrator can check what each role sees.
- Light and dark mode.

Still to come: see the [roadmap](ROADMAP.md).

## Guides

- [Install](docs/install.md)
- [Administrator guide](docs/admin-guide.md)
- [User guide, by role](docs/user-guide.md)
- [Single sign-on](docs/sso.md)
- [Email notifications](docs/email.md)
- [E-signature](docs/signatures.md)
- [Roadmap](ROADMAP.md) and [changelog](CHANGELOG.md)

## Run it

You need Docker.

```bash
docker compose up --build
```

Open http://localhost:3000 and create the first account. To use another port, set
`TUFFY_PORT`, for example `TUFFY_PORT=8080 docker compose up --build`.

If the build stops at `npm ci` with `ECONNRESET`, your network is dropping parallel
downloads. Download fewer packages at a time:

```bash
NPM_CI_FLAGS="--maxsockets=3" docker compose up --build
```

Uploaded documents are kept in the `tuffy-files` volume and everything else in the
`tuffy-db` volume. Back up both.

### AI agents (optional)

AI is off unless you turn it on in two places: set `ANTHROPIC_API_KEY` in the server's
environment, and switch AI on for the organisation under Administration, Settings. When
an AI agent runs, the notes you paste or the project's figures are sent to the Claude API
under your own key. Without the key, nothing is sent anywhere.

Before real use, read [SECURITY.md](SECURITY.md): set a database password and serve
Tuffy over https.

## Develop

See [CONTRIBUTING.md](CONTRIBUTING.md). In short:

```bash
npm install
cp .env.example .env.local
npm run db:migrate
npm run dev
```

## How it is built

| Part | Choice |
|---|---|
| App | Next.js 15 (App Router), React 19, TypeScript |
| Database | PostgreSQL 16, plain SQL migrations in `db/migrations` |
| Screens | UI5 Web Components for React, Horizon theme |
| Tests | Vitest: unit tests for the rules, database tests for the data layer |

Three ideas hold the code together:

1. **One permission check.** Every change goes through `requirePermission` in
   `src/server/permissions.ts`, driven by the role and permission tables.
2. **One audit helper.** Every change writes to the audit log in the same transaction.
3. **Templates are data.** Method content is seed rows, so it can be changed without
   changing code.

## Licence

[Apache License 2.0](LICENSE). If you redistribute Tuffy, changed or not, keep the
`LICENSE` and `NOTICE` files. The name "Tuffy" is not covered by the licence: a fork
needs its own name.

SAP, S/4HANA and SAP Activate are trademarks or registered trademarks of SAP SE.
