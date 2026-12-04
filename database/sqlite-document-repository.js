'use strict';

const { randomUUID } = require('node:crypto');
const { withTransaction } = require('./sqlite-transaction');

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

function assertActiveWorkspaceMember(database, organisationId, workspaceId, actorUserId) {
  const member = database.prepare(`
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
  `).get(organisationId, workspaceId, actorUserId);

  if (!member) {
    throw new Error('An active organisation and workspace membership is required.');
  }
}

function findVersionRow(database, organisationId, workspaceId, sha256) {
  return database.prepare(`
    SELECT *
    FROM document_versions
    WHERE organisation_id = ?
      AND workspace_id = ?
      AND sha256 = ?
    LIMIT 1
  `).get(organisationId, workspaceId, sha256);
}

function rejectDuplicateFingerprint(database, organisationId, workspaceId, sha256) {
  if (findVersionRow(database, organisationId, workspaceId, sha256)) {
    const error = new Error('This PDF fingerprint is already registered in this workspace.');
    error.code = 'DOCUMENT_FINGERPRINT_EXISTS';
    error.statusCode = 409;
    throw error;
  }
}

function insertVersion(database, input, documentId, versionNumber) {
  const id = input.versionId || randomUUID();
  database.prepare(`
    INSERT INTO document_versions (
      id, organisation_id, workspace_id, document_id,
      version_number, sha256, original_filename, media_type,
      byte_size, storage_key
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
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
  );

  return database.prepare(`
    SELECT *
    FROM document_versions
    WHERE organisation_id = ? AND workspace_id = ? AND id = ?
  `).get(input.organisationId, input.workspaceId, id);
}

function appendAudit(database, scope, actorUserId, action, entityType, entityId, metadata) {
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

class SqliteDocumentRepository {
  constructor(database) {
    if (!database || typeof database.prepare !== 'function' ||
        typeof database.exec !== 'function') {
      throw new TypeError('A SQLite DatabaseSync instance is required.');
    }
    this.database = database;
  }

  createDocument(input) {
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

    return withTransaction(this.database, database => {
      assertActiveWorkspaceMember(database, organisationId, workspaceId, actorUserId);
      rejectDuplicateFingerprint(database, organisationId, workspaceId, sha256);

      database.prepare(`
        INSERT INTO documents (
          id, organisation_id, workspace_id, title, status
        )
        VALUES (?, ?, ?, ?, 'active')
      `).run(id, organisationId, workspaceId, title);

      const versionRow = insertVersion(database, {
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
      appendAudit(database, scope, actorUserId,
        'document.created', 'document', id, { title, firstVersionId: versionId });
      appendAudit(database, scope, actorUserId,
        'document.version.created', 'document_version', versionId, {
          documentId: id,
          versionNumber: 1,
          sha256,
          originalFilename,
          byteSize
        });

      const documentRow = database.prepare(`
        SELECT * FROM documents
        WHERE organisation_id = ? AND workspace_id = ? AND id = ?
      `).get(organisationId, workspaceId, id);

      return mapDocument(documentRow, [mapVersion(versionRow)]);
    });
  }

  createVersion(input) {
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

    return withTransaction(this.database, database => {
      assertActiveWorkspaceMember(database, organisationId, workspaceId, actorUserId);
      const document = database.prepare(`
        SELECT *
        FROM documents
        WHERE organisation_id = ? AND workspace_id = ? AND id = ?
      `).get(organisationId, workspaceId, documentId);

      if (!document) throw new Error('Document was not found in this workspace.');
      if (document.status !== 'active') {
        throw new Error('A new version can only be added to an active document.');
      }

      rejectDuplicateFingerprint(database, organisationId, workspaceId, sha256);

      const next = database.prepare(`
        SELECT COALESCE(MAX(version_number), 0) + 1 AS next_version
        FROM document_versions
        WHERE organisation_id = ? AND workspace_id = ? AND document_id = ?
      `).get(organisationId, workspaceId, documentId).next_version;

      const versionRow = insertVersion(database, {
        organisationId,
        workspaceId,
        versionId,
        sha256,
        originalFilename,
        mediaType,
        byteSize,
        storageKey
      }, documentId, next);

      appendAudit(database, { organisationId, workspaceId }, actorUserId,
        'document.version.created', 'document_version', versionId, {
          documentId,
          versionNumber: next,
          sha256,
          originalFilename,
          byteSize
        });

      const versions = database.prepare(`
        SELECT *
        FROM document_versions
        WHERE organisation_id = ? AND workspace_id = ? AND document_id = ?
        ORDER BY version_number
      `).all(organisationId, workspaceId, documentId).map(mapVersion);

      const updatedDocument = database.prepare(`
        SELECT * FROM documents
        WHERE organisation_id = ? AND workspace_id = ? AND id = ?
      `).get(organisationId, workspaceId, documentId);

      return mapDocument(updatedDocument, versions);
    });
  }

  getDocument(organisationId, workspaceId, id) {
    organisationId = required(organisationId, 'organisation ID');
    workspaceId = required(workspaceId, 'workspace ID');
    id = required(id, 'document ID');

    const document = this.database.prepare(`
      SELECT *
      FROM documents
      WHERE organisation_id = ? AND workspace_id = ? AND id = ?
    `).get(organisationId, workspaceId, id);

    if (!document) return null;

    const versions = this.database.prepare(`
      SELECT *
      FROM document_versions
      WHERE organisation_id = ? AND workspace_id = ? AND document_id = ?
      ORDER BY version_number
    `).all(organisationId, workspaceId, id).map(mapVersion);

    return mapDocument(document, versions);
  }

  listDocuments(organisationId, workspaceId) {
    organisationId = required(organisationId, 'organisation ID');
    workspaceId = required(workspaceId, 'workspace ID');

    const documents = this.database.prepare(`
      SELECT *
      FROM documents
      WHERE organisation_id = ? AND workspace_id = ?
      ORDER BY title, id
    `).all(organisationId, workspaceId);

    return documents.map(document => {
      const versions = this.database.prepare(`
        SELECT *
        FROM document_versions
        WHERE organisation_id = ? AND workspace_id = ? AND document_id = ?
        ORDER BY version_number
      `).all(organisationId, workspaceId, document.id).map(mapVersion);

      return mapDocument(document, versions);
    });
  }

  getVersion(organisationId, workspaceId, id) {
    organisationId = required(organisationId, 'organisation ID');
    workspaceId = required(workspaceId, 'workspace ID');
    id = required(id, 'document version ID');

    const row = this.database.prepare(`
      SELECT *
      FROM document_versions
      WHERE organisation_id = ? AND workspace_id = ? AND id = ?
    `).get(organisationId, workspaceId, id);

    return mapVersion(row);
  }

  findVersionByFingerprint(organisationId, workspaceId, sha256) {
    organisationId = required(organisationId, 'organisation ID');
    workspaceId = required(workspaceId, 'workspace ID');
    sha256 = validateSha256(sha256);

    return mapVersion(findVersionRow(
      this.database, organisationId, workspaceId, sha256
    ));
  }
}

module.exports = { SqliteDocumentRepository };
