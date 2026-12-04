-- DEV-04: Organisation and workspace ownership of PDF content.

CREATE TABLE pdf_document_ownerships (
  organisation_id TEXT NOT NULL,
  workspace_id TEXT NOT NULL,
  sha256 TEXT NOT NULL CHECK (
    length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'
  ),
  assigned_by_user_id TEXT NOT NULL,
  assigned_at TEXT NOT NULL,

  PRIMARY KEY (organisation_id, workspace_id, sha256),

  FOREIGN KEY (organisation_id, workspace_id)
    REFERENCES workspaces(organisation_id, id)
    ON DELETE RESTRICT,

  FOREIGN KEY (organisation_id, assigned_by_user_id)
    REFERENCES organisation_memberships(organisation_id, user_id)
    ON DELETE RESTRICT,

  FOREIGN KEY (sha256)
    REFERENCES pdf_content_objects(sha256)
    ON DELETE RESTRICT
) STRICT;

CREATE INDEX idx_pdf_document_ownerships_workspace
  ON pdf_document_ownerships(organisation_id, workspace_id, assigned_at);

CREATE INDEX idx_pdf_document_ownerships_sha256
  ON pdf_document_ownerships(sha256);