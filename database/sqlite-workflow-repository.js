'use strict';

const { randomUUID } = require('node:crypto');
const { withTransaction } = require('./sqlite-transaction');

const OBLIGATION_STATUSES = new Set([
  'draft', 'active', 'under_review', 'fulfilled',
  'overdue', 'disputed', 'waived', 'archived'
]);

const EVIDENCE_REVIEW_STATUSES = new Set([
  'under_review', 'verified', 'rejected', 'disputed'
]);

function required(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError(`A valid ${label} is required.`);
  }
  return value.trim();
}

function optionalText(value, label, maxLength = 5000) {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string' || value.length > maxLength) {
    throw new TypeError(`${label} must be text of at most ${maxLength} characters.`);
  }
  return value.trim() || null;
}

function validDate(value, label) {
  if (value === undefined || value === null || value === '') return null;

  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new TypeError(`${label} must use YYYY-MM-DD format.`);
  }

  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new TypeError(`${label} must be a real calendar date.`);
  }

  return value;
}

function mapObligation(row) {
  if (!row) return null;
  return {
    id: row.id,
    organisationId: row.organisation_id,
    workspaceId: row.workspace_id,
    agreementId: row.agreement_id,
    reference: row.reference,
    title: row.title,
    description: row.description,
    status: row.status,
    dueDate: row.due_date,
    assignedToUserId: row.assigned_to_user_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

function mapEvidence(row) {
  if (!row) return null;
  return {
    id: row.id,
    organisationId: row.organisation_id,
    workspaceId: row.workspace_id,
    obligationId: row.obligation_id,
    documentVersionId: row.document_version_id,
    evidenceType: row.evidence_type,
    description: row.description,
    status: row.status,
    submittedBy: row.submitted_by,
    submittedAt: row.submitted_at,
    reviewedByUserId: row.reviewed_by_user_id,
    reviewedAt: row.reviewed_at,
    reviewNote: row.review_note,
    createdAt: row.created_at
  };
}

class SqliteWorkflowRepository {
  constructor(database) {
    if (!database || typeof database.prepare !== 'function' ||
        typeof database.exec !== 'function') {
      throw new TypeError('A synchronous SQLite database is required.');
    }
    this.database = database;
  }

  assertActiveWorkspaceMember(database, organisationId, workspaceId, userId) {
    const row = database.prepare(`
      SELECT 1
      FROM users u
      INNER JOIN organisations o
        ON o.id = ?
      INNER JOIN workspaces w
        ON w.organisation_id = o.id AND w.id = ?
      INNER JOIN organisation_memberships om
        ON om.organisation_id = o.id AND om.user_id = u.id
      INNER JOIN workspace_memberships wm
        ON wm.organisation_id = o.id
        AND wm.workspace_id = w.id
        AND wm.user_id = u.id
      WHERE u.id = ?
        AND u.status = 'active'
        AND o.status = 'active'
        AND w.status = 'active'
        AND om.status = 'active'
        AND wm.status = 'active'
    `).get(organisationId, workspaceId, userId);

    if (!row) {
      throw new Error('The user must have active organisation and workspace membership.');
    }
  }

  appendAudit(database, scope, actorUserId, action, entityType, entityId, metadata) {
    database.prepare(`
      INSERT INTO audit_events (
        id, organisation_id, workspace_id, actor_user_id,
        action, entity_type, entity_id, occurred_at, metadata_json
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      randomUUID(),
      scope.organisationId,
      scope.workspaceId,
      actorUserId,
      action,
      entityType,
      entityId,
      new Date().toISOString(),
      JSON.stringify(metadata || {})
    );
  }

  getObligation(organisationId, workspaceId, id) {
    required(organisationId, 'organisation ID');
    required(workspaceId, 'workspace ID');
    required(id, 'obligation ID');

    const row = this.database.prepare(`
      SELECT *
      FROM obligations
      WHERE organisation_id = ? AND workspace_id = ? AND id = ?
    `).get(organisationId, workspaceId, id);

    return mapObligation(row);
  }

  listObligations(organisationId, workspaceId) {
    required(organisationId, 'organisation ID');
    required(workspaceId, 'workspace ID');

    return this.database.prepare(`
      SELECT *
      FROM obligations
      WHERE organisation_id = ? AND workspace_id = ?
      ORDER BY due_date IS NULL, due_date, reference
    `).all(organisationId, workspaceId).map(mapObligation);
  }

  createObligation(input) {
    const organisationId = required(input.organisationId, 'organisation ID');
    const workspaceId = required(input.workspaceId, 'workspace ID');
    const actorUserId = required(input.actorUserId, 'actor user ID');
    const agreementId = required(input.agreementId, 'agreement ID');
    const reference = required(input.reference, 'obligation reference');
    const title = required(input.title, 'obligation title');
    const description = optionalText(input.description, 'description');
    const dueDate = validDate(input.dueDate, 'due date');
    const assignedToUserId = input.assignedToUserId
      ? required(input.assignedToUserId, 'assignee user ID')
      : null;
    const status = input.status || 'draft';

    if (reference.length > 200) throw new TypeError('Reference is too long.');
    if (title.length > 500) throw new TypeError('Title must not exceed 500 characters.');
    if (!OBLIGATION_STATUSES.has(status)) throw new TypeError('Unsupported obligation status.');

    const scope = { organisationId, workspaceId };
    const id = input.id ? required(input.id, 'obligation ID') : randomUUID();
    const now = new Date().toISOString();

    return withTransaction(this.database, database => {
      this.assertActiveWorkspaceMember(database, organisationId, workspaceId, actorUserId);
      if (assignedToUserId) {
        this.assertActiveWorkspaceMember(database, organisationId, workspaceId, assignedToUserId);
      }

      database.prepare(`
        INSERT INTO obligations (
          id, organisation_id, workspace_id, agreement_id,
          reference, title, description, status, due_date,
          assigned_to_user_id, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id, organisationId, workspaceId, agreementId,
        reference, title, description, status, dueDate,
        assignedToUserId, now, now
      );

      this.appendAudit(database, scope, actorUserId, 'obligation.created',
        'obligation', id, { reference, status, assignedToUserId });

      return this.getObligation(organisationId, workspaceId, id);
    });
  }

  updateObligation(input) {
    const organisationId = required(input.organisationId, 'organisation ID');
    const workspaceId = required(input.workspaceId, 'workspace ID');
    const actorUserId = required(input.actorUserId, 'actor user ID');
    const id = required(input.id, 'obligation ID');

    return withTransaction(this.database, database => {
      this.assertActiveWorkspaceMember(database, organisationId, workspaceId, actorUserId);

      const current = database.prepare(`
        SELECT * FROM obligations
        WHERE organisation_id = ? AND workspace_id = ? AND id = ?
      `).get(organisationId, workspaceId, id);

      if (!current) throw new Error('Obligation was not found in this workspace.');

      const title = input.title === undefined
        ? current.title : required(input.title, 'obligation title');
      const description = input.description === undefined
        ? current.description : optionalText(input.description, 'description');
      const status = input.status === undefined ? current.status : input.status;
      const dueDate = input.dueDate === undefined
        ? current.due_date : validDate(input.dueDate, 'due date');
      const assignedToUserId = input.assignedToUserId === undefined
        ? current.assigned_to_user_id
        : (input.assignedToUserId
          ? required(input.assignedToUserId, 'assignee user ID') : null);

      if (title.length > 500) throw new TypeError('Title must not exceed 500 characters.');
      if (!OBLIGATION_STATUSES.has(status)) throw new TypeError('Unsupported obligation status.');
      if (assignedToUserId) {
        this.assertActiveWorkspaceMember(database, organisationId, workspaceId, assignedToUserId);
      }

      database.prepare(`
        UPDATE obligations
        SET title = ?, description = ?, status = ?, due_date = ?,
            assigned_to_user_id = ?, updated_at = ?
        WHERE organisation_id = ? AND workspace_id = ? AND id = ?
      `).run(
        title, description, status, dueDate, assignedToUserId,
        new Date().toISOString(), organisationId, workspaceId, id
      );

      this.appendAudit(database, { organisationId, workspaceId }, actorUserId,
        'obligation.updated', 'obligation', id, {
          changedFields: ['title', 'description', 'status', 'dueDate', 'assignedToUserId']
        });

      return this.getObligation(organisationId, workspaceId, id);
    });
  }

  getEvidence(organisationId, workspaceId, id) {
    required(organisationId, 'organisation ID');
    required(workspaceId, 'workspace ID');
    required(id, 'evidence ID');

    const row = this.database.prepare(`
      SELECT *
      FROM evidence_records
      WHERE organisation_id = ? AND workspace_id = ? AND id = ?
    `).get(organisationId, workspaceId, id);

    return mapEvidence(row);
  }

  listEvidence(organisationId, workspaceId, obligationId = null) {
    required(organisationId, 'organisation ID');
    required(workspaceId, 'workspace ID');

    const rows = obligationId
      ? this.database.prepare(`
          SELECT * FROM evidence_records
          WHERE organisation_id = ? AND workspace_id = ? AND obligation_id = ?
          ORDER BY submitted_at, id
        `).all(organisationId, workspaceId, required(obligationId, 'obligation ID'))
      : this.database.prepare(`
          SELECT * FROM evidence_records
          WHERE organisation_id = ? AND workspace_id = ?
          ORDER BY submitted_at, id
        `).all(organisationId, workspaceId);

    return rows.map(mapEvidence);
  }

  createEvidence(input) {
    const organisationId = required(input.organisationId, 'organisation ID');
    const workspaceId = required(input.workspaceId, 'workspace ID');
    const actorUserId = required(input.actorUserId, 'submitting user ID');
    const obligationId = input.obligationId
      ? required(input.obligationId, 'obligation ID') : null;
    const documentVersionId = input.documentVersionId
      ? required(input.documentVersionId, 'document version ID') : null;
    const evidenceType = input.evidenceType === undefined
      ? 'document' : required(input.evidenceType, 'evidence type');
    const description = optionalText(input.description, 'description');

    if (evidenceType.length > 80) throw new TypeError('Evidence type is too long.');
    if (!obligationId && !description) {
      throw new TypeError('Evidence must reference an obligation or include a description.');
    }

    const id = input.id ? required(input.id, 'evidence ID') : randomUUID();
    const now = new Date().toISOString();
    const scope = { organisationId, workspaceId };

    return withTransaction(this.database, database => {
      this.assertActiveWorkspaceMember(database, organisationId, workspaceId, actorUserId);

      database.prepare(`
        INSERT INTO evidence_records (
          id, organisation_id, workspace_id, obligation_id,
          document_version_id, evidence_type, description, status,
          submitted_by, submitted_at, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, 'submitted', ?, ?, ?)
      `).run(
        id, organisationId, workspaceId, obligationId,
        documentVersionId, evidenceType, description,
        actorUserId, now, now
      );

      this.appendAudit(database, scope, actorUserId, 'evidence.submitted',
        'evidence', id, { obligationId, documentVersionId, evidenceType });

      return this.getEvidence(organisationId, workspaceId, id);
    });
  }

  reviewEvidence(input) {
    const organisationId = required(input.organisationId, 'organisation ID');
    const workspaceId = required(input.workspaceId, 'workspace ID');
    const reviewerUserId = required(input.reviewerUserId, 'reviewer user ID');
    const id = required(input.id, 'evidence ID');
    const status = required(input.status, 'evidence review status');
    const reviewNote = optionalText(input.reviewNote, 'review note');

    if (!EVIDENCE_REVIEW_STATUSES.has(status)) {
      throw new TypeError('Unsupported evidence review status.');
    }

    return withTransaction(this.database, database => {
      this.assertActiveWorkspaceMember(database, organisationId, workspaceId, reviewerUserId);

      const current = database.prepare(`
        SELECT * FROM evidence_records
        WHERE organisation_id = ? AND workspace_id = ? AND id = ?
      `).get(organisationId, workspaceId, id);

      if (!current) throw new Error('Evidence was not found in this workspace.');

      if (current.submitted_by === reviewerUserId) {
        const error = new Error('Evidence submitters cannot review their own submissions.');
        error.statusCode = 403;
        throw error;
      }      if (['withdrawn', 'superseded'].includes(current.status)) {
        throw new Error('Withdrawn or superseded evidence cannot be reviewed.');
      }

      const reviewedAt = new Date().toISOString();

      database.prepare(`
        UPDATE evidence_records
        SET status = ?, reviewed_by_user_id = ?, reviewed_at = ?, review_note = ?
        WHERE organisation_id = ? AND workspace_id = ? AND id = ?
      `).run(
        status, reviewerUserId, reviewedAt, reviewNote,
        organisationId, workspaceId, id
      );

      this.appendAudit(database, { organisationId, workspaceId }, reviewerUserId,
        'evidence.reviewed', 'evidence', id, {
          previousStatus: current.status,
          newStatus: status,
          reviewNote
        });

      // Evidence verification deliberately does not change obligation status.
      return this.getEvidence(organisationId, workspaceId, id);
    });
  }
}

module.exports = {
  SqliteWorkflowRepository,
  OBLIGATION_STATUSES,
  EVIDENCE_REVIEW_STATUSES
};
