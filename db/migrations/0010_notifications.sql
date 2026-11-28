-- Email notifications. An event writes a row here in the same transaction as the change;
-- a background sender delivers it. Nothing is written unless mail is set up.
CREATE TABLE notification (
  id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  kind        text NOT NULL,
  subject     text NOT NULL,
  body        text NOT NULL,
  -- A path inside the app, turned into a full address when the email is sent.
  link        text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  sent_at     timestamptz,
  attempts    int NOT NULL DEFAULT 0,
  next_try_at timestamptz NOT NULL DEFAULT now(),
  last_error  text
);
CREATE INDEX notification_pending_idx ON notification (next_try_at) WHERE sent_at IS NULL;

-- Each person chooses what they are emailed about.
ALTER TABLE app_user
  ADD COLUMN email_notifications boolean NOT NULL DEFAULT true,
  ADD COLUMN email_digest        boolean NOT NULL DEFAULT true,
  ADD COLUMN last_digest_on      date;
