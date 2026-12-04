'use strict';

const { randomUUID } = require('node:crypto');

function required(value, label, maxLength = 1000) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError(`${label} is required.`);
  }
  const result = value.trim();
  if (result.length > maxLength) {
    throw new TypeError(`${label} must not exceed ${maxLength} characters.`);
  }
  return result;
}

function validateSha256(value) {
  const result = required(value, 'SHA-256 fingerprint', 64);
  if (!/^[a-f0-9]{64}$/.test(result)) {
    throw new TypeError('SHA-256 fingerprint must be 64 lowercase hexadecimal characters.');
  }
  return result;
}

function validateByteSize(value) {
  if (!Number.isSafeInteger(value) || value <= 0) {
    throw new TypeError('Document byte size must be a positive safe integer.');
  }
  return value;
}

function mapVersion(row) {
  if (!row) return null;
  const byteSize = Number(row.byte_size);
  if (!Number.isSafeInteger(byteSize)) {
    throw new Error('Stored document version byte size is outside the supported safe integer range.');
  }

  return Object.freeze({
    id: row.id,
    organisationId: row.organisation_id,
    workspaceId: row.workspace_id,
    documentId: row.document_id,
    versionNumber: row.version_number,
    sha256: row.sha256,
    originalFilename: row.original_filename,
    mediaType: row.media_type,
    byteSize,
    storageKey: row.storage_key,
    importedAt: row.imported_at
  });
}

function mapDocument(row, versions = []) {
  if (!row) return null;
  return Object.freeze({
    id: row.id,
    organisationId: row.organisation_id,
    workspaceId: row.workspace_id,
    title: row.title,
    status: row.status,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    versions: Object.freeze(versions)
  });
}

class PostgresDocumentRepository {
  constructor(database) {
    if (!database || typeof database.query !== 'function' ||
        typeof database.withTransaction !== 'function') {
      throw new TypeError('A PostgreSQL database adapter is required.');
    }
    this.database = database;
  }

  async lockWorkspace(client, organisationId, workspaceId) {
    const result = await client.query(`
      SELECT id
      FROM workspaces
      WHERE organisation_id = $1 AND id = $2
      FOR UPDATE
    `, [organisationId, workspaceId]);

    if (result.rowCount !== 1) {
      throw new Error('Workspace was not found.');
    }
  }

  async assertActiveWorkspaceMember(client, organisationId, workspaceId, actorUserId) {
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
    `, [organisationId, workspaceId, actorUserId]);

    if (result.rowCount !== 1) {
      throw new Error('An active organisation and workspace membership is required.');
    }
  }

  async findVersionRow(client, organisationId, workspaceId, sha256) {
    const result = await client.query(`
      SELECT *
      FROM document_versions
      WHERE organisation_id = $1
        AND workspace_id = $2
        AND sha256 = $3
      LIMIT 1
    `, [organisationId, workspaceId, sha256]);

    return result.rows[0] || null;
  }

  async rejectDuplicateFingerprint(client, organisationId, workspaceId, sha256) {
    if (await this.findVersionRow(client, organisationId, workspaceId, sha256)) {
      const error = new Error('This PDF fingerprint is already registered in this workspace.');
      error.code = 'DOCUMENT_FINGERPRINT_EXISTS';
      error.statusCode = 409;
      throw error;
    }
  }

  async appendAudit(client, scope, actorUserId, action, entityType, entityId, metadata) {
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
      entityType,
      entityId,
      new Date().toISOString(),
      JSON.stringify(metadata || {})
    ]);
  }

  async insertVersion(client, input, documentId, versionNumber) {
    const id = input.versionId || randomUUID();
    const result = await client.query(`
      INSERT INTO document_versions (
        id, organisation_id, workspace_id, document_id,
        version_number, sha256, original_filename, media_type,
        byte_size, storage_key
      )
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
      RETURNING *
    `, [
      id,
      input.organisationId,
      input.workspaceId,
      documentId,
      versionNumber,
      input.sha256,
      input.originalFilename,
      input.mediaType,
      input.byteSize,
      input.storageKey
    ]);

    return result.rows[0];
  }

  async getVersions(client, organisationId, workspaceId, documentId) {
    const result = await client.query(`
      SELECT *
      FROM document_versions
      WHERE organisation_id = $1
        AND workspace_id = $2
        AND document_id = $3
      ORDER BY version_number
    `, [organisationId, workspaceId, documentId]);

    return result.rows.map(mapVersion);
  }

  async createDocument(input) {
    const organisationId = required(input.organisationId, 'organisation ID');
    const workspaceId = required(input.workspaceId, 'workspace ID');
    const actorUserId = required(input.actorUserId, 'actor user ID');
    const title = required(input.title, 'document title', 500);
    const sha256 = validateSha256(input.sha256);
    const originalFilename = required(input.originalFilename, 'original filename', 255);
    const mediaType = input.mediaType === undefined
      ? 'application/pdf' : required(input.mediaType, 'media type', 255);
    const byteSize = validateByteSize(input.byteSize);
    const storageKey = required(input.storageKey, 'storage key');
    const id = input.id || input.documentId || randomUUID();
    const versionId = input.versionId || randomUUID();

    return this.database.withTransaction(async client => {
      await this.lockWorkspace(client, organisationId, workspaceId);
      await this.assertActiveWorkspaceMember(client, organisationId, workspaceId, actorUserId);
      await this.rejectDuplicateFingerprint(client, organisationId, workspaceId, sha256);

      const insertedDocument = await client.query(`
        INSERT INTO documents (
          id, organisation_id, workspace_id, title, status
        )
        VALUES ($1, $2, $3, $4, 'active')
        RETURNING *
      `, [id, organisationId, workspaceId, title]);

      const versionRow = await this.insertVersion(client, {
        organisationId,
        workspaceId,
        versionId,
        sha256,
        originalFilename,
        mediaType,
        byteSize,
        storageKey
      }, id, 1);

      const scope = { organisationId, workspaceId };
      await this.appendAudit(client, scope, actorUserId,
        'document.created', 'document', id, { title, firstVersionId: versionId });
      await this.appendAudit(client, scope, actorUserId,
        'document.version.created', 'document_version', versionId, {
          documentId: id,
          versionNumber: 1,
          sha256,
          originalFilename,
          byteSize
        });

      return mapDocument(insertedDocument.rows[0], [mapVersion(versionRow)]);
    });
  }

  async createVersion(input) {
    const organisationId = required(input.organisationId, 'organisation ID');
    const workspaceId = required(input.workspaceId, 'workspace ID');
    const actorUserId = required(input.actorUserId, 'actor user ID');
    const documentId = required(input.documentId, 'document ID');
    const sha256 = validateSha256(input.sha256);
    const originalFilename = required(input.originalFilename, 'original filename', 255);
    const mediaType = input.mediaType === undefined
      ? 'application/pdf' : required(input.mediaType, 'media type', 255);
    const byteSize = validateByteSize(input.byteSize);
    const storageKey = required(input.storageKey, 'storage key');
    const versionId = input.versionId || randomUUID();

    return this.database.withTransaction(async client => {
      await this.lockWorkspace(client, organisationId, workspaceId);
      await this.assertActiveWorkspaceMember(client, organisationId, workspaceId, actorUserId);

      const selected = await client.query(`
        SELECT *
        FROM documents
        WHERE organisation_id = $1 AND workspace_id = $2 AND id = $3
        FOR UPDATE
      `, [organisationId, workspaceId, documentId]);

      const document = selected.rows[0];
      if (!document) throw new Error('Document was not found in this workspace.');
      if (document.status !== 'active') {
        throw new Error('A new version can only be added to an active document.');
      }

      await this.rejectDuplicateFingerprint(client, organisationId, workspaceId, sha256);

      const nextResult = await client.query(`
        SELECT COALESCE(MAX(version_number), 0) + 1 AS next_version
        FROM document_versions
        WHERE organisation_id = $1 AND workspace_id = $2 AND document_id = $3
      `, [organisationId, workspaceId, documentId]);
      const next = Number(nextResult.rows[0].next_version);

      await this.insertVersion(client, {
        organisationId,
        workspaceId,
        versionId,
        sha256,
        originalFilename,
        mediaType,
        byteSize,
        storageKey
      }, documentId, next);

      await this.appendAudit(client, { organisationId, workspaceId }, actorUserId,
        'document.version.created', 'document_version', versionId, {
          documentId,
          versionNumber: next,
          sha256,
          originalFilename,
          byteSize
        });

      const versions = await this.getVersions(
        client, organisationId, workspaceId, documentId
      );

      const updatedDocument = await client.query(`
        SELECT *
        FROM documents
        WHERE organisation_id = $1 AND workspace_id = $2 AND id = $3
      `, [organisationId, workspaceId, documentId]);

      return mapDocument(updatedDocument.rows[0], versions);
    });
  }

  async getDocument(organisationId, workspaceId, id) {
    organisationId = required(organisationId, 'organisation ID');
    workspaceId = required(workspaceId, 'workspace ID');
    id = required(id, 'document ID');

    const result = await this.database.query(`
      SELECT *
      FROM documents
      WHERE organisation_id = $1 AND workspace_id = $2 AND id = $3
    `, [organisationId, workspaceId, id]);

    const document = result.rows[0];
    if (!document) return null;

    const versions = await this.getVersions(
      this.database, organisationId, workspaceId, id
    );

    return mapDocument(document, versions);
  }

  async listDocuments(organisationId, workspaceId) {
    organisationId = required(organisationId, 'organisation ID');
    workspaceId = required(workspaceId, 'workspace ID');

    const result = await this.database.query(`
      SELECT *
      FROM documents
      WHERE organisation_id = $1 AND workspace_id = $2
      ORDER BY title, id
    `, [organisationId, workspaceId]);

    return Promise.all(result.rows.map(async document => {
      const versions = await this.getVersions(
        this.database, organisationId, workspaceId, document.id
      );
      return mapDocument(document, versions);
    }));
  }

  async getVersion(organisationId, workspaceId, id) {
    organisationId = required(organisationId, 'organisation ID');
    workspaceId = required(workspaceId, 'workspace ID');
    id = required(id, 'document version ID');

    const result = await this.database.query(`
      SELECT *
      FROM document_versions
      WHERE organisation_id = $1 AND workspace_id = $2 AND id = $3
    `, [organisationId, workspaceId, id]);

    return mapVersion(result.rows[0]);
  }

  async findVersionByFingerprint(organisationId, workspaceId, sha256) {
    organisationId = required(organisationId, 'organisation ID');
    workspaceId = required(workspaceId, 'workspace ID');
    sha256 = validateSha256(sha256);

    return mapVersion(await this.findVersionRow(
      this.database, organisationId, workspaceId, sha256
    ));
  }
}

module.exports = { PostgresDocumentRepository };
