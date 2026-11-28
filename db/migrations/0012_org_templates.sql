-- Templates an organisation has changed. The built-in templates stay as they are; the
-- first change copies one for that organisation, and new projects there start from the copy.

ALTER TABLE template_variant
  -- NULL for a built-in template; otherwise the organisation that owns this copy.
  ADD COLUMN org_id   uuid REFERENCES organisation (id) ON DELETE CASCADE,
  -- The built-in template this copy was made from.
  ADD COLUMN base_key text REFERENCES template_variant (key);

-- Which copy an organisation uses for a project type.
CREATE TABLE org_template (
  org_id       uuid NOT NULL REFERENCES organisation (id) ON DELETE CASCADE,
  project_type text NOT NULL REFERENCES project_type (key),
  variant_key  text NOT NULL REFERENCES template_variant (key) ON DELETE CASCADE,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  updated_by   uuid REFERENCES app_user (id) ON DELETE SET NULL,
  PRIMARY KEY (org_id, project_type)
);
