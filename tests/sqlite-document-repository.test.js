'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { openDatabase } = require('../database/sqlite-database');
const { SqliteDocumentRepository } =
  require('../database/sqlite-document-repository');

function setup() {
  const database = openDatabase({ filename: ':memory:' });

  database.prepare(`
    INSERT INTO users (id, email, display_name, status)
    VALUES
      ('user-1', 'one@example.test', 'User One', 'active'),
      ('user-2', 'two@example.test', 'User Two', 'active'),
      ('user-3', 'three@example.test', 'User Three', 'suspended')
  `).run();

  database.prepare(`
    INSERT INTO organisations (id, name)
    VALUES ('org-1', 'Test Organisation')
  `).run();

  database.prepare(`
    INSERT INTO workspaces (organisation_id, id, name)
    VALUES
      ('org-1', 'workspace-1', 'Workspace One'),
      ('org-1', 'workspace-2', 'Workspace Two')
  `).run();

  database.prepare(`
    INSERT INTO organisation_memberships
      (id, organisation_id, user_id, role_key, status)
    VALUES
      ('om-1', 'org-1', 'user-1', 'organisation_admin', 'active'),
      ('om-2', 'org-1', 'user-2', 'organisation_member', 'active'),
      ('om-3', 'org-1', 'user-3', 'organisation_member', 'active')
  `).run();

  database.prepare(`
    INSERT INTO workspace_memberships
      (id, organisation_id, workspace_id, user_id, role_key, status)
    VALUES
      ('wm-1', 'org-1', 'workspace-1', 'user-1', 'workspace_admin', 'active'),
      ('wm-2', 'org-1', 'workspace-1', 'user-2', 'workspace_member', 'active'),
      ('wm-3', 'org-1', 'workspace-1', 'user-3', 'workspace_member', 'active'),
      ('wm-4', 'org-1', 'workspace-2', 'user-1', 'workspace_admin', 'active')
  `).run();

  return {
    database,
    repository: new SqliteDocumentRepository(database),
    close() {
      database.close();
    }
  };
}

function documentInput(overrides = {}) {
  return {
    organisationId: 'org-1',
    workspaceId: 'workspace-1',
    actorUserId: 'user-1',
    title: 'Service Agreement PDF',
    sha256: 'a'.repeat(64),
    originalFilename: 'service-agreement.pdf',
    mediaType: 'application/pdf',
    byteSize: 2048,
    storageKey: `documents/${'a'.repeat(64)}/original.pdf`,
    ...overrides
  };
}

test('creates a document and first version atomically with audit events', () => {
  const context = setup();

  try {
    const document = context.repository.createDocument(documentInput());

    assert.ok(document.id);
    assert.equal(document.title, 'Service Agreement PDF');
    assert.equal(document.status, 'active');
    assert.equal(document.versions.length, 1);
    assert.equal(document.versions[0].versionNumber, 1);
    assert.equal(document.versions[0].sha256, 'a'.repeat(64));
    assert.equal(document.versions[0].originalFilename, 'service-agreement.pdf');
    assert.equal(document.versions[0].byteSize, 2048);

    const audit = context.database.prepare(`
      SELECT action, entity_type, entity_id, actor_user_id
      FROM audit_events
      WHERE entity_id IN (?, ?)
      ORDER BY action
    `).all(document.id, document.versions[0].id);

    assert.equal(audit.length, 2);
    assert.ok(audit.some(row =>
      row.action === 'document.created' &&
      row.entity_type === 'document' &&
      row.entity_id === document.id &&
      row.actor_user_id === 'user-1'
    ));
    assert.ok(audit.some(row =>
      row.action === 'document.version.created' &&
      row.entity_type === 'document_version' &&
      row.entity_id === document.versions[0].id &&
      row.actor_user_id === 'user-1'
    ));
  } finally {
    context.close();
  }
});

test('adds a new immutable version while preserving version history', () => {
  const context = setup();

  try {
    const document = context.repository.createDocument(documentInput());

    const updated = context.repository.createVersion({
      organisationId: 'org-1',
      workspaceId: 'workspace-1',
      actorUserId: 'user-2',
      documentId: document.id,
      sha256: 'b'.repeat(64),
      originalFilename: 'service-agreement-revised.pdf',
      byteSize: 3072,
      storageKey: `documents/${'b'.repeat(64)}/original.pdf`
    });

    assert.equal(updated.id, document.id);
    assert.equal(updated.versions.length, 2);
    assert.deepEqual(
      updated.versions.map(version => version.versionNumber),
      [1, 2]
    );
    assert.equal(updated.versions[0].sha256, 'a'.repeat(64));
    assert.equal(updated.versions[1].sha256, 'b'.repeat(64));
    assert.equal(updated.versions[1].mediaType, 'application/pdf');

    const versionOne = context.repository.getVersion(
      'org-1', 'workspace-1', document.versions[0].id
    );
    assert.equal(versionOne.versionNumber, 1);
    assert.equal(versionOne.sha256, 'a'.repeat(64));

    const versionAudit = context.database.prepare(`
      SELECT COUNT(*) AS count
      FROM audit_events
      WHERE entity_type = 'document_version'
        AND entity_id = ?
        AND action = 'document.version.created'
    `).get(updated.versions[1].id);

    assert.equal(versionAudit.count, 1);
  } finally {
    context.close();
  }
});

test('detects duplicate fingerprints within a workspace but scopes them across workspaces', () => {
  const context = setup();

  try {
    const document = context.repository.createDocument(documentInput());

    const duplicate = context.repository.findVersionByFingerprint(
      'org-1', 'workspace-1', 'a'.repeat(64)
    );
    assert.equal(duplicate.id, document.versions[0].id);

    assert.throws(
      () => context.repository.createDocument(documentInput({
        title: 'Duplicate PDF',
        id: 'duplicate-document',
        sha256: 'a'.repeat(64)
      })),
      error => error.code === 'DOCUMENT_FINGERPRINT_EXISTS' &&
        error.statusCode === 409
    );

    assert.equal(
      context.database.prepare(`
        SELECT COUNT(*) AS count
        FROM documents
        WHERE organisation_id = 'org-1'
          AND workspace_id = 'workspace-1'
      `).get().count,
      1
    );

    const otherWorkspace = context.repository.createDocument(documentInput({
      workspaceId: 'workspace-2',
      title: 'Same PDF in another workspace',
      sha256: 'a'.repeat(64)
    }));

    assert.equal(otherWorkspace.versions[0].sha256, 'a'.repeat(64));
    assert.equal(
      context.repository.findVersionByFingerprint(
        'org-1', 'workspace-2', 'a'.repeat(64)
      ).id,
      otherWorkspace.versions[0].id
    );
  } finally {
    context.close();
  }
});

test('document reads and version lookups remain workspace-scoped', () => {
  const context = setup();

  try {
    const document = context.repository.createDocument(documentInput());

    assert.equal(
      context.repository.getDocument(
        'org-1', 'workspace-2', document.id
      ),
      null
    );

    assert.equal(
      context.repository.getVersion(
        'org-1', 'workspace-2', document.versions[0].id
      ),
      null
    );

    assert.equal(
      context.repository.listDocuments('org-1', 'workspace-2').length,
      0
    );

    assert.equal(
      context.repository.listDocuments('org-1', 'workspace-1').length,
      1
    );
  } finally {
    context.close();
  }
});

test('rejects suspended members and invalid document metadata without persistence', () => {
  const context = setup();

  try {
    assert.throws(() => context.repository.createDocument(documentInput({
      actorUserId: 'user-3',
      title: 'Must Not Be Created'
    })));

    assert.throws(() => context.repository.createDocument(documentInput({
      id: 'invalid-hash-document',
      sha256: 'not-a-sha256'
    })), /SHA-256/);

    assert.throws(() => context.repository.createDocument(documentInput({
      id: 'invalid-size-document',
      sha256: 'c'.repeat(64),
      byteSize: 0
    })), /positive safe integer/);

    assert.equal(context.database.prepare(`
      SELECT COUNT(*) AS count FROM documents
    `).get().count, 0);

    assert.equal(context.database.prepare(`
      SELECT COUNT(*) AS count
      FROM audit_events
      WHERE action IN ('document.created', 'document.version.created')
    `).get().count, 0);
  } finally {
    context.close();
  }
});

test('does not allow another version on an archived document', () => {
  const context = setup();

  try {
    const document = context.repository.createDocument(documentInput());

    context.database.prepare(`
      UPDATE documents
      SET status = 'archived'
      WHERE organisation_id = ? AND workspace_id = ? AND id = ?
    `).run('org-1', 'workspace-1', document.id);

    assert.throws(() => context.repository.createVersion({
      organisationId: 'org-1',
      workspaceId: 'workspace-1',
      actorUserId: 'user-1',
      documentId: document.id,
      sha256: 'd'.repeat(64),
      originalFilename: 'later-version.pdf',
      byteSize: 100,
      storageKey: 'documents/later-version.pdf'
    }), /active document/);

    assert.equal(
      context.repository.getDocument(
        'org-1', 'workspace-1', document.id
      ).versions.length,
      1
    );
  } finally {
    context.close();
  }
});
