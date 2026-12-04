'use strict';

function validateScope(organisationId, workspaceId, sha256) {
  if (typeof organisationId !== 'string' || !organisationId.trim()) {
    throw new Error('A valid organisation ID is required.');
  }

  if (typeof workspaceId !== 'string' || !workspaceId.trim()) {
    throw new Error('A valid workspace ID is required.');
  }

  if (
    typeof sha256 !== 'string' ||
    !/^[a-f0-9]{64}$/.test(sha256)
  ) {
    throw new Error('A valid PDF SHA-256 fingerprint is required.');
  }
}

function mapRow(row) {
  if (!row) return null;

  return {
    documentId: row.sha256,
    fingerprint: row.sha256,
    name: row.original_filename,
    filenames: JSON.parse(row.filenames_json),
    format: 'PDF',
    mediaType: row.media_type,
    sizeBytes: Number(row.byte_size),
    storageKey: row.storage_key,
    importedAt: row.imported_at,
    organisationId: row.organisation_id,
    workspaceId: row.workspace_id,
    assignedByUserId: row.assigned_by_user_id,
    assignedAt: row.assigned_at
  };
}

const SELECT_OWNED_DOCUMENT = `
  SELECT
    ownership.organisation_id,
    ownership.workspace_id,
    ownership.sha256,
    ownership.assigned_by_user_id,
    ownership.assigned_at,
    content.original_filename,
    content.filenames_json,
    content.media_type,
    content.byte_size,
    content.storage_key,
    content.imported_at
  FROM pdf_document_ownerships AS ownership
  INNER JOIN pdf_content_objects AS content
    ON content.sha256 = ownership.sha256
`;

class PostgresPdfOwnershipRepository {
  constructor(database) {
    if (
      !database ||
      typeof database.query !== 'function' ||
      typeof database.withTransaction !== 'function'
    ) {
      throw new TypeError('A PostgreSQL database adapter is required.');
    }

    this.database = database;
  }

  async assign(organisationId, workspaceId, sha256, assignedByUserId, assignedAt) {
    validateScope(organisationId, workspaceId, sha256);

    if (typeof assignedByUserId !== 'string' || !assignedByUserId.trim()) {
      throw new Error('An assigning user ID is required.');
    }

    if (typeof assignedAt !== 'string' || !assignedAt.trim()) {
      throw new Error('An assignment timestamp is required.');
    }

    return this.database.withTransaction(async client => {
      const content = await client.query(
        'SELECT sha256 FROM pdf_content_objects WHERE sha256 = $1',
        [sha256]
      );

      if (content.rowCount !== 1) {
        throw new Error('PDF content does not exist.');
      }

      await client.query(`
        INSERT INTO pdf_document_ownerships (
          organisation_id,
          workspace_id,
          sha256,
          assigned_by_user_id,
          assigned_at
        )
        VALUES ($1, $2, $3, $4, $5)
        ON CONFLICT (organisation_id, workspace_id, sha256) DO NOTHING
      `, [
        organisationId,
        workspaceId,
        sha256,
        assignedByUserId,
        assignedAt
      ]);

      const result = await client.query(
        SELECT_OWNED_DOCUMENT + `
          WHERE ownership.organisation_id = $1
            AND ownership.workspace_id = $2
            AND ownership.sha256 = $3
        `,
        [organisationId, workspaceId, sha256]
      );

      return mapRow(result.rows[0]);
    });
  }

  async get(organisationId, workspaceId, sha256) {
    validateScope(organisationId, workspaceId, sha256);

    const result = await this.database.query(
      SELECT_OWNED_DOCUMENT + `
        WHERE ownership.organisation_id = $1
          AND ownership.workspace_id = $2
          AND ownership.sha256 = $3
      `,
      [organisationId, workspaceId, sha256]
    );

    return mapRow(result.rows[0]);
  }

  async hasOwnership(organisationId, workspaceId, sha256) {
    validateScope(organisationId, workspaceId, sha256);

    const result = await this.database.query(`
      SELECT 1
      FROM pdf_document_ownerships
      WHERE organisation_id = $1
        AND workspace_id = $2
        AND sha256 = $3
    `, [organisationId, workspaceId, sha256]);

    return result.rowCount > 0;
  }

  async list(organisationId, workspaceId) {
    if (typeof organisationId !== 'string' || !organisationId.trim()) {
      throw new Error('A valid organisation ID is required.');
    }

    if (typeof workspaceId !== 'string' || !workspaceId.trim()) {
      throw new Error('A valid workspace ID is required.');
    }

    const result = await this.database.query(
      SELECT_OWNED_DOCUMENT + `
        WHERE ownership.organisation_id = $1
          AND ownership.workspace_id = $2
        ORDER BY ownership.assigned_at, ownership.sha256
      `,
      [organisationId, workspaceId]
    );

    return result.rows.map(mapRow);
  }

  async remove(organisationId, workspaceId, sha256) {
    validateScope(organisationId, workspaceId, sha256);

    const result = await this.database.query(`
      DELETE FROM pdf_document_ownerships
      WHERE organisation_id = $1
        AND workspace_id = $2
        AND sha256 = $3
    `, [organisationId, workspaceId, sha256]);

    return result.rowCount > 0;
  }
}

module.exports = {
  PostgresPdfOwnershipRepository,
  validateOwnershipScope: validateScope
};