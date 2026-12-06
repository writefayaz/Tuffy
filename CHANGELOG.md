# Changelog

All notable changes to Tuffy are listed here. The project follows
[semantic versioning](https://semver.org/).

## Unreleased

First public version. Not yet tagged as 1.0.

### Added

- A limit on password sign-in: 5 failed tries for one email within 15 minutes, then a
  15-minute wait. Browser security headers on every response.
- Organisations, accounts, 13 roles and a permission matrix enforced on every change,
  with an audit log.
- Project wizard with templates for a new implementation, system conversion, upgrade,
  phased rollout and support contract.
- Plan with read-only Gantt chart, baseline, milestones, dependencies, and import from
  Excel, CSV and MS Project XML.
- RAID registers with risk heat map, risk-to-issue conversion and approvals.
- Quality gates, meetings and lessons learned.
- Scope register, change requests, WRICEF registry with a stage board, and a document
  register with file versions.
- Budget lines, cost log, resources with a monthly allocation grid, fixed-fee contracts,
  and a budget forecast.
- Testing, cutover runbook with live variance, data migration and training.
- Status reports with frozen snapshots, a portfolio view with manual exchange rates, and
  dashboards.
- Agents: gate readiness and cutover by rules; RAID, health and status report drafts by
  AI, off by default. An agent only proposes.
- A sample programme that fills every module.
- Single sign-on with OpenID Connect.
- Email notifications and a daily summary through any SMTP server.
- Gate criteria can be added, reworded, reordered and removed per project.
- Project export and import between installations.
- E-signature with one-time codes and a PDF certificate.
- Excel and CSV import for test cases and cutover activities.
- An administrator screen for changing project templates, per organisation.
- Sign-in and registration through Clerk, switched on by two settings.
- Demo mode: each person who registers gets their own organisation with the sample
  programme and may add one project of their own.

### Known gaps

- A project export does not include uploaded document files or signature requests.
- E-signature is a simple electronic signature, not a qualified one.
- Single sign-on has been tested against a stand-in provider, not yet against a real one.
- Dashboards have five widget types and no present mode.
- One language (English); all text is in a translation file.
