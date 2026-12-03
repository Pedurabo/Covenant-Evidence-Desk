-- CovenantEvidenceDesk PostgreSQL PDF content catalog.

CREATE TABLE pdf_content_objects (
  sha256 TEXT PRIMARY KEY CHECK (
    length(sha256) = 64 AND sha256 !~ '[^0-9a-f]'
  ),
  original_filename TEXT NOT NULL
    CHECK (length(trim(original_filename)) BETWEEN 1 AND 255),
  filenames_json TEXT NOT NULL
    CHECK (jsonb_typeof(filenames_json::jsonb) = 'array'),
  media_type TEXT NOT NULL DEFAULT 'application/pdf'
    CHECK (media_type = 'application/pdf'),
  byte_size BIGINT NOT NULL CHECK (byte_size > 0),
  storage_key TEXT NOT NULL UNIQUE
    CHECK (length(trim(storage_key)) > 0),
  imported_at TEXT NOT NULL
);

CREATE INDEX idx_pdf_content_objects_imported_at
  ON pdf_content_objects(imported_at);
