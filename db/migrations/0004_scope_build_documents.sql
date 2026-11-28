-- Phase 2: scope, change requests, WRICEF objects, documents, task dependencies, and the
-- registers and templates for system conversions and upgrades.

-- ---------------------------------------------------------------- modules
-- Some modules only make sense for certain project types, so a module now carries its
-- own default and a template may override it.
ALTER TABLE module ADD COLUMN default_enabled boolean NOT NULL DEFAULT true;

INSERT INTO module (key, sort, area, can_disable, default_enabled) VALUES
  ('changes',              22, 'scope',    true, true),
  ('conversion_runs',      54, 'delivery', true, false),
  ('simplification_items', 55, 'delivery', true, false),
  ('custom_code',          56, 'delivery', true, false);

CREATE TABLE template_module_default (
  variant_key text NOT NULL REFERENCES template_variant (key) ON DELETE CASCADE,
  module_key  text NOT NULL REFERENCES module (key) ON DELETE CASCADE,
  enabled     boolean NOT NULL,
  PRIMARY KEY (variant_key, module_key)
);

-- Projects that already exist get the new modules with their plain defaults.
INSERT INTO project_module (project_id, module_key, enabled)
SELECT p.id, m.key, m.default_enabled
FROM project p CROSS JOIN module m
WHERE m.key IN ('changes', 'conversion_runs', 'simplification_items', 'custom_code')
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------- permission
INSERT INTO permission (key, group_key, sort) VALUES ('conversion.edit', 'delivery', 107);
INSERT INTO role_permission (role_key, permission_key)
SELECT r, 'conversion.edit'
FROM unnest(ARRAY['admin', 'project_manager', 'functional_lead', 'technical_lead', 'cutover_manager']) AS r;

-- ---------------------------------------------------------------- scope
CREATE TABLE scope_item (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no     text,
  title         text NOT NULL,
  detail        text,
  category      text NOT NULL DEFAULT 'in_scope',
  priority      text NOT NULL DEFAULT 'must_have',
  status        text NOT NULL DEFAULT 'pending_review',
  workstream_id uuid REFERENCES project_workstream (id) ON DELETE SET NULL,
  domain        text,
  -- True for items agreed at the start; false for items added later.
  in_baseline   boolean NOT NULL DEFAULT false,
  created_by    uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz
);
CREATE INDEX scope_item_project_idx ON scope_item (project_id);

CREATE TABLE change_request (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id           uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no            text,
  title                text NOT NULL,
  description          text NOT NULL,
  change_type          text NOT NULL,
  status               text NOT NULL DEFAULT 'draft',
  priority             text NOT NULL DEFAULT 'medium',
  requested_by_user_id uuid REFERENCES app_user (id) ON DELETE SET NULL,
  requested_date       date,
  workstream_id        uuid REFERENCES project_workstream (id) ON DELETE SET NULL,
  -- Money in the project currency; either figure may be negative.
  budget_impact        numeric(16, 2),
  timeline_impact_days int,
  impact_description   text,
  decision_id          uuid REFERENCES decision (id) ON DELETE SET NULL,
  scope_item_id        uuid REFERENCES scope_item (id) ON DELETE SET NULL,
  task_id              uuid REFERENCES task (id) ON DELETE SET NULL,
  approved_by_user_id  uuid REFERENCES app_user (id) ON DELETE SET NULL,
  approved_date        date,
  -- Shared approval flow, the same columns as on a decision.
  approver_user_id     uuid REFERENCES app_user (id) ON DELETE SET NULL,
  approval_status      text CHECK (approval_status IN ('pending', 'approved', 'rejected', 'changes_requested')),
  approval_comment     text,
  approval_requested_by uuid REFERENCES app_user (id) ON DELETE SET NULL,
  approval_at          timestamptz,
  created_by           uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz
);
CREATE INDEX change_request_project_idx ON change_request (project_id);

-- ---------------------------------------------------------------- documents
CREATE TABLE document (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id       uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no        text,
  title            text NOT NULL,
  doc_type         text NOT NULL,
  status           text NOT NULL DEFAULT 'draft',
  workstream_id    uuid REFERENCES project_workstream (id) ON DELETE SET NULL,
  phase_id         uuid REFERENCES phase (id) ON DELETE SET NULL,
  author_user_id   uuid REFERENCES app_user (id) ON DELETE SET NULL,
  reviewer_user_id uuid REFERENCES app_user (id) ON DELETE SET NULL,
  task_id          uuid REFERENCES task (id) ON DELETE SET NULL,
  notes            text,
  -- The number of the newest file; 0 while no file has been added.
  version          int NOT NULL DEFAULT 0,
  created_by       uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz
);
CREATE INDEX document_project_idx ON document (project_id);

-- One row per file added to a document. Files themselves live in the storage folder.
CREATE TABLE document_version (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES document (id) ON DELETE CASCADE,
  version     int  NOT NULL,
  file_name   text NOT NULL,
  size_bytes  bigint NOT NULL,
  sha256      text NOT NULL,
  -- Where the file sits under the storage folder. Never built from the file's own name.
  storage_key text NOT NULL,
  note        text,
  uploaded_by uuid REFERENCES app_user (id) ON DELETE SET NULL,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_id, version)
);

-- ---------------------------------------------------------------- WRICEF objects
CREATE TABLE build_object (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id         uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no          text,
  title              text NOT NULL,
  object_type        text NOT NULL,
  workstream_id      uuid REFERENCES project_workstream (id) ON DELETE SET NULL,
  complexity         text NOT NULL DEFAULT 'medium',
  priority           text NOT NULL DEFAULT 'medium',
  functional_owner_user_id uuid REFERENCES app_user (id) ON DELETE SET NULL,
  technical_owner_user_id  uuid REFERENCES app_user (id) ON DELETE SET NULL,
  task_id            uuid REFERENCES task (id) ON DELETE SET NULL,
  -- Six stages, each with its own status.
  fs_status          text NOT NULL DEFAULT 'not_started',
  ts_status          text NOT NULL DEFAULT 'not_started',
  dev_status         text NOT NULL DEFAULT 'not_started',
  ut_status          text NOT NULL DEFAULT 'not_started',
  it_status          text NOT NULL DEFAULT 'not_started',
  uat_status         text NOT NULL DEFAULT 'not_started',
  -- Once a specification document is linked, its stage follows the document's status.
  fs_document_id     uuid REFERENCES document (id) ON DELETE SET NULL,
  ts_document_id     uuid REFERENCES document (id) ON DELETE SET NULL,
  transport_dev      text,
  transport_qa       text,
  transport_prod     text,
  notes              text,
  created_by         uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz
);
CREATE INDEX build_object_project_idx ON build_object (project_id);

-- ---------------------------------------------------------------- dependencies
CREATE TABLE task_dependency (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id     uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no      text,
  predecessor_id uuid NOT NULL REFERENCES task (id) ON DELETE CASCADE,
  successor_id   uuid NOT NULL REFERENCES task (id) ON DELETE CASCADE,
  dep_type       text NOT NULL DEFAULT 'fs' CHECK (dep_type IN ('fs', 'ss', 'ff', 'sf')),
  lag_days       int  NOT NULL DEFAULT 0,
  notes          text,
  created_by     uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz,
  CHECK (predecessor_id <> successor_id),
  UNIQUE (predecessor_id, successor_id)
);
CREATE INDEX task_dependency_project_idx ON task_dependency (project_id);

-- ---------------------------------------------------------------- conversion and upgrade registers
CREATE TABLE conversion_run (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id             uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no              text,
  title                  text NOT NULL,
  run_type               text NOT NULL,
  system_name            text,
  status                 text NOT NULL DEFAULT 'planned',
  planned_date           date,
  actual_date            date,
  planned_downtime_hours numeric(8, 2),
  actual_downtime_hours  numeric(8, 2),
  owner_user_id          uuid REFERENCES app_user (id) ON DELETE SET NULL,
  notes                  text,
  created_by             uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at             timestamptz NOT NULL DEFAULT now(),
  updated_at             timestamptz
);
CREATE INDEX conversion_run_project_idx ON conversion_run (project_id);

CREATE TABLE simplification_item (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no     text,
  title         text NOT NULL,
  reference     text,
  workstream_id uuid REFERENCES project_workstream (id) ON DELETE SET NULL,
  relevance     text NOT NULL DEFAULT 'to_check',
  required_action text,
  owner_user_id uuid REFERENCES app_user (id) ON DELETE SET NULL,
  status        text NOT NULL DEFAULT 'open',
  target_date   date,
  created_by    uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz
);
CREATE INDEX simplification_item_project_idx ON simplification_item (project_id);

CREATE TABLE custom_code_item (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no     text,
  title         text NOT NULL,
  code_type     text,
  workstream_id uuid REFERENCES project_workstream (id) ON DELETE SET NULL,
  finding       text,
  remediation   text NOT NULL DEFAULT 'to_decide',
  effort_days   int,
  owner_user_id uuid REFERENCES app_user (id) ON DELETE SET NULL,
  status        text NOT NULL DEFAULT 'open',
  target_date   date,
  created_by    uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz
);
CREATE INDEX custom_code_item_project_idx ON custom_code_item (project_id);

-- ---------------------------------------------------------------- templates
-- Two more SAP Activate templates. The wording is the project's own, written from general
-- delivery practice, and is meant to be edited by the people who run such projects.
INSERT INTO template_variant (key, platform, method) VALUES
  ('sap_activate_system_conversion', 'sap_s4hana', 'sap_activate'),
  ('sap_activate_upgrade',           'sap_s4hana', 'sap_activate');

UPDATE project_type SET variant_key = 'sap_activate_system_conversion' WHERE key = 'system_conversion';
UPDATE project_type SET variant_key = 'sap_activate_upgrade' WHERE key = 'upgrade';

-- Same six phases; a conversion spends longer in Realize and Deploy, an upgrade is short on Explore.
INSERT INTO template_phase (variant_key, sort, name, weight) VALUES
  ('sap_activate_system_conversion', 1, 'Discover', 10),
  ('sap_activate_system_conversion', 2, 'Prepare',  10),
  ('sap_activate_system_conversion', 3, 'Explore',  18),
  ('sap_activate_system_conversion', 4, 'Realize',  35),
  ('sap_activate_system_conversion', 5, 'Deploy',   15),
  ('sap_activate_system_conversion', 6, 'Run',      12),
  ('sap_activate_upgrade', 1, 'Discover', 12),
  ('sap_activate_upgrade', 2, 'Prepare',  12),
  ('sap_activate_upgrade', 3, 'Explore',  16),
  ('sap_activate_upgrade', 4, 'Realize',  35),
  ('sap_activate_upgrade', 5, 'Deploy',   10),
  ('sap_activate_upgrade', 6, 'Run',      15);

-- Gates and workstreams are the same as for a new implementation.
INSERT INTO template_gate (variant_key, code, sort, name, from_phase_sort, to_phase_sort)
SELECT v.key, g.code, g.sort, g.name, g.from_phase_sort, g.to_phase_sort
FROM template_gate g CROSS JOIN (VALUES ('sap_activate_system_conversion'), ('sap_activate_upgrade')) AS v (key)
WHERE g.variant_key = 'sap_activate_new_implementation';

INSERT INTO template_workstream (variant_key, sort, name, kind)
SELECT v.key, w.sort, w.name, w.kind
FROM template_workstream w CROSS JOIN (VALUES ('sap_activate_system_conversion'), ('sap_activate_upgrade')) AS v (key)
WHERE w.variant_key = 'sap_activate_new_implementation';

INSERT INTO template_module_default (variant_key, module_key, enabled) VALUES
  ('sap_activate_system_conversion', 'conversion_runs',      true),
  ('sap_activate_system_conversion', 'simplification_items', true),
  ('sap_activate_system_conversion', 'custom_code',          true),
  ('sap_activate_upgrade', 'conversion_runs', true),
  ('sap_activate_upgrade', 'custom_code',     true),
  ('sap_activate_upgrade', 'scope',           false),
  ('sap_activate_upgrade', 'migration',       false),
  ('sap_activate_upgrade', 'training',        false);

-- System conversion: 25 tasks and 7 milestones.
INSERT INTO template_task (variant_key, phase_sort, sort, name, is_milestone, milestone_type, start_pct, end_pct) VALUES
  ('sap_activate_system_conversion', 1, 1, 'Run the readiness check on the current system',        false, NULL,  0,  40),
  ('sap_activate_system_conversion', 1, 2, 'Review the simplification items that apply',           false, NULL, 20,  80),
  ('sap_activate_system_conversion', 1, 3, 'Scan the custom code and size the remediation',        false, NULL, 20,  90),
  ('sap_activate_system_conversion', 1, 4, 'Size the target system and agree the approach',        false, NULL, 50, 100),
  ('sap_activate_system_conversion', 1, 5, 'Discover phase complete',                              true,  'phase_gate', 100, 100),

  ('sap_activate_system_conversion', 2, 1, 'Establish governance and mobilise the team',           false, NULL,  0,  50),
  ('sap_activate_system_conversion', 2, 2, 'Baseline the conversion plan and the downtime window', false, NULL, 20,  80),
  ('sap_activate_system_conversion', 2, 3, 'Build the sandbox as a copy of production',            false, NULL, 30, 100),
  ('sap_activate_system_conversion', 2, 4, 'Plan the data clean-up: business partners and open items', false, NULL, 40, 100),
  ('sap_activate_system_conversion', 2, 5, 'Prepare phase complete',                               true,  'phase_gate', 100, 100),

  ('sap_activate_system_conversion', 3, 1, 'Convert the sandbox and record the timings',           false, NULL,  0,  50),
  ('sap_activate_system_conversion', 3, 2, 'Design the mandatory changes and chosen new functions', false, NULL, 30,  90),
  ('sap_activate_system_conversion', 3, 3, 'Prioritise the custom code remediation backlog',       false, NULL, 40,  90),
  ('sap_activate_system_conversion', 3, 4, 'Define the regression test scope',                     false, NULL, 55, 100),
  ('sap_activate_system_conversion', 3, 5, 'Explore phase complete',                               true,  'phase_gate', 100, 100),

  ('sap_activate_system_conversion', 4, 1, 'Convert the development system',                       false, NULL,  0,  15),
  ('sap_activate_system_conversion', 4, 2, 'Remediate the custom code',                            false, NULL, 10,  60),
  ('sap_activate_system_conversion', 4, 3, 'Configure the mandatory changes and new functions',    false, NULL, 10,  55),
  ('sap_activate_system_conversion', 4, 4, 'Convert the quality system',                           false, NULL, 45,  58),
  ('sap_activate_system_conversion', 4, 5, 'Regression and integration test',                      false, NULL, 58,  82),
  ('sap_activate_system_conversion', 4, 6, 'User acceptance test',                                 false, NULL, 80,  97),
  ('sap_activate_system_conversion', 4, 7, 'Train the key users on what changes',                  false, NULL, 70,  90),
  ('sap_activate_system_conversion', 4, 8, 'Realize phase complete',                               true,  'phase_gate', 100, 100),

  ('sap_activate_system_conversion', 5, 1, 'Dress rehearsal 1 with timed downtime',                false, NULL,  0,  30),
  ('sap_activate_system_conversion', 5, 2, 'Dress rehearsal 2 with timed downtime',                false, NULL, 35,  65),
  ('sap_activate_system_conversion', 5, 3, 'Train the end users',                                  false, NULL, 10,  70),
  ('sap_activate_system_conversion', 5, 4, 'Go-live readiness decision',                           true,  'phase_gate', 80, 80),
  ('sap_activate_system_conversion', 5, 5, 'Cutover starts',                                       true,  'cutover_start', 85, 85),
  ('sap_activate_system_conversion', 5, 6, 'Convert the production system',                        false, NULL, 85, 100),
  ('sap_activate_system_conversion', 5, 7, 'Go-live',                                              true,  'go_live', 100, 100),

  ('sap_activate_system_conversion', 6, 1, 'Hypercare support and performance tuning',             false, NULL,  0,  70),
  ('sap_activate_system_conversion', 6, 2, 'Hand over to the support organisation and close',      false, NULL, 50, 100);

-- Upgrade: 20 tasks and 6 milestones.
INSERT INTO template_task (variant_key, phase_sort, sort, name, is_milestone, milestone_type, start_pct, end_pct) VALUES
  ('sap_activate_upgrade', 1, 1, 'Assess the target release and what it changes',       false, NULL,  0,  60),
  ('sap_activate_upgrade', 1, 2, 'Check add-ons, interfaces and partner products',      false, NULL, 20,  90),
  ('sap_activate_upgrade', 1, 3, 'Agree the upgrade scope and timing',                  false, NULL, 50, 100),
  ('sap_activate_upgrade', 1, 4, 'Discover phase complete',                             true,  'phase_gate', 100, 100),

  ('sap_activate_upgrade', 2, 1, 'Mobilise the team and baseline the plan',             false, NULL,  0,  60),
  ('sap_activate_upgrade', 2, 2, 'Build the upgrade sandbox',                           false, NULL, 30, 100),
  ('sap_activate_upgrade', 2, 3, 'Prepare phase complete',                              true,  'phase_gate', 100, 100),

  ('sap_activate_upgrade', 3, 1, 'Upgrade the sandbox and record the timings',          false, NULL,  0,  50),
  ('sap_activate_upgrade', 3, 2, 'List the modifications and custom code to adjust',    false, NULL, 30,  90),
  ('sap_activate_upgrade', 3, 3, 'Decide which new functions to switch on',             false, NULL, 40,  90),
  ('sap_activate_upgrade', 3, 4, 'Define the regression test scope',                    false, NULL, 55, 100),
  ('sap_activate_upgrade', 3, 5, 'Explore phase complete',                              true,  'phase_gate', 100, 100),

  ('sap_activate_upgrade', 4, 1, 'Upgrade the development system',                      false, NULL,  0,  15),
  ('sap_activate_upgrade', 4, 2, 'Adjust modifications and custom code',                false, NULL, 10,  55),
  ('sap_activate_upgrade', 4, 3, 'Upgrade the quality system',                          false, NULL, 50,  62),
  ('sap_activate_upgrade', 4, 4, 'Regression test',                                     false, NULL, 62,  88),
  ('sap_activate_upgrade', 4, 5, 'Business acceptance of the regression results',       false, NULL, 85,  98),
  ('sap_activate_upgrade', 4, 6, 'Realize phase complete',                              true,  'phase_gate', 100, 100),

  ('sap_activate_upgrade', 5, 1, 'Rehearse the production upgrade',                     false, NULL,  0,  50),
  ('sap_activate_upgrade', 5, 2, 'Brief the users on what changes',                     false, NULL, 20,  70),
  ('sap_activate_upgrade', 5, 3, 'Go-live readiness decision',                          true,  'phase_gate', 75, 75),
  ('sap_activate_upgrade', 5, 4, 'Upgrade the production system',                       false, NULL, 85, 100),
  ('sap_activate_upgrade', 5, 5, 'Go-live',                                             true,  'go_live', 100, 100),

  ('sap_activate_upgrade', 6, 1, 'Hypercare support',                                   false, NULL,  0,  70),
  ('sap_activate_upgrade', 6, 2, 'Close open adjustments and record lessons learned',   false, NULL, 50, 100),
  ('sap_activate_upgrade', 6, 3, 'Hand over and close the project',                     false, NULL, 80, 100);

INSERT INTO template_gate_criterion (variant_key, gate_code, sort, text, category, mandatory) VALUES
  ('sap_activate_system_conversion', 'QG-DISCOVER', 1, 'The business case has been approved by the sponsor',                         'approval',    true),
  ('sap_activate_system_conversion', 'QG-DISCOVER', 2, 'Readiness check results have been reviewed with the system owners',          'deliverable', true),
  ('sap_activate_system_conversion', 'QG-DISCOVER', 3, 'The conversion approach and target landscape are agreed',                    'approval',    true),
  ('sap_activate_system_conversion', 'QG-DISCOVER', 4, 'Custom code and simplification findings are sized',                          'deliverable', false),
  ('sap_activate_system_conversion', 'QG-DISCOVER', 5, 'Funding and plan for the Prepare phase are released',                        'approval',    false),

  ('sap_activate_system_conversion', 'QG-PREPARE', 1, 'Project charter and baseline plan are signed',                                'approval',    true),
  ('sap_activate_system_conversion', 'QG-PREPARE', 2, 'Core team members are named, released and on-boarded',                        'condition',   true),
  ('sap_activate_system_conversion', 'QG-PREPARE', 3, 'A sandbox copied from production is available',                               'technical',   true),
  ('sap_activate_system_conversion', 'QG-PREPARE', 4, 'The business has agreed a downtime window to aim for',                        'approval',    false),
  ('sap_activate_system_conversion', 'QG-PREPARE', 5, 'Data clean-up work has owners and dates',                                     'process',     false),

  ('sap_activate_system_conversion', 'QG-EXPLORE', 1, 'The sandbox conversion finished and its timings are recorded',                'technical',   true),
  ('sap_activate_system_conversion', 'QG-EXPLORE', 2, 'The custom code remediation backlog is sized and prioritised',                'deliverable', true),
  ('sap_activate_system_conversion', 'QG-EXPLORE', 3, 'The design for mandatory changes is approved by the design authority',        'approval',    true),
  ('sap_activate_system_conversion', 'QG-EXPLORE', 4, 'Every relevant simplification item has an owner and an action',               'process',     false),
  ('sap_activate_system_conversion', 'QG-EXPLORE', 5, 'The regression test scope is approved',                                       'approval',    false),

  ('sap_activate_system_conversion', 'QG-REALIZE', 1, 'Development and quality systems are converted',                               'technical',   true),
  ('sap_activate_system_conversion', 'QG-REALIZE', 2, 'Custom code in scope is remediated and unit tested',                          'technical',   true),
  ('sap_activate_system_conversion', 'QG-REALIZE', 3, 'Regression and integration tests have passed their exit criteria',            'condition',   true),
  ('sap_activate_system_conversion', 'QG-REALIZE', 4, 'User acceptance test is signed off by the business',                          'approval',    true),
  ('sap_activate_system_conversion', 'QG-REALIZE', 5, 'Cutover plan and support model are ready',                                    'deliverable', false),

  ('sap_activate_system_conversion', 'QG-DEPLOY', 1, 'The last dress rehearsal stayed inside the agreed downtime window',            'technical',   true),
  ('sap_activate_system_conversion', 'QG-DEPLOY', 2, 'Converted data from the last rehearsal is reconciled',                         'technical',   true),
  ('sap_activate_system_conversion', 'QG-DEPLOY', 3, 'Open defects are within the agreed limits',                                    'condition',   true),
  ('sap_activate_system_conversion', 'QG-DEPLOY', 4, 'The business has signed the go or no-go decision',                             'approval',    true),
  ('sap_activate_system_conversion', 'QG-DEPLOY', 5, 'A fallback plan is tested and its point of no return is agreed',               'process',     false),

  ('sap_activate_system_conversion', 'QG-RUN', 1, 'Incident volume has been stable for the agreed period',                           'condition',   true),
  ('sap_activate_system_conversion', 'QG-RUN', 2, 'Priority 1 and 2 incidents are closed or handed over with an owner',              'condition',   true),
  ('sap_activate_system_conversion', 'QG-RUN', 3, 'System performance meets the agreed targets',                                     'technical',   false),
  ('sap_activate_system_conversion', 'QG-RUN', 4, 'Lessons learned are recorded',                                                    'deliverable', false),

  ('sap_activate_upgrade', 'QG-DISCOVER', 1, 'The release assessment has been reviewed with the system owners',                      'deliverable', true),
  ('sap_activate_upgrade', 'QG-DISCOVER', 2, 'Upgrade scope and timing are approved by the sponsor',                                 'approval',    true),
  ('sap_activate_upgrade', 'QG-DISCOVER', 3, 'Add-ons and partner products are confirmed for the target release',                    'condition',   false),

  ('sap_activate_upgrade', 'QG-PREPARE', 1, 'The plan is baselined and the team is named',                                           'approval',    true),
  ('sap_activate_upgrade', 'QG-PREPARE', 2, 'An upgrade sandbox is available',                                                       'technical',   true),
  ('sap_activate_upgrade', 'QG-PREPARE', 3, 'The business has agreed a downtime window to aim for',                                  'approval',    false),

  ('sap_activate_upgrade', 'QG-EXPLORE', 1, 'The sandbox upgrade finished and its timings are recorded',                             'technical',   true),
  ('sap_activate_upgrade', 'QG-EXPLORE', 2, 'The list of modifications and custom code to adjust is sized',                          'deliverable', true),
  ('sap_activate_upgrade', 'QG-EXPLORE', 3, 'The regression test scope is approved',                                                 'approval',    true),
  ('sap_activate_upgrade', 'QG-EXPLORE', 4, 'New functions to switch on are decided',                                                'approval',    false),

  ('sap_activate_upgrade', 'QG-REALIZE', 1, 'Development and quality systems are upgraded',                                          'technical',   true),
  ('sap_activate_upgrade', 'QG-REALIZE', 2, 'Adjustments to modifications and custom code are complete',                             'technical',   true),
  ('sap_activate_upgrade', 'QG-REALIZE', 3, 'The regression test has passed its exit criteria',                                      'condition',   true),
  ('sap_activate_upgrade', 'QG-REALIZE', 4, 'The business has accepted the regression results',                                      'approval',    true),

  ('sap_activate_upgrade', 'QG-DEPLOY', 1, 'The production rehearsal stayed inside the agreed downtime window',                      'technical',   true),
  ('sap_activate_upgrade', 'QG-DEPLOY', 2, 'Open defects are within the agreed limits',                                              'condition',   true),
  ('sap_activate_upgrade', 'QG-DEPLOY', 3, 'The business has signed the go or no-go decision',                                       'approval',    true),
  ('sap_activate_upgrade', 'QG-DEPLOY', 4, 'A fallback plan is in place',                                                            'process',     false),

  ('sap_activate_upgrade', 'QG-RUN', 1, 'Incident volume has been stable for the agreed period',                                     'condition',   true),
  ('sap_activate_upgrade', 'QG-RUN', 2, 'Open adjustments are closed or handed over with an owner',                                  'condition',   true),
  ('sap_activate_upgrade', 'QG-RUN', 3, 'Lessons learned are recorded',                                                              'deliverable', false);
