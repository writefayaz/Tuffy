-- Failed password sign-ins, kept only long enough to slow down password guessing.
-- A row is written for every failure, whether or not the email belongs to an account,
-- so the limit gives nothing away about which emails are registered.
CREATE TABLE sign_in_attempt (
  email        text NOT NULL,
  attempted_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sign_in_attempt_email_idx ON sign_in_attempt (email, attempted_at);
