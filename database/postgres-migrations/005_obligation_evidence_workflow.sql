-- DEV-05-A1: obligation assignment and evidence review metadata.
-- Existing migrations are immutable.

ALTER TABLE obligations
ADD COLUMN assigned_to_user_id TEXT;

ALTER TABLE obligations
ADD CONSTRAINT fk_obligations_assigned_user
FOREIGN KEY (organisation_id, assigned_to_user_id)
REFERENCES organisation_memberships(organisation_id, user_id)
ON DELETE RESTRICT;

ALTER TABLE evidence_records
ADD COLUMN reviewed_by_user_id TEXT;

ALTER TABLE evidence_records
ADD CONSTRAINT fk_evidence_reviewed_by
FOREIGN KEY (organisation_id, reviewed_by_user_id)
REFERENCES organisation_memberships(organisation_id, user_id)
ON DELETE RESTRICT;

ALTER TABLE evidence_records
ADD COLUMN reviewed_at TEXT;

ALTER TABLE evidence_records
ADD COLUMN review_note TEXT;
