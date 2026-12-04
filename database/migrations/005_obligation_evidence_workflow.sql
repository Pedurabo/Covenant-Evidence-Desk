-- DEV-05-A1: obligation assignment and evidence review metadata.
-- Existing migrations are immutable.
-- SQLite cannot add a composite foreign key through ALTER TABLE ADD COLUMN.
-- These triggers preserve organisation-membership existence checks.
-- Active workspace membership is enforced by the workflow repository.

ALTER TABLE obligations
ADD COLUMN assigned_to_user_id TEXT;

ALTER TABLE evidence_records
ADD COLUMN reviewed_by_user_id TEXT;

ALTER TABLE evidence_records
ADD COLUMN reviewed_at TEXT;

ALTER TABLE evidence_records
ADD COLUMN review_note TEXT;

CREATE TRIGGER obligations_assignee_membership_insert
BEFORE INSERT ON obligations
WHEN NEW.assigned_to_user_id IS NOT NULL
 AND NOT EXISTS (
   SELECT 1
   FROM organisation_memberships
   WHERE organisation_id = NEW.organisation_id
     AND user_id = NEW.assigned_to_user_id
 )
BEGIN
  SELECT RAISE(ABORT, 'Obligation assignee must belong to the organisation.');
END;

CREATE TRIGGER obligations_assignee_membership_update
BEFORE UPDATE OF assigned_to_user_id, organisation_id ON obligations
WHEN NEW.assigned_to_user_id IS NOT NULL
 AND NOT EXISTS (
   SELECT 1
   FROM organisation_memberships
   WHERE organisation_id = NEW.organisation_id
     AND user_id = NEW.assigned_to_user_id
 )
BEGIN
  SELECT RAISE(ABORT, 'Obligation assignee must belong to the organisation.');
END;

CREATE TRIGGER evidence_reviewer_membership_insert
BEFORE INSERT ON evidence_records
WHEN NEW.reviewed_by_user_id IS NOT NULL
 AND NOT EXISTS (
   SELECT 1
   FROM organisation_memberships
   WHERE organisation_id = NEW.organisation_id
     AND user_id = NEW.reviewed_by_user_id
 )
BEGIN
  SELECT RAISE(ABORT, 'Evidence reviewer must belong to the organisation.');
END;

CREATE TRIGGER evidence_reviewer_membership_update
BEFORE UPDATE OF reviewed_by_user_id, organisation_id ON evidence_records
WHEN NEW.reviewed_by_user_id IS NOT NULL
 AND NOT EXISTS (
   SELECT 1
   FROM organisation_memberships
   WHERE organisation_id = NEW.organisation_id
     AND user_id = NEW.reviewed_by_user_id
 )
BEGIN
  SELECT RAISE(ABORT, 'Evidence reviewer must belong to the organisation.');
END;
