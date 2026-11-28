-- Phase 4: testing, cutover, data migration and training, plus the registers and templates
-- for phased rollouts and support contracts.

INSERT INTO module (key, sort, area, can_disable, default_enabled) VALUES
  ('waves',          57, 'delivery', true, false),
  ('service_levels', 58, 'delivery', true, false);
INSERT INTO project_module (project_id, module_key, enabled)
SELECT p.id, m.key, false FROM project p CROSS JOIN module m WHERE m.key IN ('waves', 'service_levels')
ON CONFLICT DO NOTHING;

-- ---------------------------------------------------------------- testing
CREATE TABLE test_scenario (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id       uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no        text,
  title            text NOT NULL,
  cycle            text NOT NULL,
  description      text,
  business_process text,
  workstream_id    uuid REFERENCES project_workstream (id) ON DELETE SET NULL,
  owner_user_id    uuid REFERENCES app_user (id) ON DELETE SET NULL,
  priority         text NOT NULL DEFAULT 'medium',
  notes            text,
  created_by       uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz
);
CREATE INDEX test_scenario_project_idx ON test_scenario (project_id);

CREATE TABLE test_case (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id         uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no          text,
  title              text NOT NULL,
  scenario_id        uuid NOT NULL REFERENCES test_scenario (id) ON DELETE CASCADE,
  preconditions      text,
  steps              text NOT NULL,
  expected_result    text NOT NULL,
  build_object_id    uuid REFERENCES build_object (id) ON DELETE SET NULL,
  tester_user_id     uuid REFERENCES app_user (id) ON DELETE SET NULL,
  priority           text NOT NULL DEFAULT 'medium',
  status             text NOT NULL DEFAULT 'not_executed',
  actual_result      text,
  execution_date     date,
  defect_description text,
  -- The issue raised from this case when it failed.
  issue_id           uuid REFERENCES issue (id) ON DELETE SET NULL,
  created_by         uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at         timestamptz NOT NULL DEFAULT now(),
  updated_at         timestamptz
);
CREATE INDEX test_case_project_idx ON test_case (project_id, scenario_id);

-- ---------------------------------------------------------------- cutover
-- Cutover times are wall-clock times without a time zone: the runbook reads the same
-- to everyone working from it.
CREATE TABLE cutover_activity (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id           uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no            text,
  title                text NOT NULL,
  description          text,
  category             text NOT NULL,
  sequence             int  NOT NULL,
  planned_start        timestamp NOT NULL,
  planned_end          timestamp NOT NULL,
  actual_start         timestamp,
  actual_end           timestamp,
  owner_user_id        uuid REFERENCES app_user (id) ON DELETE SET NULL,
  backup_owner_user_id uuid REFERENCES app_user (id) ON DELETE SET NULL,
  predecessor_id       uuid REFERENCES cutover_activity (id) ON DELETE SET NULL,
  is_checkpoint        boolean NOT NULL DEFAULT false,
  signoff_by_user_id   uuid REFERENCES app_user (id) ON DELETE SET NULL,
  status               text NOT NULL DEFAULT 'not_started',
  created_by           uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz,
  CHECK (planned_end >= planned_start)
);
CREATE INDEX cutover_activity_project_idx ON cutover_activity (project_id, sequence);

-- ---------------------------------------------------------------- data migration
CREATE TABLE migration_object (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id       uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no        text,
  name             text NOT NULL,
  reference        text,
  owner_user_id    uuid REFERENCES app_user (id) ON DELETE SET NULL,
  source_system    text,
  target_object    text,
  record_volume    bigint,
  error_target_pct numeric(5, 2) NOT NULL DEFAULT 2,
  complexity       text NOT NULL DEFAULT 'medium',
  status           text NOT NULL DEFAULT 'not_started',
  notes            text,
  created_by       uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz
);
CREATE INDEX migration_object_project_idx ON migration_object (project_id);

CREATE TABLE migration_load (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id   uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no    text,
  object_id    uuid NOT NULL REFERENCES migration_object (id) ON DELETE CASCADE,
  cycle        text NOT NULL,
  status       text NOT NULL DEFAULT 'planned',
  planned_date date,
  actual_date  date,
  extracted    bigint,
  loaded       bigint,
  rejected     bigint,
  notes        text,
  created_by   uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz
);
CREATE INDEX migration_load_project_idx ON migration_load (project_id, object_id);

-- ---------------------------------------------------------------- training
CREATE TABLE training_course (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id     uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no      text,
  name           text NOT NULL,
  reference      text,
  audience_text  text,
  mode           text NOT NULL DEFAULT 'classroom',
  duration_hours numeric(6, 1),
  owner_user_id  uuid REFERENCES app_user (id) ON DELETE SET NULL,
  workstream_id  uuid REFERENCES project_workstream (id) ON DELETE SET NULL,
  status         text NOT NULL DEFAULT 'planned',
  notes          text,
  created_by     uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz
);
CREATE INDEX training_course_project_idx ON training_course (project_id);

CREATE TABLE training_audience (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id      uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no       text,
  name            text NOT NULL,
  -- NULL means the audience takes every course.
  course_id       uuid REFERENCES training_course (id) ON DELETE CASCADE,
  people_to_train int NOT NULL CHECK (people_to_train >= 0),
  trained         int NOT NULL DEFAULT 0 CHECK (trained >= 0),
  created_by      uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz,
  CHECK (trained <= people_to_train)
);
CREATE INDEX training_audience_project_idx ON training_audience (project_id);

CREATE TABLE training_session (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id      uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no       text,
  course_id       uuid NOT NULL REFERENCES training_course (id) ON DELETE CASCADE,
  session_start   timestamp NOT NULL,
  location        text,
  is_virtual      boolean NOT NULL DEFAULT false,
  trainer_user_id uuid REFERENCES app_user (id) ON DELETE SET NULL,
  capacity        int,
  attended        int,
  status          text NOT NULL DEFAULT 'scheduled',
  created_by      uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz
);
CREATE INDEX training_session_project_idx ON training_session (project_id, course_id);

-- ---------------------------------------------------------------- rollouts and support
CREATE TABLE rollout_wave (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no     text,
  name          text NOT NULL,
  scope_text    text,
  status        text NOT NULL DEFAULT 'planned',
  go_live_date  date,
  owner_user_id uuid REFERENCES app_user (id) ON DELETE SET NULL,
  notes         text,
  created_by    uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz
);
CREATE INDEX rollout_wave_project_idx ON rollout_wave (project_id);

CREATE TABLE service_level (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no     text,
  measure       text NOT NULL,
  period        text NOT NULL,
  target_value  numeric(12, 2) NOT NULL,
  actual_value  numeric(12, 2),
  unit          text,
  -- True when a higher figure is better (for example percent solved in time).
  higher_is_better boolean NOT NULL DEFAULT true,
  owner_user_id uuid REFERENCES app_user (id) ON DELETE SET NULL,
  notes         text,
  created_by    uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz
);
CREATE INDEX service_level_project_idx ON service_level (project_id);

-- ---------------------------------------------------------------- templates
-- The wording is the project's own, written from general delivery practice.
INSERT INTO template_variant (key, platform, method) VALUES
  ('sap_activate_phased_rollout', 'sap_s4hana', 'sap_activate'),
  ('sap_activate_support_run',    'sap_s4hana', 'sap_activate');
UPDATE project_type SET variant_key = 'sap_activate_phased_rollout' WHERE key = 'phased_rollout';
UPDATE project_type SET variant_key = 'sap_activate_support_run' WHERE key = 'support_and_run';

INSERT INTO template_phase (variant_key, sort, name, weight) VALUES
  ('sap_activate_phased_rollout', 1, 'Discover',  6),
  ('sap_activate_phased_rollout', 2, 'Prepare',  10),
  ('sap_activate_phased_rollout', 3, 'Explore',  18),
  ('sap_activate_phased_rollout', 4, 'Realize',  36),
  ('sap_activate_phased_rollout', 5, 'Deploy',   12),
  ('sap_activate_phased_rollout', 6, 'Run',      18),
  -- A support contract moves quickly into a long Run phase.
  ('sap_activate_support_run', 1, 'Discover',  5),
  ('sap_activate_support_run', 2, 'Prepare',   5),
  ('sap_activate_support_run', 3, 'Explore',  10),
  ('sap_activate_support_run', 4, 'Realize',  10),
  ('sap_activate_support_run', 5, 'Deploy',    5),
  ('sap_activate_support_run', 6, 'Run',      65);

INSERT INTO template_gate (variant_key, code, sort, name, from_phase_sort, to_phase_sort)
SELECT v.key, g.code, g.sort, g.name, g.from_phase_sort, g.to_phase_sort
FROM template_gate g CROSS JOIN (VALUES ('sap_activate_phased_rollout'), ('sap_activate_support_run')) AS v (key)
WHERE g.variant_key = 'sap_activate_new_implementation';
UPDATE template_gate SET name = 'Transition complete' WHERE variant_key = 'sap_activate_support_run' AND code = 'QG-REALIZE';
UPDATE template_gate SET name = 'Service go-live'     WHERE variant_key = 'sap_activate_support_run' AND code = 'QG-DEPLOY';
UPDATE template_gate SET name = 'Service review'      WHERE variant_key = 'sap_activate_support_run' AND code = 'QG-RUN';

INSERT INTO template_workstream (variant_key, sort, name, kind)
SELECT v.key, w.sort, w.name, w.kind
FROM template_workstream w CROSS JOIN (VALUES ('sap_activate_phased_rollout'), ('sap_activate_support_run')) AS v (key)
WHERE w.variant_key = 'sap_activate_new_implementation';

INSERT INTO template_module_default (variant_key, module_key, enabled) VALUES
  ('sap_activate_phased_rollout', 'waves',          true),
  ('sap_activate_support_run',    'service_levels', true),
  ('sap_activate_support_run',    'build',          false),
  ('sap_activate_support_run',    'cutover',        false),
  ('sap_activate_support_run',    'migration',      false),
  ('sap_activate_support_run',    'scope',          false);

-- Phased rollout: 22 tasks and 6 milestones. The plan covers one wave; copy it for the next.
INSERT INTO template_task (variant_key, phase_sort, sort, name, is_milestone, milestone_type, start_pct, end_pct) VALUES
  ('sap_activate_phased_rollout', 1, 1, 'Confirm the template scope and what may vary locally',  false, NULL,  0,  60),
  ('sap_activate_phased_rollout', 1, 2, 'Agree the rollout strategy and the order of the waves', false, NULL, 30, 100),
  ('sap_activate_phased_rollout', 1, 3, 'Discover phase complete',                               true,  'phase_gate', 100, 100),
  ('sap_activate_phased_rollout', 2, 1, 'Name the wave team and the local governance',           false, NULL,  0,  50),
  ('sap_activate_phased_rollout', 2, 2, 'Walk the local team through the template',              false, NULL, 30,  90),
  ('sap_activate_phased_rollout', 2, 3, 'Baseline the wave plan and budget',                     false, NULL, 40, 100),
  ('sap_activate_phased_rollout', 2, 4, 'Prepare phase complete',                                true,  'phase_gate', 100, 100),
  ('sap_activate_phased_rollout', 3, 1, 'Run the localisation fit-gap workshops',                false, NULL,  0,  60),
  ('sap_activate_phased_rollout', 3, 2, 'Record legal, tax and reporting requirements',          false, NULL, 20,  80),
  ('sap_activate_phased_rollout', 3, 3, 'Get local gaps approved by the template owner',         false, NULL, 60, 100),
  ('sap_activate_phased_rollout', 3, 4, 'Define the wave data migration approach',               false, NULL, 50, 100),
  ('sap_activate_phased_rollout', 3, 5, 'Explore phase complete',                                true,  'phase_gate', 100, 100),
  ('sap_activate_phased_rollout', 4, 1, 'Configure the local settings on the template',          false, NULL,  0,  45),
  ('sap_activate_phased_rollout', 4, 2, 'Build the approved local developments',                 false, NULL, 10,  55),
  ('sap_activate_phased_rollout', 4, 3, 'Wave mock load 1',                                      false, NULL, 35,  45),
  ('sap_activate_phased_rollout', 4, 4, 'Integration and regression test of the template',       false, NULL, 50,  75),
  ('sap_activate_phased_rollout', 4, 5, 'Wave mock load 2',                                      false, NULL, 68,  78),
  ('sap_activate_phased_rollout', 4, 6, 'Train the local key users',                             false, NULL, 65,  80),
  ('sap_activate_phased_rollout', 4, 7, 'User acceptance test with the local business',          false, NULL, 78,  97),
  ('sap_activate_phased_rollout', 4, 8, 'Realize phase complete',                                true,  'phase_gate', 100, 100),
  ('sap_activate_phased_rollout', 5, 1, 'Train the local end users',                             false, NULL,  0,  65),
  ('sap_activate_phased_rollout', 5, 2, 'Wave cutover rehearsal',                                false, NULL, 20,  55),
  ('sap_activate_phased_rollout', 5, 3, 'Go-live readiness decision',                            true,  'phase_gate', 80, 80),
  ('sap_activate_phased_rollout', 5, 4, 'Wave cutover and production load',                      false, NULL, 82, 100),
  ('sap_activate_phased_rollout', 5, 5, 'Wave go-live',                                          true,  'go_live', 100, 100),
  ('sap_activate_phased_rollout', 6, 1, 'Wave hypercare',                                        false, NULL,  0,  60),
  ('sap_activate_phased_rollout', 6, 2, 'Feed lessons and change requests back to the template', false, NULL, 30,  80),
  ('sap_activate_phased_rollout', 6, 3, 'Hand over to support and prepare the next wave',        false, NULL, 60, 100);

-- Support and run: 17 tasks and 5 milestones.
INSERT INTO template_task (variant_key, phase_sort, sort, name, is_milestone, milestone_type, start_pct, end_pct) VALUES
  ('sap_activate_support_run', 1, 1, 'Agree the service scope and the service levels',         false, NULL,  0,  70),
  ('sap_activate_support_run', 1, 2, 'Review the landscape, open incidents and known problems', false, NULL, 30, 100),
  ('sap_activate_support_run', 1, 3, 'Discover phase complete',                                true,  'phase_gate', 100, 100),
  ('sap_activate_support_run', 2, 1, 'Write the transition plan',                              false, NULL,  0,  60),
  ('sap_activate_support_run', 2, 2, 'Set up access, tools and the ticket queue',              false, NULL, 30, 100),
  ('sap_activate_support_run', 2, 3, 'Prepare phase complete',                                 true,  'phase_gate', 100, 100),
  ('sap_activate_support_run', 3, 1, 'Knowledge transfer sessions by area',                    false, NULL,  0,  80),
  ('sap_activate_support_run', 3, 2, 'Shadow the current support team',                        false, NULL, 40, 100),
  ('sap_activate_support_run', 3, 3, 'Explore phase complete',                                 true,  'phase_gate', 100, 100),
  ('sap_activate_support_run', 4, 1, 'Reverse shadowing: handle tickets under supervision',    false, NULL,  0,  70),
  ('sap_activate_support_run', 4, 2, 'Write the runbooks and the knowledge base',              false, NULL, 10,  90),
  ('sap_activate_support_run', 4, 3, 'Agree the release calendar and change process',          false, NULL, 50, 100),
  ('sap_activate_support_run', 4, 4, 'Transition complete',                                    true,  'phase_gate', 100, 100),
  ('sap_activate_support_run', 5, 1, 'Confirm the support rota and escalation contacts',       false, NULL,  0,  60),
  ('sap_activate_support_run', 5, 2, 'Service readiness review',                               false, NULL, 50,  95),
  ('sap_activate_support_run', 5, 3, 'Service go-live',                                        true,  'go_live', 100, 100),
  ('sap_activate_support_run', 6, 1, 'Stabilisation: first month of live service',             false, NULL,  0,   8),
  ('sap_activate_support_run', 6, 2, 'Monthly service reviews',                                false, NULL,  8, 100),
  ('sap_activate_support_run', 6, 3, 'Quarterly release cycles',                               false, NULL, 15, 100),
  ('sap_activate_support_run', 6, 4, 'Problem management and continuous improvement',          false, NULL, 10, 100),
  ('sap_activate_support_run', 6, 5, 'Annual service and contract review',                     false, NULL, 90, 100),
  ('sap_activate_support_run', 6, 6, 'Handover or renewal decision',                           false, NULL, 95, 100);

INSERT INTO template_gate_criterion (variant_key, gate_code, sort, text, category, mandatory) VALUES
  ('sap_activate_phased_rollout', 'QG-DISCOVER', 1, 'Template scope and permitted local variation are agreed',                  'approval',    true),
  ('sap_activate_phased_rollout', 'QG-DISCOVER', 2, 'The rollout strategy and wave order are approved by the sponsor',          'approval',    true),
  ('sap_activate_phased_rollout', 'QG-DISCOVER', 3, 'Funding for the wave is released',                                         'approval',    false),
  ('sap_activate_phased_rollout', 'QG-PREPARE', 1, 'The wave team is named, released and on-boarded',                           'condition',   true),
  ('sap_activate_phased_rollout', 'QG-PREPARE', 2, 'The wave plan and budget are baselined',                                    'approval',    true),
  ('sap_activate_phased_rollout', 'QG-PREPARE', 3, 'The local team has been walked through the template',                       'process',     false),
  ('sap_activate_phased_rollout', 'QG-PREPARE', 4, 'The fit-gap workshop calendar is agreed with the local business',           'deliverable', false),
  ('sap_activate_phased_rollout', 'QG-EXPLORE', 1, 'Localisation fit-gap workshops are finished',                               'deliverable', true),
  ('sap_activate_phased_rollout', 'QG-EXPLORE', 2, 'Local gaps are approved by the template owner',                             'approval',    true),
  ('sap_activate_phased_rollout', 'QG-EXPLORE', 3, 'Legal, tax and statutory reporting requirements are confirmed',             'deliverable', true),
  ('sap_activate_phased_rollout', 'QG-EXPLORE', 4, 'The wave data migration approach is agreed',                                'deliverable', false),
  ('sap_activate_phased_rollout', 'QG-REALIZE', 1, 'Local configuration and developments are built and unit tested',            'technical',   true),
  ('sap_activate_phased_rollout', 'QG-REALIZE', 2, 'Regression test shows the template still works for live waves',             'condition',   true),
  ('sap_activate_phased_rollout', 'QG-REALIZE', 3, 'User acceptance test is signed off by the local business',                  'approval',    true),
  ('sap_activate_phased_rollout', 'QG-REALIZE', 4, 'Wave mock load results are reconciled against the source',                  'technical',   false),
  ('sap_activate_phased_rollout', 'QG-DEPLOY', 1, 'The wave cutover rehearsal and final mock load are reconciled',              'technical',   true),
  ('sap_activate_phased_rollout', 'QG-DEPLOY', 2, 'Open defects are within the agreed limits',                                  'condition',   true),
  ('sap_activate_phased_rollout', 'QG-DEPLOY', 3, 'The local business has signed the go or no-go decision',                     'approval',    true),
  ('sap_activate_phased_rollout', 'QG-DEPLOY', 4, 'Local end users are trained and the hypercare rota is published',            'condition',   false),
  ('sap_activate_phased_rollout', 'QG-RUN', 1, 'Incident volume has been stable for the agreed period',                         'condition',   true),
  ('sap_activate_phased_rollout', 'QG-RUN', 2, 'Priority 1 and 2 incidents are closed or handed over with an owner',            'condition',   true),
  ('sap_activate_phased_rollout', 'QG-RUN', 3, 'Lessons and template changes are recorded for the next wave',                   'deliverable', false),

  ('sap_activate_support_run', 'QG-DISCOVER', 1, 'Service scope and service levels are agreed and signed',                      'approval',    true),
  ('sap_activate_support_run', 'QG-DISCOVER', 2, 'The landscape and open incident backlog have been reviewed',                  'deliverable', false),
  ('sap_activate_support_run', 'QG-PREPARE', 1, 'The transition plan is approved',                                              'approval',    true),
  ('sap_activate_support_run', 'QG-PREPARE', 2, 'Access, tools and the ticket queue are working',                               'technical',   true),
  ('sap_activate_support_run', 'QG-EXPLORE', 1, 'Knowledge transfer is complete for every area in scope',                       'process',     true),
  ('sap_activate_support_run', 'QG-EXPLORE', 2, 'Gaps found during shadowing have owners and dates',                            'process',     false),
  ('sap_activate_support_run', 'QG-REALIZE', 1, 'The new team has handled tickets under supervision in every area',             'condition',   true),
  ('sap_activate_support_run', 'QG-REALIZE', 2, 'Runbooks and the knowledge base are reviewed by the outgoing team',            'deliverable', true),
  ('sap_activate_support_run', 'QG-REALIZE', 3, 'The release calendar and change process are agreed',                           'approval',    false),
  ('sap_activate_support_run', 'QG-DEPLOY', 1, 'The support rota is staffed and escalation contacts are published',             'condition',   true),
  ('sap_activate_support_run', 'QG-DEPLOY', 2, 'The customer has signed the service readiness review',                          'approval',    true),
  ('sap_activate_support_run', 'QG-DEPLOY', 3, 'Service level reporting is set up',                                             'technical',   false),
  ('sap_activate_support_run', 'QG-RUN', 1, 'Service levels were met, or misses have agreed actions',                           'condition',   true),
  ('sap_activate_support_run', 'QG-RUN', 2, 'The annual service review is held with the customer',                              'process',     true),
  ('sap_activate_support_run', 'QG-RUN', 3, 'A handover or renewal decision is recorded',                                       'approval',    false);
