'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');

const {
  PostgresDocumentRepository
} = require('../database/postgres-document-repository');

test('PostgreSQL document repository integration', async () => {
  const pool = new Pool({
    host: process.env.PGHOST || 'localhost',
    port: Number(process.env.PGPORT || 5433),
    user: process.env.PGUSER || 'postgres',
    database: process.env.PGDATABASE || 'covenant_evidence_desk_dev',
    password: process.env.PGPASSWORD || undefined,
    max: 2,
    connectionTimeoutMillis: 5000
  });

  let client;

  try {
    client = await pool.connect();
    await client.query('BEGIN');

    const database = {
      query(sql, values = []) {
        return client.query(sql, values);
      },
      async withTransaction(operation) {
        const savepoint = 'document_repository_operation';
        await client.query(`SAVEPOINT ${savepoint}`);
        try {
          const result = await operation(client);
          await client.query(`RELEASE SAVEPOINT ${savepoint}`);
          return result;
        } catch (error) {
          await client.query(`ROLLBACK TO SAVEPOINT ${savepoint}`);
          await client.query(`RELEASE SAVEPOINT ${savepoint}`);
          throw error;
        }
      }
    };

    const suffix = randomUUID();
    const organisationId = `it-document-org-${suffix}`;
    const workspaceId = `it-document-workspace-${suffix}`;
    const secondWorkspaceId = `it-document-workspace-two-${suffix}`;
    const activeUserId = `it-document-active-${suffix}`;
    const secondUserId = `it-document-second-${suffix}`;
    const suspendedUserId = `it-document-suspended-${suffix}`;

    const repository = new PostgresDocumentRepository(database);

    await client.query(`
      INSERT INTO organisations (id, name, status)
      VALUES ($1, $2, 'active')
    `, [organisationId, `Document Integration ${suffix}`]);

    for (const [index, id] of [
      workspaceId,
      secondWorkspaceId
    ].entries()) {
      await client.query(`
        INSERT INTO workspaces (
          organisation_id, id, name, status
        )
        VALUES ($1, $2, $3, 'active')
      `, [organisationId, id, `Document Workspace ${index} ${suffix}`]);
    }

    const users = [activeUserId, secondUserId, suspendedUserId];

    for (const [index, userId] of users.entries()) {
      await client.query(`
        INSERT INTO users (id, email, display_name, status)
        VALUES ($1, $2, $3, 'active')
      `, [
        userId,
        `document-${index}-${suffix}@example.test`,
        `Document Test User ${index}`
      ]);

      await client.query(`
        INSERT INTO organisation_memberships (
          id, organisation_id, user_id, role_key, status
        )
        VALUES ($1, $2, $3, 'org_member', 'active')
      `, [`it-document-om-${index}-${suffix}`, organisationId, userId]);
    }

    for (const [index, workspace] of [
      workspaceId,
      secondWorkspaceId
    ].entries()) {
      for (const [userIndex, userId] of users.entries()) {
        await client.query(`
          INSERT INTO workspace_memberships (
            id, organisation_id, workspace_id,
            user_id, role_key, status
          )
          VALUES ($1, $2, $3, $4, 'workspace_member', $5)
        `, [
          `it-document-wm-${index}-${userIndex}-${suffix}`,
          organisationId,
          workspace,
          userId,
          userId === suspendedUserId ? 'suspended' : 'active'
        ]);
      }
    }

    const firstHash = 'a'.repeat(64);
    const secondHash = 'b'.repeat(64);

    const document = await repository.createDocument({
      organisationId,
      workspaceId,
      actorUserId: activeUserId,
      title: 'Document Integration Agreement',
      sha256: firstHash,
      originalFilename: 'agreement.pdf',
      mediaType: 'application/pdf',
      byteSize: 4096,
      storageKey: `documents/${firstHash}/original.pdf`
    });

    assert.ok(document.id);
    assert.equal(document.versions.length, 1);
    assert.equal(document.versions[0].versionNumber, 1);
    assert.equal(document.versions[0].sha256, firstHash);

    const createdAudit = await client.query(`
      SELECT action, entity_type, entity_id, actor_user_id
      FROM audit_events
      WHERE organisation_id = $1
        AND workspace_id = $2
        AND entity_id IN ($3, $4)
    `, [organisationId, workspaceId, document.id, document.versions[0].id]);

    assert.equal(createdAudit.rowCount, 2);
    assert.ok(createdAudit.rows.some(row =>
      row.action === 'document.created' &&
      row.entity_type === 'document' &&
      row.actor_user_id === activeUserId
    ));
    assert.ok(createdAudit.rows.some(row =>
      row.action === 'document.version.created' &&
      row.entity_type === 'document_version' &&
      row.actor_user_id === activeUserId
    ));

    console.log('PASS: PostgreSQL document and first version creation with audit.');

    const updated = await repository.createVersion({
      organisationId,
      workspaceId,
      actorUserId: secondUserId,
      documentId: document.id,
      sha256: secondHash,
      originalFilename: 'agreement-revised.pdf',
      byteSize: 5120,
      storageKey: `documents/${secondHash}/original.pdf`
    });

    assert.equal(updated.versions.length, 2);
    assert.deepEqual(
      updated.versions.map(version => version.versionNumber),
      [1, 2]
    );
    assert.equal(updated.versions[0].sha256, firstHash);
    assert.equal(updated.versions[1].sha256, secondHash);

    console.log('PASS: PostgreSQL version history is preserved.');

    const retrieved = await repository.getDocument(
      organisationId, workspaceId, document.id
    );
    assert.equal(retrieved.versions.length, 2);

    const listed = await repository.listDocuments(organisationId, workspaceId);
    assert.equal(listed.length, 1);
    assert.equal(listed[0].id, document.id);

    const version = await repository.getVersion(
      organisationId, workspaceId, updated.versions[1].id
    );
    assert.equal(version.versionNumber, 2);

    const fingerprintMatch = await repository.findVersionByFingerprint(
      organisationId, workspaceId, firstHash
    );
    assert.equal(fingerprintMatch.id, document.versions[0].id);

    console.log('PASS: PostgreSQL document and fingerprint retrieval.');

    await assert.rejects(
      repository.createDocument({
        organisationId,
        workspaceId,
        actorUserId: activeUserId,
        title: 'Duplicate Fingerprint',
        sha256: firstHash,
        originalFilename: 'duplicate.pdf',
        byteSize: 100,
        storageKey: 'documents/duplicate.pdf'
      }),
      error => error.code === 'DOCUMENT_FINGERPRINT_EXISTS' &&
        error.statusCode === 409
    );

    const sameFingerprintOtherWorkspace = await repository.createDocument({
      organisationId,
      workspaceId: secondWorkspaceId,
      actorUserId: activeUserId,
      title: 'Same Content in Separate Workspace',
      sha256: firstHash,
      originalFilename: 'agreement-copy.pdf',
      byteSize: 4096,
      storageKey: `documents/${firstHash}/original.pdf`
    });

    assert.equal(sameFingerprintOtherWorkspace.versions[0].sha256, firstHash);

    console.log('PASS: Duplicate detection is workspace-scoped.');

    assert.equal(
      await repository.getDocument(
        organisationId, secondWorkspaceId, document.id
      ),
      null
    );

    assert.equal(
      await repository.getVersion(
        organisationId, secondWorkspaceId, document.versions[0].id
      ),
      null
    );

    console.log('PASS: PostgreSQL document and version reads are workspace-scoped.');

    await assert.rejects(
      repository.createDocument({
        organisationId,
        workspaceId,
        actorUserId: suspendedUserId,
        title: 'Suspended Member Document',
        sha256: 'c'.repeat(64),
        originalFilename: 'suspended.pdf',
        byteSize: 100,
        storageKey: 'documents/suspended.pdf'
      }),
      /active organisation and workspace membership/
    );

    console.log('PASS: Suspended workspace member rejected.');

    await assert.rejects(
      repository.createDocument({
        organisationId,
        workspaceId,
        actorUserId: activeUserId,
        title: 'Invalid Fingerprint',
        sha256: 'invalid',
        originalFilename: 'invalid.pdf',
        byteSize: 100,
        storageKey: 'documents/invalid.pdf'
      }),
      /SHA-256/
    );

    console.log('PASS: Invalid fingerprint rejected.');

  } finally {
    if (client) {
      await client.query('ROLLBACK');
      client.release();
    }
    await pool.end();
  }
});
