-- Phase 0 schema. Migrations are append-only: never edit a file that has been released.

-- ---------------------------------------------------------------- people and sign-in
CREATE TABLE app_user (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         text NOT NULL,
  name          text NOT NULL,
  password_hash text NOT NULL,
  disabled      boolean NOT NULL DEFAULT false,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX app_user_email_key ON app_user (lower(email));

-- ---------------------------------------------------------------- roles and permissions
CREATE TABLE role (
  key             text PRIMARY KEY,
  sort            int  NOT NULL,
  default_landing text NOT NULL DEFAULT 'summary'
);

CREATE TABLE permission (
  key       text PRIMARY KEY,
  group_key text NOT NULL,
  sort      int  NOT NULL
);

CREATE TABLE role_permission (
  role_key       text NOT NULL REFERENCES role (key) ON DELETE CASCADE,
  permission_key text NOT NULL REFERENCES permission (key) ON DELETE CASCADE,
  PRIMARY KEY (role_key, permission_key)
);

-- ---------------------------------------------------------------- organisations
CREATE TABLE organisation (
  id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name               text NOT NULL,
  short_code         text NOT NULL,
  status             text NOT NULL DEFAULT 'active'
                       CHECK (status IN ('active', 'inactive', 'archived')),
  industry           text,
  country            text,
  primary_contact    text,
  contact_email      text,
  notes              text,
  reporting_currency text NOT NULL DEFAULT 'USD',
  ai_enabled         boolean NOT NULL DEFAULT false,
  created_by         uuid REFERENCES app_user (id),
  created_at         timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX organisation_short_code_key ON organisation (upper(short_code));

CREATE TABLE org_member (
  org_id     uuid NOT NULL REFERENCES organisation (id) ON DELETE CASCADE,
  user_id    uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  role_key   text NOT NULL REFERENCES role (key),
  is_owner   boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (org_id, user_id)
);

CREATE TABLE session (
  token_hash   text PRIMARY KEY,
  user_id      uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  -- "View as role": an admin previews the app with another role's permissions.
  view_as_role text REFERENCES role (key),
  view_as_org  uuid REFERENCES organisation (id) ON DELETE CASCADE,
  expires_at   timestamptz NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- templates (seed data)
CREATE TABLE template_variant (
  key      text PRIMARY KEY,
  platform text NOT NULL,
  method   text NOT NULL
);

CREATE TABLE project_type (
  key         text PRIMARY KEY,
  sort        int  NOT NULL,
  variant_key text NOT NULL REFERENCES template_variant (key),
  seed_tasks  boolean NOT NULL DEFAULT true
);

CREATE TABLE template_phase (
  variant_key text NOT NULL REFERENCES template_variant (key) ON DELETE CASCADE,
  sort        int  NOT NULL,
  name        text NOT NULL,
  -- Share of the project's duration, in percent. The shares of a variant sum to 100.
  weight      numeric NOT NULL,
  PRIMARY KEY (variant_key, sort)
);

CREATE TABLE template_task (
  variant_key    text NOT NULL,
  phase_sort     int  NOT NULL,
  sort           int  NOT NULL,
  name           text NOT NULL,
  is_milestone   boolean NOT NULL DEFAULT false,
  milestone_type text,
  -- Position inside the phase, in percent of the phase's duration.
  start_pct      numeric NOT NULL,
  end_pct        numeric NOT NULL,
  PRIMARY KEY (variant_key, phase_sort, sort),
  FOREIGN KEY (variant_key, phase_sort) REFERENCES template_phase (variant_key, sort) ON DELETE CASCADE
);

CREATE TABLE template_gate (
  variant_key     text NOT NULL REFERENCES template_variant (key) ON DELETE CASCADE,
  code            text NOT NULL,
  sort            int  NOT NULL,
  name            text NOT NULL,
  from_phase_sort int  NOT NULL,
  -- NULL means the gate closes the project.
  to_phase_sort   int,
  PRIMARY KEY (variant_key, code)
);

CREATE TABLE template_gate_criterion (
  variant_key text NOT NULL,
  gate_code   text NOT NULL,
  sort        int  NOT NULL,
  text        text NOT NULL,
  category    text NOT NULL,
  mandatory   boolean NOT NULL DEFAULT false,
  PRIMARY KEY (variant_key, gate_code, sort),
  FOREIGN KEY (variant_key, gate_code) REFERENCES template_gate (variant_key, code) ON DELETE CASCADE
);

CREATE TABLE template_workstream (
  variant_key text NOT NULL REFERENCES template_variant (key) ON DELETE CASCADE,
  sort        int  NOT NULL,
  name        text NOT NULL,
  kind        text NOT NULL CHECK (kind IN ('sap_module', 'business')),
  PRIMARY KEY (variant_key, sort)
);

CREATE TABLE module (
  key         text PRIMARY KEY,
  sort        int  NOT NULL,
  area        text NOT NULL,
  can_disable boolean NOT NULL DEFAULT true
);

-- ---------------------------------------------------------------- projects
CREATE TABLE project (
  id                     uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  org_id                 uuid NOT NULL REFERENCES organisation (id) ON DELETE CASCADE,
  name                   text NOT NULL,
  code                   text NOT NULL,
  description            text,
  platform               text NOT NULL DEFAULT 'sap_s4hana',
  method                 text NOT NULL DEFAULT 'sap_activate',
  project_type           text NOT NULL REFERENCES project_type (key),
  variant_key            text NOT NULL REFERENCES template_variant (key),
  current_phase_id       uuid,
  start_date             date NOT NULL,
  end_date               date NOT NULL,
  status                 text NOT NULL DEFAULT 'planning'
                           CHECK (status IN ('planning', 'in_progress', 'on_hold', 'completed', 'cancelled', 'closed')),
  scope_status           text CHECK (scope_status IN ('baselined', 'changed', 'under_review')),
  -- The project manager's own rating. Shown only when it is worse than the computed one.
  health_override        text CHECK (health_override IN ('green', 'amber', 'red')),
  budget                 numeric(16, 2),
  currency               text NOT NULL DEFAULT 'USD',
  contingency            numeric(16, 2),
  forecast_at_completion numeric(16, 2),
  archived_at            timestamptz,
  created_by             uuid REFERENCES app_user (id),
  created_at             timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date > start_date)
);
CREATE UNIQUE INDEX project_org_code_key ON project (org_id, upper(code));

CREATE TABLE phase (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  name       text NOT NULL,
  sort       int  NOT NULL,
  start_date date,
  end_date   date
);
CREATE INDEX phase_project_idx ON phase (project_id, sort);

ALTER TABLE project
  ADD CONSTRAINT project_current_phase_fk
  FOREIGN KEY (current_phase_id) REFERENCES phase (id) ON DELETE SET NULL;

CREATE TABLE project_workstream (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  name       text NOT NULL,
  kind       text NOT NULL,
  sort       int  NOT NULL
);

CREATE TABLE project_module (
  project_id uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  module_key text NOT NULL REFERENCES module (key),
  enabled    boolean NOT NULL DEFAULT true,
  PRIMARY KEY (project_id, module_key)
);

CREATE TABLE project_member (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id       uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  user_id          uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (project_id, user_id)
);

-- A member may hold several roles on one project; permissions are the union.
CREATE TABLE project_member_role (
  project_member_id uuid NOT NULL REFERENCES project_member (id) ON DELETE CASCADE,
  role_key          text NOT NULL REFERENCES role (key),
  PRIMARY KEY (project_member_id, role_key)
);

CREATE TABLE task (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id       uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  phase_id         uuid REFERENCES phase (id) ON DELETE SET NULL,
  parent_id        uuid REFERENCES task (id) ON DELETE CASCADE,
  name             text NOT NULL,
  description      text,
  status           text NOT NULL DEFAULT 'not_started'
                     CHECK (status IN ('not_started', 'in_progress', 'completed', 'blocked', 'delayed')),
  priority         text NOT NULL DEFAULT 'medium'
                     CHECK (priority IN ('low', 'medium', 'high', 'critical')),
  workstream_id    uuid REFERENCES project_workstream (id) ON DELETE SET NULL,
  start_date       date NOT NULL,
  end_date         date NOT NULL,
  progress         int  NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
  is_milestone     boolean NOT NULL DEFAULT false,
  milestone_type   text,
  assignee_user_id uuid REFERENCES app_user (id) ON DELETE SET NULL,
  -- For people who have no account.
  assignee_text    text,
  sort             int  NOT NULL DEFAULT 0,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (end_date >= start_date)
);
CREATE INDEX task_project_idx ON task (project_id, phase_id, sort);

CREATE TABLE quality_gate (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id     uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  code           text NOT NULL,
  name           text NOT NULL,
  sort           int  NOT NULL,
  from_phase_id  uuid NOT NULL REFERENCES phase (id) ON DELETE RESTRICT,
  -- NULL means passing this gate closes the project.
  to_phase_id    uuid REFERENCES phase (id) ON DELETE RESTRICT,
  planned_date   date,
  owner_user_id  uuid REFERENCES app_user (id) ON DELETE SET NULL,
  status         text NOT NULL DEFAULT 'not_started'
                   CHECK (status IN ('not_started', 'in_progress', 'ready_for_review', 'in_review',
                                     'passed', 'conditionally_passed', 'failed', 'deferred')),
  decision_date  date,
  decided_by     uuid REFERENCES app_user (id) ON DELETE SET NULL,
  conditions     text,
  conditions_due date,
  notes          text,
  UNIQUE (project_id, code)
);

CREATE TABLE gate_criterion (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  gate_id       uuid NOT NULL REFERENCES quality_gate (id) ON DELETE CASCADE,
  sort          int  NOT NULL,
  text          text NOT NULL,
  category      text NOT NULL
                  CHECK (category IN ('deliverable', 'approval', 'condition', 'technical', 'process')),
  status        text NOT NULL DEFAULT 'not_started'
                  CHECK (status IN ('not_started', 'in_progress', 'met', 'not_met', 'waived', 'not_applicable')),
  mandatory     boolean NOT NULL DEFAULT false,
  owner_user_id uuid REFERENCES app_user (id) ON DELETE SET NULL,
  signoff_by    uuid REFERENCES app_user (id) ON DELETE SET NULL,
  signoff_date  date,
  notes         text
);
CREATE INDEX gate_criterion_gate_idx ON gate_criterion (gate_id, sort);

-- ---------------------------------------------------------------- record numbers and audit
-- Human-readable record numbers such as TW-RISK-014, one sequence per project and type.
CREATE TABLE id_sequence (
  project_id  uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_type text NOT NULL,
  last_value  int  NOT NULL DEFAULT 0,
  PRIMARY KEY (project_id, record_type)
);

CREATE TABLE audit_log (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  at           timestamptz NOT NULL DEFAULT now(),
  user_id      uuid REFERENCES app_user (id) ON DELETE SET NULL,
  org_id       uuid REFERENCES organisation (id) ON DELETE CASCADE,
  project_id   uuid REFERENCES project (id) ON DELETE SET NULL,
  action       text NOT NULL,
  entity_type  text NOT NULL,
  entity_id    text,
  entity_label text,
  details      jsonb
);
CREATE INDEX audit_log_org_idx ON audit_log (org_id, at DESC);
