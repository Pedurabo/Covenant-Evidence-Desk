'use strict';

const { withTransaction } = require('./sqlite-transaction');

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

class SqlitePdfOwnershipRepository {
  constructor(database) {
    if (!database || typeof database.prepare !== 'function') {
      throw new TypeError('A synchronous SQLite database is required.');
    }

    this.database = database;
  }

  assign(organisationId, workspaceId, sha256, assignedByUserId, assignedAt) {
    validateScope(organisationId, workspaceId, sha256);

    if (typeof assignedByUserId !== 'string' || !assignedByUserId.trim()) {
      throw new Error('An assigning user ID is required.');
    }

    if (typeof assignedAt !== 'string' || !assignedAt.trim()) {
      throw new Error('An assignment timestamp is required.');
    }

    return withTransaction(this.database, database => {
      const content = database.prepare(
        'SELECT sha256 FROM pdf_content_objects WHERE sha256 = ?'
      ).get(sha256);

      if (!content) {
        throw new Error('PDF content does not exist.');
      }

      database.prepare(`
        INSERT INTO pdf_document_ownerships (
          organisation_id,
          workspace_id,
          sha256,
          assigned_by_user_id,
          assigned_at
        )
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT (organisation_id, workspace_id, sha256) DO NOTHING
      `).run(
        organisationId,
        workspaceId,
        sha256,
        assignedByUserId,
        assignedAt
      );

      return this.get(organisationId, workspaceId, sha256);
    });
  }

  get(organisationId, workspaceId, sha256) {
    validateScope(organisationId, workspaceId, sha256);

    const row = this.database.prepare(`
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
      WHERE ownership.organisation_id = ?
        AND ownership.workspace_id = ?
        AND ownership.sha256 = ?
    `).get(organisationId, workspaceId, sha256);

    return mapRow(row);
  }

  hasOwnership(organisationId, workspaceId, sha256) {
    validateScope(organisationId, workspaceId, sha256);

    return Boolean(this.database.prepare(`
      SELECT 1
      FROM pdf_document_ownerships
      WHERE organisation_id = ?
        AND workspace_id = ?
        AND sha256 = ?
    `).get(organisationId, workspaceId, sha256));
  }

  list(organisationId, workspaceId) {
    if (typeof organisationId !== 'string' || !organisationId.trim()) {
      throw new Error('A valid organisation ID is required.');
    }

    if (typeof workspaceId !== 'string' || !workspaceId.trim()) {
      throw new Error('A valid workspace ID is required.');
    }

    return this.database.prepare(`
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
      WHERE ownership.organisation_id = ?
        AND ownership.workspace_id = ?
      ORDER BY ownership.assigned_at, ownership.sha256
    `).all(organisationId, workspaceId).map(mapRow);
  }

  remove(organisationId, workspaceId, sha256) {
    validateScope(organisationId, workspaceId, sha256);

    return withTransaction(this.database, database => {
      const result = database.prepare(`
        DELETE FROM pdf_document_ownerships
        WHERE organisation_id = ?
          AND workspace_id = ?
          AND sha256 = ?
    `).run(organisationId, workspaceId, sha256);

      return result.changes > 0;
    });
  }
}

module.exports = {
  SqlitePdfOwnershipRepository,
  validateOwnershipScope: validateScope
};