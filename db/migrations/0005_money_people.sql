-- Phase 3: budget lines, the cost log, resources with monthly allocations, and fixed-fee
-- contracts with payment milestones.

-- The Money area gets a tab for the cost log and one for contracts.
UPDATE module SET sort = 63 WHERE key = 'resources';
INSERT INTO module (key, sort, area, can_disable, default_enabled) VALUES
  ('costs',     61, 'money', true, true),
  ('contracts', 62, 'money', true, true);
INSERT INTO project_module (project_id, module_key, enabled)
SELECT p.id, m.key, true FROM project p CROSS JOIN module m WHERE m.key IN ('costs', 'contracts')
ON CONFLICT DO NOTHING;

CREATE TABLE budget_line (
  id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id     uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no      text,
  description    text NOT NULL,
  category       text NOT NULL,
  planned_amount numeric(16, 2) NOT NULL,
  workstream_id  uuid REFERENCES project_workstream (id) ON DELETE SET NULL,
  notes          text,
  created_by     uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz
);
CREATE INDEX budget_line_project_idx ON budget_line (project_id);

CREATE TABLE contract (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id      uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no       text,
  vendor          text NOT NULL,
  contract_value  numeric(16, 2) NOT NULL,
  reference       text,
  owner_user_id   uuid REFERENCES app_user (id) ON DELETE SET NULL,
  start_date      date,
  end_date        date,
  status          text NOT NULL DEFAULT 'draft',
  budget_category text,
  scope_text      text,
  notes           text,
  created_by      uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz
);
CREATE INDEX contract_project_idx ON contract (project_id);

CREATE TABLE payment_milestone (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no   text,
  contract_id uuid NOT NULL REFERENCES contract (id) ON DELETE CASCADE,
  name        text NOT NULL,
  amount      numeric(16, 2) NOT NULL,
  due_date    date NOT NULL,
  status      text NOT NULL DEFAULT 'planned',
  paid_on     date,
  created_by  uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz
);
CREATE INDEX payment_milestone_project_idx ON payment_milestone (project_id, contract_id);

CREATE TABLE cost_entry (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id          uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no           text,
  description         text NOT NULL,
  category            text NOT NULL,
  amount              numeric(16, 2) NOT NULL,
  cost_date           date NOT NULL,
  budgeted            boolean NOT NULL DEFAULT true,
  -- How the cost is counted: on its own, or in place of planned payroll or contractor cost.
  booked_as           text NOT NULL DEFAULT 'other' CHECK (booked_as IN ('other', 'payroll', 'contractor')),
  -- An invoice for a fixed-fee contract; the contract's milestones carry the money.
  contract_id         uuid REFERENCES contract (id) ON DELETE SET NULL,
  workstream_id       uuid REFERENCES project_workstream (id) ON DELETE SET NULL,
  vendor              text,
  invoice_reference   text,
  change_request_id   uuid REFERENCES change_request (id) ON DELETE SET NULL,
  task_id             uuid REFERENCES task (id) ON DELETE SET NULL,
  approved_by_user_id uuid REFERENCES app_user (id) ON DELETE SET NULL,
  notes               text,
  created_by          uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz
);
CREATE INDEX cost_entry_project_idx ON cost_entry (project_id, cost_date);

CREATE TABLE resource (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no     text,
  name          text NOT NULL,
  role_title    text NOT NULL,
  kind          text NOT NULL DEFAULT 'payroll' CHECK (kind IN ('payroll', 'contractor', 'contract_team')),
  status        text NOT NULL DEFAULT 'active',
  workstream_id uuid REFERENCES project_workstream (id) ON DELETE SET NULL,
  organisation  text,
  email         text,
  start_date    date,
  end_date      date,
  cost_category text,
  -- Payroll: annual cost, or a day rate that is turned into one. Contractor: day rate.
  annual_cost   numeric(16, 2),
  day_rate      numeric(12, 2),
  fte_pct       int CHECK (fte_pct BETWEEN 1 AND 100),
  planned_days  int,
  agency        text,
  created_by    uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz
);
CREATE INDEX resource_project_idx ON resource (project_id);

-- One row per person per month: allocation in percent (payroll) or days (contractor).
CREATE TABLE resource_month (
  resource_id uuid NOT NULL REFERENCES resource (id) ON DELETE CASCADE,
  month       date NOT NULL CHECK (extract(day FROM month) = 1),
  value       numeric(6, 2) NOT NULL CHECK (value >= 0),
  PRIMARY KEY (resource_id, month)
);
