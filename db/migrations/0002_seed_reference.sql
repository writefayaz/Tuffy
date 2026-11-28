-- Reference data: roles, permissions, the permission matrix, modules and the
-- SAP Activate new-implementation template. All wording is the project's own.

-- ---------------------------------------------------------------- roles
INSERT INTO role (key, sort, default_landing) VALUES
  ('admin',               1, 'portfolio'),
  ('project_manager',     2, 'home'),
  ('executive_sponsor',   3, 'approvals'),
  ('functional_lead',     4, 'scope'),
  ('technical_lead',      5, 'build'),
  ('test_manager',        6, 'testing'),
  ('data_migration_lead', 7, 'migration'),
  ('cutover_manager',     8, 'cutover'),
  ('training_lead',       9, 'training'),
  ('change_manager',     10, 'changes'),
  ('consultant',         11, 'summary'),
  ('viewer',             12, 'summary'),
  ('stakeholder',        13, 'summary');

-- ---------------------------------------------------------------- permissions
INSERT INTO permission (key, group_key, sort) VALUES
  ('org.manage_settings',     'organisation',  1),
  ('org.manage_team',         'organisation',  2),
  ('org.invite_members',      'organisation',  3),
  ('org.invite_stakeholders', 'organisation',  4),
  ('org.view_audit_log',      'organisation',  5),
  ('project.create',          'project',      10),
  ('project.edit',            'project',      11),
  ('project.delete',          'project',      12),
  ('task.create',             'plan',         20),
  ('task.edit',               'plan',         21),
  ('task.delete',             'plan',         22),
  ('plan.import',             'plan',         23),
  ('build.create',            'build',        30),
  ('build.edit_any',          'build',        31),
  ('build.edit_own',          'build',        32),
  ('build.delete',            'build',        33),
  ('risk.create',             'raid',         40),
  ('risk.edit',               'raid',         41),
  ('risk.delete',             'raid',         42),
  ('issue.create',            'raid',         43),
  ('issue.edit',              'raid',         44),
  ('issue.delete',            'raid',         45),
  ('action.create',           'raid',         46),
  ('action.edit',             'raid',         47),
  ('action.complete_own',     'raid',         48),
  ('decision.create',         'raid',         49),
  ('decision.edit',           'raid',         50),
  ('decision.approve',        'raid',         51),
  ('scope.edit',              'scope',        60),
  ('change.create',           'scope',        61),
  ('change.approve',          'scope',        62),
  ('budget.view',             'money',        70),
  ('budget.edit',             'money',        71),
  ('cost.add',                'money',        72),
  ('gate.edit',               'governance',   80),
  ('gate.edit_criteria',      'governance',   81),
  ('gate.decide',             'governance',   82),
  ('meeting.edit',            'governance',   83),
  ('lesson.add',              'governance',   84),
  ('document.upload',         'documents',    90),
  ('document.edit',           'documents',    91),
  ('document.delete',         'documents',    92),
  ('signature.request',       'documents',    93),
  ('test.create',             'delivery',    100),
  ('test.execute',            'delivery',    101),
  ('test.delete',             'delivery',    102),
  ('cutover.edit',            'delivery',    103),
  ('cutover.delete',          'delivery',    104),
  ('migration.edit',          'delivery',    105),
  ('training.edit',           'delivery',    106),
  ('report.generate',         'reporting',   110),
  ('report.finalize',         'reporting',   111),
  ('dashboard.manage',        'reporting',   112),
  ('ai.generate',             'reporting',   113),
  ('ai.edit_notes',           'reporting',   114),
  ('comment.add',             'reporting',   115);

-- ---------------------------------------------------------------- permission matrix
CREATE FUNCTION pg_temp.grant_to(perm text, roles text[]) RETURNS void AS $$
  INSERT INTO role_permission (role_key, permission_key)
  SELECT r, perm FROM unnest(roles) AS r
  ON CONFLICT DO NOTHING;
$$ LANGUAGE sql;

-- Admin holds every permission.
INSERT INTO role_permission (role_key, permission_key) SELECT 'admin', key FROM permission;

-- Project manager: everything inside projects, nothing on organisation settings or team,
-- and no deleting of projects.
INSERT INTO role_permission (role_key, permission_key)
SELECT 'project_manager', key FROM permission
WHERE key NOT IN ('org.manage_settings', 'org.manage_team', 'org.view_audit_log', 'project.delete');

SELECT pg_temp.grant_to('decision.approve', ARRAY['executive_sponsor']);
SELECT pg_temp.grant_to('change.approve',   ARRAY['executive_sponsor']);
SELECT pg_temp.grant_to('gate.decide',      ARRAY['executive_sponsor']);
SELECT pg_temp.grant_to('budget.view',      ARRAY['executive_sponsor', 'functional_lead', 'technical_lead',
  'test_manager', 'data_migration_lead', 'cutover_manager', 'training_lead', 'change_manager',
  'consultant', 'viewer']);
SELECT pg_temp.grant_to('comment.add',      ARRAY['executive_sponsor', 'functional_lead', 'technical_lead',
  'test_manager', 'data_migration_lead', 'cutover_manager', 'training_lead', 'change_manager',
  'consultant', 'stakeholder']);

SELECT pg_temp.grant_to(p, ARRAY['functional_lead', 'technical_lead'])
FROM unnest(ARRAY['task.create', 'task.edit', 'build.create', 'build.edit_any', 'build.edit_own',
  'change.create', 'gate.edit_criteria', 'meeting.edit', 'document.upload', 'document.edit',
  'test.create', 'test.execute', 'cutover.edit', 'migration.edit', 'training.edit',
  'ai.edit_notes']) AS p;
SELECT pg_temp.grant_to('dashboard.manage',  ARRAY['functional_lead']);
SELECT pg_temp.grant_to('signature.request', ARRAY['functional_lead']);

-- The RAID registers are open to every delivery role.
SELECT pg_temp.grant_to(p, ARRAY['functional_lead', 'technical_lead', 'test_manager',
  'data_migration_lead', 'cutover_manager', 'training_lead', 'change_manager'])
FROM unnest(ARRAY['risk.create', 'risk.edit', 'issue.create', 'issue.edit', 'action.create',
  'action.edit', 'action.complete_own', 'decision.create', 'decision.edit', 'lesson.add']) AS p;

SELECT pg_temp.grant_to(p, ARRAY['test_manager'])
FROM unnest(ARRAY['test.create', 'test.execute', 'test.delete']) AS p;
SELECT pg_temp.grant_to('migration.edit', ARRAY['data_migration_lead']);
SELECT pg_temp.grant_to(p, ARRAY['cutover_manager'])
FROM unnest(ARRAY['cutover.edit', 'cutover.delete']) AS p;
SELECT pg_temp.grant_to('training.edit', ARRAY['training_lead']);
SELECT pg_temp.grant_to('change.create', ARRAY['change_manager']);

SELECT pg_temp.grant_to(p, ARRAY['consultant'])
FROM unnest(ARRAY['build.edit_own', 'issue.create', 'action.create', 'action.complete_own',
  'test.execute', 'document.upload', 'lesson.add']) AS p;

SELECT pg_temp.grant_to(p, ARRAY['stakeholder'])
FROM unnest(ARRAY['risk.create', 'issue.create', 'action.create', 'action.complete_own',
  'lesson.add']) AS p;

-- Viewer keeps only "see the budget". Reading needs no permission; membership is enough.

-- ---------------------------------------------------------------- modules
INSERT INTO module (key, sort, area, can_disable) VALUES
  ('summary',         1, 'overview',   false),
  ('dashboards',      2, 'overview',   true),
  ('status_reports',  3, 'overview',   true),
  ('plan',           10, 'plan',       true),
  ('milestones',     11, 'plan',       true),
  ('dependencies',   12, 'plan',       true),
  ('scope',          20, 'scope',      true),
  ('build',          21, 'scope',      true),
  ('risks',          30, 'raid',       true),
  ('issues',         31, 'raid',       true),
  ('actions',        32, 'raid',       true),
  ('decisions',      33, 'raid',       true),
  ('gates',          40, 'governance', true),
  ('meetings',       41, 'governance', true),
  ('lessons',        42, 'governance', true),
  ('testing',        50, 'delivery',   true),
  ('training',       51, 'delivery',   true),
  ('cutover',        52, 'delivery',   true),
  ('migration',      53, 'delivery',   true),
  ('budget',         60, 'money',      true),
  ('resources',      61, 'money',      true),
  ('documents',      70, 'documents',  true),
  ('agents',         80, 'overview',   true);

-- ---------------------------------------------------------------- SAP Activate template
INSERT INTO template_variant (key, platform, method) VALUES
  ('sap_activate_new_implementation', 'sap_s4hana', 'sap_activate');

-- Every project type starts from the new-implementation template for now.
-- Type-specific templates arrive in later releases.
INSERT INTO project_type (key, sort, variant_key, seed_tasks) VALUES
  ('new_implementation',        1, 'sap_activate_new_implementation', true),
  ('system_conversion',         2, 'sap_activate_new_implementation', true),
  ('selective_data_transition', 3, 'sap_activate_new_implementation', true),
  ('phased_rollout',            4, 'sap_activate_new_implementation', true),
  ('upgrade',                   5, 'sap_activate_new_implementation', true),
  ('add_module',                6, 'sap_activate_new_implementation', true),
  ('support_and_run',           7, 'sap_activate_new_implementation', true),
  ('custom',                    8, 'sap_activate_new_implementation', false);

INSERT INTO template_phase (variant_key, sort, name, weight) VALUES
  ('sap_activate_new_implementation', 1, 'Discover',  8),
  ('sap_activate_new_implementation', 2, 'Prepare',  10),
  ('sap_activate_new_implementation', 3, 'Explore',  20),
  ('sap_activate_new_implementation', 4, 'Realize',  37),
  ('sap_activate_new_implementation', 5, 'Deploy',   10),
  ('sap_activate_new_implementation', 6, 'Run',      15);

-- 24 tasks and 7 milestones.
INSERT INTO template_task (variant_key, phase_sort, sort, name, is_milestone, milestone_type, start_pct, end_pct) VALUES
  ('sap_activate_new_implementation', 1, 1, 'Confirm the business case and programme scope',      false, NULL,  0,  60),
  ('sap_activate_new_implementation', 1, 2, 'Review the current landscape and data quality',      false, NULL, 30, 100),
  ('sap_activate_new_implementation', 1, 3, 'Discover phase complete',                            true,  'phase_gate', 100, 100),

  ('sap_activate_new_implementation', 2, 1, 'Establish governance and mobilise the team',         false, NULL,  0,  50),
  ('sap_activate_new_implementation', 2, 2, 'Baseline the project plan and budget',               false, NULL, 20,  80),
  ('sap_activate_new_implementation', 2, 3, 'Provision the project systems',                      false, NULL, 40, 100),
  ('sap_activate_new_implementation', 2, 4, 'Prepare phase complete',                             true,  'phase_gate', 100, 100),

  ('sap_activate_new_implementation', 3, 1, 'Hold the fit-to-standard workshops',                 false, NULL,  0,  55),
  ('sap_activate_new_implementation', 3, 2, 'Record requirements and gaps',                       false, NULL, 15,  70),
  ('sap_activate_new_implementation', 3, 3, 'Approve the solution design',                        false, NULL, 60, 100),
  ('sap_activate_new_implementation', 3, 4, 'Define the data migration approach',                 false, NULL, 40,  90),
  ('sap_activate_new_implementation', 3, 5, 'Define the test strategy',                           false, NULL, 55, 100),
  ('sap_activate_new_implementation', 3, 6, 'Explore phase complete',                             true,  'phase_gate', 100, 100),

  ('sap_activate_new_implementation', 4, 1, 'Configure the solution',                             false, NULL,  0,  45),
  ('sap_activate_new_implementation', 4, 2, 'Build the WRICEF objects',                           false, NULL,  5,  55),
  ('sap_activate_new_implementation', 4, 3, 'Mock load 1',                                        false, NULL, 30,  40),
  ('sap_activate_new_implementation', 4, 4, 'Unit test configuration and build',                  false, NULL, 35,  60),
  ('sap_activate_new_implementation', 4, 5, 'System integration test',                            false, NULL, 55,  75),
  ('sap_activate_new_implementation', 4, 6, 'Train the key users',                                false, NULL, 65,  78),
  ('sap_activate_new_implementation', 4, 7, 'User acceptance test',                               false, NULL, 78,  97),
  ('sap_activate_new_implementation', 4, 8, 'Mock load 2',                                        false, NULL, 70,  80),
  ('sap_activate_new_implementation', 4, 9, 'Realize phase complete',                             true,  'phase_gate', 100, 100),

  ('sap_activate_new_implementation', 5, 1, 'Train the end users',                                false, NULL,  0,  60),
  ('sap_activate_new_implementation', 5, 2, 'Cutover dress rehearsal',                            false, NULL, 20,  55),
  ('sap_activate_new_implementation', 5, 3, 'Cutover starts',                                     true,  'cutover_start', 70, 70),
  ('sap_activate_new_implementation', 5, 4, 'Production data load',                               false, NULL, 70,  95),
  ('sap_activate_new_implementation', 5, 5, 'Go-live readiness decision',                         true,  'phase_gate', 95, 95),
  ('sap_activate_new_implementation', 5, 6, 'Go-live',                                            true,  'go_live', 100, 100),

  ('sap_activate_new_implementation', 6, 1, 'Hypercare support',                                  false, NULL,  0,  70),
  ('sap_activate_new_implementation', 6, 2, 'Hand over to the support organisation',              false, NULL, 50,  90),
  ('sap_activate_new_implementation', 6, 3, 'Close the project and record lessons learned',       false, NULL, 80, 100);

INSERT INTO template_gate (variant_key, code, sort, name, from_phase_sort, to_phase_sort) VALUES
  ('sap_activate_new_implementation', 'QG-DISCOVER', 1, 'Discover to Prepare',  1, 2),
  ('sap_activate_new_implementation', 'QG-PREPARE',  2, 'Prepare to Explore',   2, 3),
  ('sap_activate_new_implementation', 'QG-EXPLORE',  3, 'Explore to Realize',   3, 4),
  ('sap_activate_new_implementation', 'QG-REALIZE',  4, 'Realize to Deploy',    4, 5),
  ('sap_activate_new_implementation', 'QG-DEPLOY',   5, 'Go-live readiness',    5, 6),
  ('sap_activate_new_implementation', 'QG-RUN',      6, 'Hypercare exit',       6, NULL);

-- 29 starter criteria.
INSERT INTO template_gate_criterion (variant_key, gate_code, sort, text, category, mandatory) VALUES
  ('sap_activate_new_implementation', 'QG-DISCOVER', 1, 'The business case has been approved by the sponsor',                       'approval',    true),
  ('sap_activate_new_implementation', 'QG-DISCOVER', 2, 'Scope and transition approach are agreed and written down',                'deliverable', true),
  ('sap_activate_new_implementation', 'QG-DISCOVER', 3, 'Findings of the landscape and data review have been walked through',       'deliverable', false),
  ('sap_activate_new_implementation', 'QG-DISCOVER', 4, 'Implementation partner and software subscriptions are contracted',        'condition',   false),
  ('sap_activate_new_implementation', 'QG-DISCOVER', 5, 'Funding and plan for the Prepare phase are released',                      'approval',    false),

  ('sap_activate_new_implementation', 'QG-PREPARE', 1, 'Project charter, scope statement and baseline plan are signed',             'approval',    true),
  ('sap_activate_new_implementation', 'QG-PREPARE', 2, 'Core team members are named, released and on-boarded',                      'condition',   true),
  ('sap_activate_new_implementation', 'QG-PREPARE', 3, 'A sandbox or starter system is available to the team',                      'technical',   false),
  ('sap_activate_new_implementation', 'QG-PREPARE', 4, 'Steering group, responsibilities and escalation route are in place',        'process',     false),
  ('sap_activate_new_implementation', 'QG-PREPARE', 5, 'The fit-to-standard workshop calendar is agreed with the business',         'deliverable', false),

  ('sap_activate_new_implementation', 'QG-EXPLORE', 1, 'Fit-to-standard workshops are finished for every scope item',               'deliverable', true),
  ('sap_activate_new_implementation', 'QG-EXPLORE', 2, 'Gap list and WRICEF backlog are signed by the process owners',              'approval',    true),
  ('sap_activate_new_implementation', 'QG-EXPLORE', 3, 'The solution design is approved by the design authority',                   'approval',    true),
  ('sap_activate_new_implementation', 'QG-EXPLORE', 4, 'The data migration approach is agreed, including object owners',            'deliverable', false),
  ('sap_activate_new_implementation', 'QG-EXPLORE', 5, 'The test strategy is approved',                                             'approval',    false),

  ('sap_activate_new_implementation', 'QG-REALIZE', 1, 'Configuration and WRICEF objects are built and unit tested',                'technical',   true),
  ('sap_activate_new_implementation', 'QG-REALIZE', 2, 'System integration test has passed its exit criteria',                      'condition',   true),
  ('sap_activate_new_implementation', 'QG-REALIZE', 3, 'User acceptance test is signed off by the business',                        'approval',    true),
  ('sap_activate_new_implementation', 'QG-REALIZE', 4, 'Mock load results are reconciled against the source',                       'technical',   false),
  ('sap_activate_new_implementation', 'QG-REALIZE', 5, 'Cutover plan, training plan and support model are ready',                   'deliverable', false),

  ('sap_activate_new_implementation', 'QG-DEPLOY', 1, 'Dress rehearsal and the final mock load are reconciled',                     'technical',   true),
  ('sap_activate_new_implementation', 'QG-DEPLOY', 2, 'Open defects are within the agreed limits',                                  'condition',   true),
  ('sap_activate_new_implementation', 'QG-DEPLOY', 3, 'The business has signed the go or no-go decision',                           'approval',    true),
  ('sap_activate_new_implementation', 'QG-DEPLOY', 4, 'The production system is ready and end users are trained',                   'condition',   false),
  ('sap_activate_new_implementation', 'QG-DEPLOY', 5, 'The hypercare rota is staffed and published',                                'process',     false),

  ('sap_activate_new_implementation', 'QG-RUN', 1, 'Incident volume has been stable for the agreed period',                         'condition',   true),
  ('sap_activate_new_implementation', 'QG-RUN', 2, 'Priority 1 and 2 incidents are closed or handed over with an owner',            'condition',   true),
  ('sap_activate_new_implementation', 'QG-RUN', 3, 'Knowledge transfer to the support organisation is complete',                    'process',     false),
  ('sap_activate_new_implementation', 'QG-RUN', 4, 'Lessons learned are recorded',                                                  'deliverable', false);

INSERT INTO template_workstream (variant_key, sort, name, kind) VALUES
  ('sap_activate_new_implementation',  1, 'Finance (FI)',                        'sap_module'),
  ('sap_activate_new_implementation',  2, 'Controlling (CO)',                    'sap_module'),
  ('sap_activate_new_implementation',  3, 'Sales and distribution (SD)',         'sap_module'),
  ('sap_activate_new_implementation',  4, 'Materials management (MM)',           'sap_module'),
  ('sap_activate_new_implementation',  5, 'Production planning (PP)',            'sap_module'),
  ('sap_activate_new_implementation',  6, 'Quality management (QM)',             'sap_module'),
  ('sap_activate_new_implementation',  7, 'Plant maintenance (PM)',              'sap_module'),
  ('sap_activate_new_implementation',  8, 'Extended warehouse management (EWM)', 'sap_module'),
  ('sap_activate_new_implementation',  9, 'Transportation management (TM)',      'sap_module'),
  ('sap_activate_new_implementation', 10, 'Project system (PS)',                 'sap_module'),
  ('sap_activate_new_implementation', 11, 'Human resources',                     'sap_module'),
  ('sap_activate_new_implementation', 12, 'Analytics',                           'sap_module'),
  ('sap_activate_new_implementation', 13, 'Basis',                               'sap_module'),
  ('sap_activate_new_implementation', 14, 'BTP',                                 'sap_module'),
  ('sap_activate_new_implementation', 20, 'Finance',                             'business'),
  ('sap_activate_new_implementation', 21, 'Procurement',                         'business'),
  ('sap_activate_new_implementation', 22, 'Supply chain',                        'business'),
  ('sap_activate_new_implementation', 23, 'Manufacturing',                       'business'),
  ('sap_activate_new_implementation', 24, 'Sales',                               'business'),
  ('sap_activate_new_implementation', 25, 'Customer service',                    'business'),
  ('sap_activate_new_implementation', 26, 'Reporting and analytics',             'business'),
  ('sap_activate_new_implementation', 27, 'Integration',                         'business'),
  ('sap_activate_new_implementation', 28, 'Custom development',                  'business'),
  ('sap_activate_new_implementation', 29, 'Data migration',                      'business'),
  ('sap_activate_new_implementation', 30, 'Security and authorisations',         'business'),
  ('sap_activate_new_implementation', 31, 'Infrastructure',                      'business'),
  ('sap_activate_new_implementation', 32, 'IT operations',                       'business'),
  ('sap_activate_new_implementation', 33, 'Testing',                             'business'),
  ('sap_activate_new_implementation', 34, 'Training',                            'business'),
  ('sap_activate_new_implementation', 35, 'Cutover',                             'business'),
  ('sap_activate_new_implementation', 36, 'Change management',                   'business'),
  ('sap_activate_new_implementation', 37, 'Project management',                  'business');
