-- CovenantEvidenceDesk PostgreSQL initial relational foundation.
-- Do not modify an applied migration. Add a new numbered migration.

CREATE TABLE organisations (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 200),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended', 'archived')),
  created_at TEXT NOT NULL DEFAULT
    (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  updated_at TEXT NOT NULL DEFAULT
    (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL
    CHECK (length(trim(email)) BETWEEN 3 AND 320),
  display_name TEXT NOT NULL
    CHECK (length(trim(display_name)) BETWEEN 1 AND 200),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended', 'disabled')),
  created_at TEXT NOT NULL DEFAULT
    (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  updated_at TEXT NOT NULL DEFAULT
    (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
);

CREATE UNIQUE INDEX idx_users_email_nocase ON users (lower(email));

CREATE TABLE workspaces (
  id TEXT NOT NULL,
  organisation_id TEXT NOT NULL,
  name TEXT NOT NULL CHECK (length(trim(name)) BETWEEN 1 AND 200),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'archived')),
  created_at TEXT NOT NULL DEFAULT
    (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  updated_at TEXT NOT NULL DEFAULT
    (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  PRIMARY KEY (organisation_id, id),
  FOREIGN KEY (organisation_id) REFERENCES organisations(id)
    ON DELETE RESTRICT
);

CREATE TABLE organisation_memberships (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role_key TEXT NOT NULL CHECK (length(trim(role_key)) > 0),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended', 'revoked')),
  created_at TEXT NOT NULL DEFAULT
    (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  UNIQUE (organisation_id, user_id),
  UNIQUE (organisation_id, id),
  FOREIGN KEY (organisation_id) REFERENCES organisations(id)
    ON DELETE RESTRICT,
  FOREIGN KEY (user_id) REFERENCES users(id)
    ON DELETE RESTRICT
);

CREATE TABLE workspace_memberships (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  role_key TEXT NOT NULL CHECK (length(trim(role_key)) > 0),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'suspended', 'revoked')),
  created_at TEXT NOT NULL DEFAULT
    (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  UNIQUE (organisation_id, workspace_id, user_id),
  FOREIGN KEY (organisation_id, workspace_id)
    REFERENCES workspaces(organisation_id, id) ON DELETE RESTRICT,
  FOREIGN KEY (organisation_id, user_id)
    REFERENCES organisation_memberships(organisation_id, user_id)
    ON DELETE RESTRICT
);

CREATE TABLE documents (
  id TEXT NOT NULL,
  organisation_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 500),
  status TEXT NOT NULL DEFAULT 'active'
    CHECK (status IN ('active', 'archived', 'superseded')),
  created_at TEXT NOT NULL DEFAULT
    (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  updated_at TEXT NOT NULL DEFAULT
    (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  PRIMARY KEY (organisation_id, workspace_id, id),
  FOREIGN KEY (organisation_id, workspace_id)
    REFERENCES workspaces(organisation_id, id) ON DELETE RESTRICT
);

CREATE TABLE document_versions (
  id TEXT PRIMARY KEY,
  organisation_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  document_id TEXT NOT NULL,
  version_number INTEGER NOT NULL CHECK (version_number > 0),
  sha256 TEXT NOT NULL CHECK (
    length(sha256) = 64 AND sha256 !~ '[^0-9a-f]'
  ),
  original_filename TEXT NOT NULL
    CHECK (length(trim(original_filename)) BETWEEN 1 AND 255),
  media_type TEXT NOT NULL DEFAULT 'application/pdf',
  byte_size BIGINT NOT NULL CHECK (byte_size > 0),
  storage_key TEXT NOT NULL CHECK (length(trim(storage_key)) > 0),
  imported_at TEXT NOT NULL DEFAULT
    (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  UNIQUE (organisation_id, workspace_id, document_id, version_number),
  UNIQUE (organisation_id, workspace_id, id),
  FOREIGN KEY (organisation_id, workspace_id, document_id)
    REFERENCES documents(organisation_id, workspace_id, id)
    ON DELETE RESTRICT
);

CREATE INDEX idx_document_versions_fingerprint
  ON document_versions(sha256);

CREATE TABLE agreements (
  id TEXT NOT NULL,
  organisation_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  reference TEXT,
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 500),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN ('draft', 'active', 'expired', 'terminated', 'archived')),
  effective_from TEXT,
  effective_to TEXT,
  created_at TEXT NOT NULL DEFAULT
    (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  updated_at TEXT NOT NULL DEFAULT
    (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  PRIMARY KEY (organisation_id, workspace_id, id),
  FOREIGN KEY (organisation_id, workspace_id)
    REFERENCES workspaces(organisation_id, id) ON DELETE RESTRICT,
  CHECK (
    effective_from IS NULL OR effective_to IS NULL OR
    effective_to >= effective_from
  )
);

CREATE TABLE obligations (
  id TEXT NOT NULL,
  organisation_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  agreement_id TEXT NOT NULL,
  reference TEXT NOT NULL CHECK (length(trim(reference)) > 0),
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 500),
  description TEXT,
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN (
      'draft', 'active', 'under_review', 'fulfilled',
      'overdue', 'disputed', 'waived', 'archived'
    )),
  due_date TEXT,
  created_at TEXT NOT NULL DEFAULT
    (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  updated_at TEXT NOT NULL DEFAULT
    (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  PRIMARY KEY (organisation_id, workspace_id, id),
  UNIQUE (organisation_id, workspace_id, reference),
  FOREIGN KEY (organisation_id, workspace_id, agreement_id)
    REFERENCES agreements(organisation_id, workspace_id, id)
    ON DELETE RESTRICT
);

CREATE TABLE amendments (
  id TEXT NOT NULL,
  organisation_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  agreement_id TEXT NOT NULL,
  reference TEXT NOT NULL CHECK (length(trim(reference)) > 0),
  title TEXT NOT NULL CHECK (length(trim(title)) BETWEEN 1 AND 500),
  status TEXT NOT NULL DEFAULT 'draft'
    CHECK (status IN (
      'draft', 'under_review', 'approved', 'rejected',
      'effective', 'superseded'
    )),
  effective_date TEXT,
  created_at TEXT NOT NULL DEFAULT
    (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  updated_at TEXT NOT NULL DEFAULT
    (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  PRIMARY KEY (organisation_id, workspace_id, id),
  UNIQUE (organisation_id, workspace_id, reference),
  FOREIGN KEY (organisation_id, workspace_id, agreement_id)
    REFERENCES agreements(organisation_id, workspace_id, id)
    ON DELETE RESTRICT
);

CREATE TABLE evidence_records (
  id TEXT NOT NULL,
  organisation_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  obligation_id TEXT,
  document_version_id TEXT,
  evidence_type TEXT NOT NULL DEFAULT 'document',
  description TEXT,
  status TEXT NOT NULL DEFAULT 'submitted'
    CHECK (status IN (
      'submitted', 'under_review', 'verified',
      'rejected', 'disputed', 'superseded', 'withdrawn'
    )),
  submitted_by TEXT,
  submitted_at TEXT NOT NULL DEFAULT
    (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  created_at TEXT NOT NULL DEFAULT
    (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  PRIMARY KEY (organisation_id, workspace_id, id),
  FOREIGN KEY (organisation_id, workspace_id, obligation_id)
    REFERENCES obligations(organisation_id, workspace_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (organisation_id, workspace_id, document_version_id)
    REFERENCES document_versions(organisation_id, workspace_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (organisation_id, submitted_by)
    REFERENCES organisation_memberships(organisation_id, user_id)
    ON DELETE RESTRICT,
  CHECK (obligation_id IS NOT NULL OR description IS NOT NULL)
);

CREATE INDEX idx_obligations_due_date
  ON obligations(organisation_id, workspace_id, due_date);

CREATE INDEX idx_evidence_obligation
  ON evidence_records(organisation_id, workspace_id, obligation_id);

CREATE TABLE audit_events (
  id TEXT PRIMARY KEY,
  organisation_id TEXT,
  workspace_id TEXT,
  actor_user_id TEXT,
  action TEXT NOT NULL CHECK (length(trim(action)) > 0),
  entity_type TEXT NOT NULL CHECK (length(trim(entity_type)) > 0),
  entity_id TEXT NOT NULL CHECK (length(trim(entity_id)) > 0),
  occurred_at TEXT NOT NULL DEFAULT
    (to_char(clock_timestamp() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')),
  metadata_json TEXT NOT NULL DEFAULT '{}'
    CHECK (metadata_json::jsonb IS NOT NULL),
  FOREIGN KEY (organisation_id) REFERENCES organisations(id)
    ON DELETE RESTRICT,
  FOREIGN KEY (organisation_id, workspace_id)
    REFERENCES workspaces(organisation_id, id)
    ON DELETE RESTRICT,
  FOREIGN KEY (actor_user_id) REFERENCES users(id)
    ON DELETE RESTRICT,
  CHECK (workspace_id IS NULL OR organisation_id IS NOT NULL)
);

CREATE INDEX idx_audit_org_time
  ON audit_events(organisation_id, occurred_at);

CREATE FUNCTION prevent_audit_event_mutation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  RAISE EXCEPTION 'Audit events are append-only.';
END;
$$;

CREATE TRIGGER audit_events_no_update
BEFORE UPDATE ON audit_events
FOR EACH ROW EXECUTE FUNCTION prevent_audit_event_mutation();

CREATE TRIGGER audit_events_no_delete
BEFORE DELETE ON audit_events
FOR EACH ROW EXECUTE FUNCTION prevent_audit_event_mutation();
