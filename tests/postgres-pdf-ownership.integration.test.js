'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');

const {
  withPostgresTransaction
} = require('../database/postgres-transaction');

const {
  PostgresPdfOwnershipRepository
} = require('../database/postgres-pdf-ownership-repository');

const {
  OrganisationAccessRepository
} = require('../database/organisation-access-repository');

const {
  OrganisationAccessService,
  AuthorizationError
} = require('../organisation-access-service');

const { PdfOwnershipService } = require('../pdf-ownership-service');

test('PostgreSQL PDF ownership and workspace isolation integration', async () => {
  const pool = new Pool({
    host: process.env.PGHOST || 'localhost',
    port: Number(process.env.PGPORT || 5433),
    user: process.env.PGUSER || 'postgres',
    database: process.env.PGDATABASE || 'covenant_evidence_desk_dev',
    password: process.env.PGPASSWORD || undefined,
    max: 3,
    connectionTimeoutMillis: 5000
  });

  const suffix = randomUUID();
  const adminId = `it-pdf-admin-${suffix}`;
  const reviewerId = `it-pdf-reviewer-${suffix}`;
  const organisationId = `it-pdf-org-${suffix}`;
  const workspaceId = `it-pdf-workspace-${suffix}`;
  const otherWorkspaceId = `it-pdf-other-workspace-${suffix}`;
  const adminMembershipId = `it-pdf-org-admin-${suffix}`;
  const reviewerMembershipId = `it-pdf-org-reviewer-${suffix}`;
  const adminWorkspaceMembershipId = `it-pdf-ws-admin-${suffix}`;
  const reviewerWorkspaceMembershipId = `it-pdf-ws-reviewer-${suffix}`;
  const sha256 = 'd'.repeat(64);

  const database = {
    query(sql, values = []) {
      return pool.query(sql, values);
    },

    withTransaction(operation, options = {}) {
      return withPostgresTransaction(pool, operation, options);
    }
  };

  try {
    await pool.query('SELECT 1');

    await pool.query(`
      INSERT INTO users (id, email, display_name, status)
      VALUES
        ($1, $2, 'PDF Test Administrator', 'active'),
        ($3, $4, 'PDF Test Reviewer', 'active')
    `, [
      adminId,
      `pdf-admin-${suffix}@example.test`,
      reviewerId,
      `pdf-reviewer-${suffix}@example.test`
    ]);

    await pool.query(`
      INSERT INTO organisations (id, name, status)
      VALUES ($1, 'PDF Ownership Integration Test', 'active')
    `, [organisationId]);

    await pool.query(`
      INSERT INTO workspaces (
        organisation_id, id, name, status
      )
      VALUES
        ($1, $2, 'PDF Test Workspace', 'active'),
        ($1, $3, 'PDF Other Workspace', 'active')
    `, [organisationId, workspaceId, otherWorkspaceId]);

    await pool.query(`
      INSERT INTO organisation_memberships (
        id, organisation_id, user_id, role_key, status
      )
      VALUES
        ($1, $2, $3, 'organisation_admin', 'active'),
        ($4, $2, $5, 'organisation_member', 'active')
    `, [
      adminMembershipId,
      organisationId,
      adminId,
      reviewerMembershipId,
      reviewerId
    ]);

    await pool.query(`
      INSERT INTO workspace_memberships (
        id, organisation_id, workspace_id, user_id, role_key, status
      )
      VALUES
        ($1, $2, $3, $4, 'workspace_admin', 'active'),
        ($5, $2, $3, $6, 'workspace_reviewer', 'active')
    `, [
      adminWorkspaceMembershipId,
      organisationId,
      workspaceId,
      adminId,
      reviewerWorkspaceMembershipId,
      reviewerId
    ]);

    await pool.query(`
      INSERT INTO pdf_content_objects (
        sha256,
        original_filename,
        filenames_json,
        media_type,
        byte_size,
        storage_key,
        imported_at
      )
      VALUES ($1, $2, $3, 'application/pdf', $4, $5, $6)
    `, [
      sha256,
      'integration-agreement.pdf',
      JSON.stringify(['integration-agreement.pdf']),
      4096,
      `documents/${sha256}/original.pdf`,
      '2026-12-03T10:00:00.000Z'
    ]);

    const ownershipRepository =
      new PostgresPdfOwnershipRepository(database);

    const accessRepository = new OrganisationAccessRepository({
      driver: 'postgres',
      database: pool
    });

    const accessService = new OrganisationAccessService(
      accessRepository,
      {
        organisationPermissions: {
          organisation_admin: ['organisation:read'],
          organisation_member: ['organisation:read']
        },
        workspacePermissions: {
          workspace_admin: ['pdf:read', 'pdf:assign'],
          workspace_reviewer: ['pdf:read']
        }
      }
    );

    const service = new PdfOwnershipService({
      repository: ownershipRepository,
      accessService,
      clock: () => new Date('2026-12-03T12:00:00.000Z')
    });

    const assigned = await service.assign({
      userId: adminId,
      organisationId,
      workspaceId,
      sha256
    });

    assert.equal(assigned.documentId, sha256);
    assert.equal(assigned.organisationId, organisationId);
    assert.equal(assigned.workspaceId, workspaceId);
    assert.equal(assigned.assignedByUserId, adminId);
    console.log('PASS: PostgreSQL PDF assignment.');

    const duplicate = await service.assign({
      userId: adminId,
      organisationId,
      workspaceId,
      sha256
    });

    assert.equal(duplicate.assignedByUserId, assigned.assignedByUserId);
    assert.equal(duplicate.assignedAt.getTime(), assigned.assignedAt.getTime());
    console.log('PASS: PostgreSQL duplicate assignment is idempotent.');

    const reviewerDocument = await service.get({
      userId: reviewerId,
      organisationId,
      workspaceId,
      sha256
    });

    assert.equal(reviewerDocument.documentId, sha256);
    assert.equal(reviewerDocument.name, 'integration-agreement.pdf');
    console.log('PASS: Authorized workspace reviewer can retrieve assigned PDF.');

    await assert.rejects(
      service.assign({
        userId: reviewerId,
        organisationId,
        workspaceId,
        sha256
      }),
      AuthorizationError
    );

    console.log('PASS: Workspace reviewer cannot assign PDFs.');

    await assert.rejects(
      service.remove({
        userId: reviewerId,
        organisationId,
        workspaceId,
        sha256
      }),
      AuthorizationError
    );

    console.log('PASS: Workspace reviewer cannot remove PDF ownership.');

    assert.equal(
      await ownershipRepository.get(
        organisationId,
        otherWorkspaceId,
        sha256
      ),
      null
    );

    assert.deepEqual(
      await ownershipRepository.list(
        organisationId,
        otherWorkspaceId
      ),
      []
    );

    console.log('PASS: PDF ownership is isolated between workspaces.');

    assert.equal(
      await ownershipRepository.hasOwnership(
        organisationId,
        workspaceId,
        sha256
      ),
      true
    );

    console.log('PASS: PostgreSQL PDF ownership integration checks completed.');
  } finally {
    await pool.query(`
      DELETE FROM pdf_document_ownerships
      WHERE organisation_id = $1
    `, [organisationId]).catch(() => {});

    await pool.query(`
      DELETE FROM pdf_content_objects
      WHERE sha256 = $1
    `, [sha256]).catch(() => {});

    await pool.query(`
      DELETE FROM workspace_memberships
      WHERE organisation_id = $1
    `, [organisationId]).catch(() => {});

    await pool.query(`
      DELETE FROM organisation_memberships
      WHERE organisation_id = $1
    `, [organisationId]).catch(() => {});

    await pool.query(`
      DELETE FROM workspaces
      WHERE organisation_id = $1
    `, [organisationId]).catch(() => {});

    await pool.query(`
      DELETE FROM organisations
      WHERE id = $1
    `, [organisationId]).catch(() => {});

    await pool.query(`
      DELETE FROM users
      WHERE id = ANY($1::text[])
    `, [[adminId, reviewerId]]).catch(() => {});

    await pool.end();
  }
});