-- Phase 6: agents. An agent never writes to a register. It records a run, and for each
-- record it suggests, a proposal that a person must accept.

CREATE TABLE agent_run (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id  uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  agent       text NOT NULL CHECK (agent IN ('raid', 'health', 'status_report')),
  -- A short description of what the agent was given, for the run list.
  input_label text,
  -- For agents that produce one document-like result instead of proposals.
  result      jsonb,
  model       text,
  created_by  uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_run_project_idx ON agent_run (project_id, created_at DESC);

CREATE TABLE agent_proposal (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  run_id        uuid NOT NULL REFERENCES agent_run (id) ON DELETE CASCADE,
  project_id    uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  register_key  text NOT NULL,
  -- The field values the agent suggests, in the shape the register saves.
  field_values  jsonb NOT NULL,
  -- The passage of the source text the suggestion came from.
  source_quote  text,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'rejected')),
  reject_reason text,
  -- The record created when the proposal was accepted.
  record_id     uuid,
  decided_by    uuid REFERENCES app_user (id) ON DELETE SET NULL,
  decided_at    timestamptz
);
CREATE INDEX agent_proposal_project_idx ON agent_proposal (project_id, status);
