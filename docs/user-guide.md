# User guide

Tuffy holds one programme per project. A project is organised into areas, shown in the
menu on the left; each area has tabs across the top.

| Area | Tabs |
|---|---|
| Overview | Summary, Dashboards, Status reports, Agents |
| Plan | Plan, Milestones, Dependencies |
| Scope | Scope, WRICEF, Change requests |
| RAID | Risks, Issues, Actions, Decisions |
| Governance | Quality gates, Meetings, Lessons learned |
| Delivery | Testing, Training, Cutover, Data migration |
| Money and people | Budget, Costs, Contracts, Resources |
| Documents | Documents |

Every list works the same way: figures at the top, a search box and a filter, a table
grouped by status or type, and **Export CSV** and **Export Excel**. Select a row to open
it. What you can change depends on your role.

**My work**, on the organisation's home page, gathers what is waiting for you across
projects: overdue items, items due this week, approvals, and your risks and issues.

## Project manager

- **Start a project.** New project asks for the type, dates and budget, then creates the
  phases, quality gates, a starter plan and the workstream list.
- **Plan.** Edit tasks in the table, or import a plan from Excel, CSV or MS Project XML.
  The Gantt chart is read-only. Set a baseline to see how far each task has slipped.
- **Weekly RAID review.** Work through Risks (the heat map filters the table), Issues,
  Actions (tick several and complete them together) and Decisions.
- **Gate criteria.** Each gate starts with criteria from the project type's template.
  They are a starting point: add, reword, reorder or remove them to fit your programme,
  until the gate has passed. After that the list is locked as a record of the decision.
- **Gates.** Mark criteria as met, then pass the gate. A gate cannot pass while a
  mandatory criterion is open, unless it passes with conditions. Passing moves the
  project to its next phase.
- **Budget.** Add budget lines by category. The forecast shows budget, actual, forecast
  at completion and variance, with the rows behind each figure.
- **Status report.** Generate one, write the commentary, then finalise it. A final report
  never changes.

## Executive sponsor

- **My work** shows the approvals waiting for you. Open one to approve, reject or ask for
  changes, with an optional comment.
- **Portfolio** shows every programme side by side: health, budget, schedule, risks,
  quality and people.
- **Quality gates.** You can pass, pass with conditions or fail a gate.

## Functional and technical leads

- **WRICEF.** Each object moves through six stages: functional spec, technical spec,
  development, unit test, integration test, acceptance test. The board shows one column
  per stage. Link a specification document and its stage follows the document's status.
- **Documents.** Add a document, then open it to add files. Each file is a new version.
- **Scope and change requests.** Record scope items; raise a change request with its
  budget and timeline impact, then send it for approval.

## Test manager and testers

- **Testing.** Create scenarios in a test cycle, then test cases under them. A tester
  records the result of the cases assigned to them.
- **A failed case** needs a description of what went wrong. **Raise an issue** creates a
  linked issue with the same priority.
- The coverage table shows which WRICEF objects no test case covers.
- **Import from Excel** on the test cases list reads an Excel or CSV file, one case per
  row. Download the template there for the columns. A scenario named in the file is
  created if it does not exist; rows with problems are listed and left out.

## Cutover manager

- **Cutover.** Generate the default runbook into an empty plan, add activities by hand,
  or use **Import from Excel**. Each activity has a planned start and end; in a file you
  can give a duration in hours instead of an end, and name a predecessor by its sequence
  number.
- **During a rehearsal or the cutover itself,** set an activity to In progress, then
  Completed; the times are stamped from your own clock. The table shows how late or early
  each activity is, and marks everything behind a late one.
- **A go/no-go checkpoint** cannot be completed without a named sign-off.

## Data migration lead

- **Data migration.** Add the objects to migrate, each with a record volume and an error
  rate target. Record a load for each cycle (mock 1 to 3, dress rehearsal, cutover) with
  the records extracted, loaded and rejected.

## Training lead

- **Training.** Add courses, the audiences who must take them and the sessions.
  Readiness is the share of people trained.

## Consultant

- You can edit the WRICEF objects you own, record results for test cases assigned to
  you, raise issues and actions, complete your own actions, and upload documents.

## Stakeholder and viewer

- A viewer reads everything. A stakeholder reads everything except money, and can raise
  risks, issues and actions.
