-- Single sign-on. A person's identity at the identity provider is linked to their account
-- here, so later sign-ins match on the provider's own stable id, not on an email address.
CREATE TABLE user_identity (
  issuer     text NOT NULL,
  subject    text NOT NULL,
  user_id    uuid NOT NULL REFERENCES app_user (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (issuer, subject)
);
CREATE INDEX user_identity_user_idx ON user_identity (user_id);
