'use strict';

const { randomUUID } = require('node:crypto');
const { withTransaction } = require('./sqlite-transaction');

const AGREEMENT_STATUSES = new Set([
  'draft', 'active', 'expired', 'terminated', 'archived'
]);

function required(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError(`A valid ${label} is required.`);
  }
  return value.trim();
}

function optionalText(value, label, maxLength = 500) {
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
  if (!Number.isFinite(date.getTime()) ||
      date.toISOString().slice(0, 10) !== value) {
    throw new TypeError(`${label} must be a real calendar date.`);
  }
  return value;
}

function validateDates(effectiveFrom, effectiveTo) {
  if (effectiveFrom && effectiveTo && effectiveTo < effectiveFrom) {
    throw new TypeError('The agreement end date cannot precede its start date.');
  }
}

function mapAgreement(row) {
  if (!row) return null;
  return {
    id: row.id,
    organisationId: row.organisation_id,
    workspaceId: row.workspace_id,
    reference: row.reference,
    title: row.title,
    status: row.status,
    effectiveFrom: row.effective_from,
    effectiveTo: row.effective_to,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

class SqliteAgreementRepository {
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
      INNER JOIN organisations o ON o.id = ?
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

  appendAudit(database, scope, actorUserId, action, entityId, metadata) {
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
      'agreement',
      entityId,
      new Date().toISOString(),
      JSON.stringify(metadata || {})
    );
  }

  getAgreement(organisationId, workspaceId, id) {
    required(organisationId, 'organisation ID');
    required(workspaceId, 'workspace ID');
    required(id, 'agreement ID');

    const row = this.database.prepare(`
      SELECT *
      FROM agreements
      WHERE organisation_id = ? AND workspace_id = ? AND id = ?
    `).get(organisationId, workspaceId, id);

    return mapAgreement(row);
  }

  listAgreements(organisationId, workspaceId) {
    required(organisationId, 'organisation ID');
    required(workspaceId, 'workspace ID');

    return this.database.prepare(`
      SELECT *
      FROM agreements
      WHERE organisation_id = ? AND workspace_id = ?
      ORDER BY reference IS NULL, reference, title
    `).all(organisationId, workspaceId).map(mapAgreement);
  }

  createAgreement(input) {
    const organisationId = required(input.organisationId, 'organisation ID');
    const workspaceId = required(input.workspaceId, 'workspace ID');
    const actorUserId = required(input.actorUserId, 'actor user ID');
    const title = required(input.title, 'agreement title');
    const reference = optionalText(input.reference, 'reference', 200);
    const status = input.status || 'draft';
    const effectiveFrom = validDate(input.effectiveFrom, 'effective start date');
    const effectiveTo = validDate(input.effectiveTo, 'effective end date');

    if (title.length > 500) throw new TypeError('Title must not exceed 500 characters.');
    if (!AGREEMENT_STATUSES.has(status)) throw new TypeError('Unsupported agreement status.');
    validateDates(effectiveFrom, effectiveTo);

    const id = input.id ? required(input.id, 'agreement ID') : randomUUID();
    const now = new Date().toISOString();
    const scope = { organisationId, workspaceId };

    return withTransaction(this.database, database => {
      this.assertActiveWorkspaceMember(database, organisationId, workspaceId, actorUserId);

      database.prepare(`
        INSERT INTO agreements (
          id, organisation_id, workspace_id, reference, title,
          status, effective_from, effective_to, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `).run(
        id, organisationId, workspaceId, reference, title,
        status, effectiveFrom, effectiveTo, now, now
      );

      this.appendAudit(database, scope, actorUserId,
        'agreement.created', id, { reference, title, status });

      return this.getAgreement(organisationId, workspaceId, id);
    });
  }

  updateAgreement(input) {
    const organisationId = required(input.organisationId, 'organisation ID');
    const workspaceId = required(input.workspaceId, 'workspace ID');
    const actorUserId = required(input.actorUserId, 'actor user ID');
    const id = required(input.id, 'agreement ID');

    return withTransaction(this.database, database => {
      this.assertActiveWorkspaceMember(database, organisationId, workspaceId, actorUserId);

      const current = database.prepare(`
        SELECT *
        FROM agreements
        WHERE organisation_id = ? AND workspace_id = ? AND id = ?
      `).get(organisationId, workspaceId, id);

      if (!current) throw new Error('Agreement was not found in this workspace.');

      const reference = input.reference === undefined
        ? current.reference : optionalText(input.reference, 'reference', 200);
      const title = input.title === undefined
        ? current.title : required(input.title, 'agreement title');
      const status = input.status === undefined ? current.status : input.status;
      const effectiveFrom = input.effectiveFrom === undefined
        ? current.effective_from : validDate(input.effectiveFrom, 'effective start date');
      const effectiveTo = input.effectiveTo === undefined
        ? current.effective_to : validDate(input.effectiveTo, 'effective end date');

      if (title.length > 500) throw new TypeError('Title must not exceed 500 characters.');
      if (!AGREEMENT_STATUSES.has(status)) throw new TypeError('Unsupported agreement status.');
      validateDates(effectiveFrom, effectiveTo);

      database.prepare(`
        UPDATE agreements
        SET reference = ?, title = ?, status = ?,
            effective_from = ?, effective_to = ?, updated_at = ?
        WHERE organisation_id = ? AND workspace_id = ? AND id = ?
      `).run(
        reference, title, status, effectiveFrom, effectiveTo,
        new Date().toISOString(), organisationId, workspaceId, id
      );

      this.appendAudit(database, { organisationId, workspaceId }, actorUserId,
        'agreement.updated', id, {
          changedFields: [
            'reference', 'title', 'status', 'effectiveFrom', 'effectiveTo'
          ]
        });

      return this.getAgreement(organisationId, workspaceId, id);
    });
  }
}

module.exports = { SqliteAgreementRepository, AGREEMENT_STATUSES };
