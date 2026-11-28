# Administrator guide

This guide is for the person who looks after a Tuffy installation or an organisation in it.

## People and roles

Open **Administration**, then **Team**. Add a person with a name, an email and a role.

There are 13 roles. A person has one role in the organisation, and may hold several roles
on a single project; their permissions on that project are all of them together.

| Role | In short |
|---|---|
| Admin | Everything, including organisation settings and the audit log |
| Project manager | Everything inside projects |
| Executive sponsor | Approves decisions and change requests, decides gates |
| Functional lead, Technical lead | Plan, WRICEF, documents, testing, RAID |
| Test manager | Testing, RAID |
| Data migration lead | Data migration, RAID |
| Cutover manager | Cutover, RAID |
| Training lead | Training, RAID |
| Change manager | Change requests, RAID |
| Consultant | Own WRICEF objects, own test cases, issues, actions, document upload |
| Viewer | Reads everything, including the budget |
| Stakeholder | Reads, raises risks, issues and actions; cannot see money |

Admin, Project manager and Executive sponsor reach every project. Everyone else sees only
the projects they have been added to, under the project's **Settings**, **Team**.

**Roles** in Administration shows the full permission matrix. **View as role**, at the
top of every page, lets an administrator see the application as another role would.

## The audit log

**Administration**, **Audit** lists every change: who, when, what kind of record and what
changed. It can be filtered by person, record type and kind of change. Nothing can be saved in
Tuffy without an audit entry.

## Organisation settings

- **Reporting currency.** The currency the portfolio adds projects up in.
- **Exchange rates.** On the **Portfolio** page, at the bottom. Rates are entered by
  hand with an "as of" date; there are no live rates. A project whose currency has no
  rate is left out of the totals and named.
- **AI.** Off by default. See below.

## Project templates

A template is what a new project of a type starts with. **Administration → Project
templates** lists the project types. Open one to change:

- **Starter tasks and milestones**, per phase. Start and end are a share of the phase from
  0 to 100, so the dates follow whatever dates a project is given. A milestone is one day.
- **Gate criteria**, per quality gate.
- **Workstreams.**
- **Modules** that are switched on at the start.

The phases and the quality gates themselves are fixed.

What to know:

- A change applies to projects created afterwards in your organisation. Existing projects
  do not change, and other organisations on the same installation are not affected.
- The first save makes your organisation its own copy of the template. **Go back to the
  built-in template** throws the copy away; projects already made from it keep what they have.
- The **Custom** type starts with no tasks until you add some.
- Changing a template needs the right to manage organisation settings. Each save is in the
  audit log.

## Project settings

In a project, **Settings** holds the profile, the phases, the module switches and the
team. Switching a module off hides its tab; the data stays.

## AI agents

AI needs two things: `ANTHROPIC_API_KEY` in the server's environment, and the AI switch
in the organisation's settings. When an AI agent runs, the notes pasted into it or the
project's figures, budget included, are sent to the Claude API under your key.

An AI agent can only propose. Each proposal waits in the project's **Agents** tab until a
person accepts, edits or rejects it, and accepting needs the same permission as creating
that record by hand.

## Moving a project to another installation

**Export.** In the project, open **Settings**. At the bottom of **Profile**, choose
**Download the export file**. You need to be able to edit the project and see its budget.

**Import.** On the **Projects** page of the organisation that should receive it, choose
**Import a project** and pick the file. You need to be able to create projects. The
import always creates a new project; it never changes an existing one.

What moves: the project's settings, phases, plan and dependencies, gates and criteria,
every register (RAID, scope, change requests, WRICEF, documents, testing, cutover, data
migration, training, budget, costs, resources, contracts), status reports and shared
dashboards.

What does not move:

- **Uploaded document files.** The document records arrive with no files; add them again.
- **The audit log**, agent runs and proposals, signature requests, and private dashboards.
- **The project team.** The person importing becomes the project's manager.

People are matched by email address to members of the receiving organisation. A record
that pointed at someone who is not a member arrives with nobody assigned.

Record numbers take the receiving organisation's short code, and numbering carries on
from where it stopped. If the project's code is already used, the next free code is given.

The export file holds budget figures and the names and email addresses of the people the
records mention. Treat it as you would the project itself.

## Backups

Back up the database and the uploaded files together. With Docker Compose these are the
volumes `tuffy-db` and `tuffy-files`.
