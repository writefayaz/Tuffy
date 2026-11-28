-- Phase 1: plan baseline, RAID registers, approvals, meetings and lessons learned.

ALTER TABLE task
  ADD COLUMN baseline_start date,
  ADD COLUMN baseline_end   date,
  ADD COLUMN created_by     uuid REFERENCES app_user (id) ON DELETE SET NULL,
  ADD COLUMN updated_at     timestamptz;
ALTER TABLE project ADD COLUMN baseline_set_at timestamptz;

CREATE TABLE meeting (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no     text,
  title         text NOT NULL,
  meeting_type  text NOT NULL,
  status        text NOT NULL DEFAULT 'draft',
  meeting_date  date NOT NULL,
  start_time    text,
  duration_min  int,
  location      text,
  next_meeting  date,
  attendees     text,
  agenda        text,
  minutes       text,
  created_by    uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz
);
CREATE INDEX meeting_project_idx ON meeting (project_id);

CREATE TABLE risk (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id       uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no        text,
  title            text NOT NULL,
  category         text,
  status           text NOT NULL DEFAULT 'open',
  probability      int  NOT NULL DEFAULT 2 CHECK (probability BETWEEN 1 AND 4),
  impact           int  NOT NULL DEFAULT 2 CHECK (impact BETWEEN 1 AND 4),
  owner_user_id    uuid REFERENCES app_user (id) ON DELETE SET NULL,
  mitigation       text,
  contingency      text,
  task_id          uuid REFERENCES task (id) ON DELETE SET NULL,
  raised_date      date,
  target_date      date,
  created_by       uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz
);
CREATE INDEX risk_project_idx ON risk (project_id);

CREATE TABLE issue (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id          uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no           text,
  title               text NOT NULL,
  description         text,
  category            text,
  severity            text NOT NULL DEFAULT 'medium',
  impact_area         text,
  workstream_id       uuid REFERENCES project_workstream (id) ON DELETE SET NULL,
  status              text NOT NULL DEFAULT 'open',
  priority            text NOT NULL DEFAULT 'medium',
  environment         text,
  blocker             boolean NOT NULL DEFAULT false,
  reported_by_user_id uuid REFERENCES app_user (id) ON DELETE SET NULL,
  reported_date       date,
  assignee_user_id    uuid REFERENCES app_user (id) ON DELETE SET NULL,
  target_date         date,
  task_id             uuid REFERENCES task (id) ON DELETE SET NULL,
  source_risk_id      uuid REFERENCES risk (id) ON DELETE SET NULL,
  resolution          text,
  resolution_date     date,
  root_cause          text,
  workaround          text,
  created_by          uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz
);
CREATE INDEX issue_project_idx ON issue (project_id);

CREATE TABLE action_item (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id       uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no        text,
  description      text NOT NULL,
  assignee_user_id uuid REFERENCES app_user (id) ON DELETE SET NULL,
  due_date         date NOT NULL,
  priority         text NOT NULL DEFAULT 'medium',
  status           text NOT NULL DEFAULT 'open',
  task_id          uuid REFERENCES task (id) ON DELETE SET NULL,
  meeting_id       uuid REFERENCES meeting (id) ON DELETE SET NULL,
  resolution_notes text,
  completed_date   date,
  created_by       uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz
);
CREATE INDEX action_item_project_idx ON action_item (project_id);

CREATE TABLE decision (
  id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id           uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no            text,
  title                text NOT NULL,
  description          text NOT NULL,
  category             text NOT NULL,
  workstream_id        uuid REFERENCES project_workstream (id) ON DELETE SET NULL,
  status               text NOT NULL DEFAULT 'proposed',
  decision_date        date,
  decided_by_user_id   uuid REFERENCES app_user (id) ON DELETE SET NULL,
  meeting_id           uuid REFERENCES meeting (id) ON DELETE SET NULL,
  rationale            text,
  alternatives         text,
  impact_assessment    text,
  superseded_by_id     uuid REFERENCES decision (id) ON DELETE SET NULL,
  -- Shared approval flow: one named approver, one open request at a time.
  approver_user_id     uuid REFERENCES app_user (id) ON DELETE SET NULL,
  approval_status      text CHECK (approval_status IN ('pending', 'approved', 'rejected', 'changes_requested')),
  approval_comment     text,
  approval_requested_by uuid REFERENCES app_user (id) ON DELETE SET NULL,
  approval_at          timestamptz,
  created_by           uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz
);
CREATE INDEX decision_project_idx ON decision (project_id);

CREATE TABLE lesson (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id          uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no           text,
  title               text NOT NULL,
  description         text NOT NULL,
  category            text NOT NULL,
  phase_id            uuid REFERENCES phase (id) ON DELETE SET NULL,
  workstream_id       uuid REFERENCES project_workstream (id) ON DELETE SET NULL,
  impact_area         text NOT NULL,
  contributor_user_id uuid REFERENCES app_user (id) ON DELETE SET NULL,
  risk_id             uuid REFERENCES risk (id) ON DELETE SET NULL,
  issue_id            uuid REFERENCES issue (id) ON DELETE SET NULL,
  created_by          uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz
);
CREATE INDEX lesson_project_idx ON lesson (project_id);
