'use strict';

const { randomUUID } = require('node:crypto');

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

class PostgresAgreementRepository {
  constructor(database) {
    if (!database || typeof database.query !== 'function' ||
        typeof database.withTransaction !== 'function') {
      throw new TypeError('A PostgreSQL database adapter is required.');
    }
    this.database = database;
  }

  async assertActiveWorkspaceMember(client, organisationId, workspaceId, userId) {
    const result = await client.query(`
      SELECT 1
      FROM users u
      INNER JOIN organisations o ON o.id = $1
      INNER JOIN workspaces w
        ON w.organisation_id = o.id AND w.id = $2
      INNER JOIN organisation_memberships om
        ON om.organisation_id = o.id AND om.user_id = u.id
      INNER JOIN workspace_memberships wm
        ON wm.organisation_id = o.id
        AND wm.workspace_id = w.id
        AND wm.user_id = u.id
      WHERE u.id = $3
        AND u.status = 'active'
        AND o.status = 'active'
        AND w.status = 'active'
        AND om.status = 'active'
        AND wm.status = 'active'
    `, [organisationId, workspaceId, userId]);

    if (result.rowCount !== 1) {
      throw new Error('The user must have active organisation and workspace membership.');
    }
  }

  async appendAudit(client, scope, actorUserId, action, entityId, metadata) {
    await client.query(`
      INSERT INTO audit_events (
        id, organisation_id, workspace_id, actor_user_id,
        action, entity_type, entity_id, occurred_at, metadata_json
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
    `, [
      randomUUID(),
      scope.organisationId,
      scope.workspaceId,
      actorUserId,
      action,
      'agreement',
      entityId,
      new Date().toISOString(),
      JSON.stringify(metadata || {})
    ]);
  }

  async getAgreement(organisationId, workspaceId, id) {
    required(organisationId, 'organisation ID');
    required(workspaceId, 'workspace ID');
    required(id, 'agreement ID');

    const result = await this.database.query(`
      SELECT *
      FROM agreements
      WHERE organisation_id = $1 AND workspace_id = $2 AND id = $3
    `, [organisationId, workspaceId, id]);

    return mapAgreement(result.rows[0]);
  }

  async listAgreements(organisationId, workspaceId) {
    required(organisationId, 'organisation ID');
    required(workspaceId, 'workspace ID');

    const result = await this.database.query(`
      SELECT *
      FROM agreements
      WHERE organisation_id = $1 AND workspace_id = $2
      ORDER BY reference NULLS LAST, title
    `, [organisationId, workspaceId]);

    return result.rows.map(mapAgreement);
  }

  async createAgreement(input) {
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

    return this.database.withTransaction(async client => {
      await this.assertActiveWorkspaceMember(client, organisationId, workspaceId, actorUserId);

      const inserted = await client.query(`
        INSERT INTO agreements (
          id, organisation_id, workspace_id, reference, title,
          status, effective_from, effective_to, created_at, updated_at
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
        RETURNING *
      `, [
        id, organisationId, workspaceId, reference, title,
        status, effectiveFrom, effectiveTo, now, now
      ]);

      await this.appendAudit(client, scope, actorUserId,
        'agreement.created', id, { reference, title, status });

      return mapAgreement(inserted.rows[0]);
    });
  }

  async updateAgreement(input) {
    const organisationId = required(input.organisationId, 'organisation ID');
    const workspaceId = required(input.workspaceId, 'workspace ID');
    const actorUserId = required(input.actorUserId, 'actor user ID');
    const id = required(input.id, 'agreement ID');

    return this.database.withTransaction(async client => {
      await this.assertActiveWorkspaceMember(client, organisationId, workspaceId, actorUserId);

      const selected = await client.query(`
        SELECT *
        FROM agreements
        WHERE organisation_id = $1 AND workspace_id = $2 AND id = $3
        FOR UPDATE
      `, [organisationId, workspaceId, id]);

      const current = selected.rows[0];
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

      const updated = await client.query(`
        UPDATE agreements
        SET reference = $1, title = $2, status = $3,
            effective_from = $4, effective_to = $5, updated_at = $6
        WHERE organisation_id = $7 AND workspace_id = $8 AND id = $9
        RETURNING *
      `, [
        reference, title, status, effectiveFrom, effectiveTo,
        new Date().toISOString(), organisationId, workspaceId, id
      ]);

      await this.appendAudit(client, { organisationId, workspaceId }, actorUserId,
        'agreement.updated', id, {
          changedFields: [
            'reference', 'title', 'status', 'effectiveFrom', 'effectiveTo'
          ]
        });

      return mapAgreement(updated.rows[0]);
    });
  }
}

module.exports = { PostgresAgreementRepository, AGREEMENT_STATUSES };
