-- Phase 5: status reports with frozen snapshots, dashboards, and exchange rates for the
-- portfolio view.

CREATE TABLE status_report (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id       uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no        text,
  report_type      text NOT NULL CHECK (report_type IN ('weekly', 'monthly', 'ad_hoc')),
  period_start     date NOT NULL,
  period_end       date NOT NULL,
  status           text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'final')),
  -- Written by the project manager.
  commentary       text,
  achievements     text,
  planned_next     text,
  decisions_needed text,
  -- The figures as they stood when the report was generated. A final report is drawn
  -- from this copy alone, so it never changes.
  snapshot         jsonb NOT NULL,
  generated_at     timestamptz NOT NULL DEFAULT now(),
  finalized_at     timestamptz,
  finalized_by     uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_by       uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK (period_end >= period_start)
);
CREATE INDEX status_report_project_idx ON status_report (project_id, period_end DESC);

CREATE TABLE dashboard (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  name          text NOT NULL,
  -- 'main' is shared with the project; 'private' is seen only by its owner.
  visibility    text NOT NULL DEFAULT 'main' CHECK (visibility IN ('main', 'private')),
  owner_user_id uuid REFERENCES app_user (id) ON DELETE CASCADE,
  -- An ordered list of widgets; see src/lib/widgets.ts for the shape.
  widgets       jsonb NOT NULL DEFAULT '[]',
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz
);
CREATE INDEX dashboard_project_idx ON dashboard (project_id);

-- Manual exchange rates into the organisation's reporting currency. There are no live rates.
CREATE TABLE org_exchange_rate (
  org_id   uuid NOT NULL REFERENCES organisation (id) ON DELETE CASCADE,
  currency text NOT NULL CHECK (currency ~ '^[A-Z]{3}$'),
  -- One unit of `currency` is worth this many units of the reporting currency.
  rate     numeric(18, 8) NOT NULL CHECK (rate > 0),
  as_of    date NOT NULL,
  PRIMARY KEY (org_id, currency)
);
