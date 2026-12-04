'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');

const {
  OrganisationAccessRepository
} = require('../database/organisation-access-repository');

const {
  OrganisationAccessService,
  AuthorizationError
} = require('../organisation-access-service');

test('PostgreSQL organisation and workspace authorization integration', async () => {
  const pool = new Pool({
    host: process.env.PGHOST || 'localhost',
    port: Number(process.env.PGPORT || 5433),
    user: process.env.PGUSER || 'postgres',
    database: process.env.PGDATABASE || 'covenant_evidence_desk_dev',
    password: process.env.PGPASSWORD || undefined,
    max: 2,
    connectionTimeoutMillis: 5000
  });

  const suffix = randomUUID();
  const userId = `it-user-${suffix}`;
  const organisationId = `it-org-${suffix}`;
  const workspaceId = `it-workspace-${suffix}`;

  try {
    await pool.query('SELECT 1');

    await pool.query(`
      INSERT INTO users (id, email, display_name, status)
      VALUES ($1, $2, $3, 'active')
    `, [
      userId,
      `access-${suffix}@example.test`,
      'Temporary Authorization Test'
    ]);

    await pool.query(`
      INSERT INTO organisations (id, name, status)
      VALUES ($1, $2, 'active')
    `, [organisationId, 'Temporary Authorization Test']);

    await pool.query(`
      INSERT INTO workspaces (
        organisation_id, id, name, status
      )
      VALUES ($1, $2, $3, 'active')
    `, [organisationId, workspaceId, 'Temporary Workspace']);

    await pool.query(`
      INSERT INTO organisation_memberships (
        id, organisation_id, user_id, role_key, status
      )
      VALUES ($1, $2, $3, 'org_admin', 'active')
    `, [
      `it-org-member-${suffix}`,
      organisationId,
      userId
    ]);

    await pool.query(`
      INSERT INTO workspace_memberships (
        id, organisation_id, workspace_id, user_id, role_key, status
      )
      VALUES ($1, $2, $3, $4, 'workspace_reviewer', 'active')
    `, [
      `it-workspace-member-${suffix}`,
      organisationId,
      workspaceId,
      userId
    ]);

    const repository = new OrganisationAccessRepository({
      driver: 'postgres',
      database: pool
    });

    const service = new OrganisationAccessService(repository, {
      organisationPermissions: {
        org_admin: [
          'organisation:read',
          'workspace:read'
        ]
      },
      workspacePermissions: {
        workspace_reviewer: [
          'workspace:read'
        ]
      }
    });

    const organisationAccess = await service.authorizeOrganisation(
      userId,
      organisationId,
      'organisation:read'
    );

    assert.equal(organisationAccess.userId, userId);
    assert.equal(organisationAccess.organisationId, organisationId);
    console.log('PASS: PostgreSQL organisation authorization.');

    const workspaceAccess = await service.authorizeWorkspace(
      userId,
      organisationId,
      workspaceId,
      'workspace:read'
    );

    assert.equal(workspaceAccess.workspaceId, workspaceId);
    assert.equal(workspaceAccess.workspaceRole, 'workspace_reviewer');
    console.log('PASS: PostgreSQL workspace authorization.');

    await pool.query(`
      UPDATE workspace_memberships
      SET role_key = 'unconfigured_workspace_role'
      WHERE user_id = $1 AND organisation_id = $2
    `, [userId, organisationId]);

    await assert.rejects(
      service.authorizeWorkspace(
        userId,
        organisationId,
        workspaceId,
        'workspace:read'
      ),
      AuthorizationError
    );

    console.log('PASS: Organisation-level permission cannot bypass workspace-role restrictions.');

    await pool.query(`
      UPDATE workspace_memberships
      SET role_key = 'workspace_reviewer', status = 'suspended'
      WHERE user_id = $1 AND organisation_id = $2
    `, [userId, organisationId]);

    await assert.rejects(
      service.authorizeWorkspace(
        userId,
        organisationId,
        workspaceId,
        'workspace:read'
      ),
      AuthorizationError
    );

    console.log('PASS: Suspended workspace membership is denied.');

    await pool.query(`
      UPDATE workspace_memberships
      SET status = 'active'
      WHERE user_id = $1 AND organisation_id = $2
    `, [userId, organisationId]);

    await pool.query(`
      UPDATE organisation_memberships
      SET status = 'suspended'
      WHERE user_id = $1 AND organisation_id = $2
    `, [userId, organisationId]);

    await assert.rejects(
      service.authorizeWorkspace(
        userId,
        organisationId,
        workspaceId,
        'workspace:read'
      ),
      AuthorizationError
    );

    console.log('PASS: Suspended organisation membership denies workspace access.');

    await assert.rejects(
      service.authorizeOrganisation(
        userId,
        `nonexistent-${suffix}`,
        'organisation:read'
      ),
      AuthorizationError
    );

    console.log('PASS: Cross-organisation access is denied.');

    console.log('PASS: PostgreSQL authorization integration checks completed.');
  } finally {
    await pool.query(`
      DELETE FROM workspace_memberships
      WHERE user_id = $1
    `, [userId]).catch(() => {});

    await pool.query(`
      DELETE FROM organisation_memberships
      WHERE user_id = $1
    `, [userId]).catch(() => {});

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
      WHERE id = $1
    `, [userId]).catch(() => {});

    await pool.end();
  }
});
