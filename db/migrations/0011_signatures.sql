-- E-signature. A request freezes a copy of a record and its fingerprint; each signer
-- confirms with a one-time code sent to their account's email address.

INSERT INTO module (key, sort, area, can_disable, default_enabled) VALUES ('signatures', 71, 'documents', true, true);
INSERT INTO project_module (project_id, module_key, enabled) SELECT id, 'signatures', true FROM project ON CONFLICT DO NOTHING;

CREATE TABLE signature_request (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id    uuid NOT NULL REFERENCES project (id) ON DELETE CASCADE,
  record_no     text,
  target_type   text NOT NULL CHECK (target_type IN ('gate', 'status_report', 'change', 'document', 'cutover')),
  target_id     uuid NOT NULL,
  target_label  text NOT NULL,
  -- What the signers are shown: a copy of the record taken when the request was made.
  snapshot      jsonb NOT NULL,
  -- SHA-256 of that copy. The record is hashed again before every signature.
  fingerprint   text NOT NULL,
  sign_order    text NOT NULL DEFAULT 'parallel' CHECK (sign_order IN ('sequential', 'parallel')),
  message       text,
  status        text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'declined', 'cancelled', 'changed')),
  requested_by  uuid REFERENCES app_user (id) ON DELETE SET NULL,
  created_at    timestamptz NOT NULL DEFAULT now(),
  completed_at  timestamptz,
  -- The certificate filed in the document register when everyone has signed.
  certificate_document_id uuid REFERENCES document (id) ON DELETE SET NULL
);
CREATE INDEX signature_request_project_idx ON signature_request (project_id, created_at DESC);

CREATE TABLE signature_signer (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  request_id      uuid NOT NULL REFERENCES signature_request (id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  position        int  NOT NULL,
  status          text NOT NULL DEFAULT 'waiting' CHECK (status IN ('waiting', 'signed', 'declined')),
  -- The name the person typed as their signature.
  signed_name     text,
  signed_at       timestamptz,
  decline_reason  text,
  -- Only a hash of the one-time code is kept.
  code_hash       text,
  code_expires_at timestamptz,
  code_attempts   int NOT NULL DEFAULT 0,
  UNIQUE (request_id, user_id)
);
