'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');

const {
  PostgresAgreementRepository
} = require('../database/postgres-agreement-repository');

test('PostgreSQL agreement repository integration', async () => {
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
        const savepoint = 'agreement_repository_operation';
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
    const organisationId = `it-agreement-org-${suffix}`;
    const workspaceId = `it-agreement-workspace-${suffix}`;

    const activeUserId = `it-agreement-active-${suffix}`;
    const secondUserId = `it-agreement-second-${suffix}`;
    const suspendedUserId = `it-agreement-suspended-${suffix}`;

    const users = [
      activeUserId,
      secondUserId,
      suspendedUserId
    ];

    const repository = new PostgresAgreementRepository(database);

    await client.query(`
      INSERT INTO organisations (id, name, status)
      VALUES ($1, $2, 'active')
    `, [organisationId, `Agreement Integration ${suffix}`]);

    await client.query(`
      INSERT INTO workspaces (
        organisation_id, id, name, status
      )
      VALUES ($1, $2, $3, 'active')
    `, [
      organisationId,
      workspaceId,
      `Agreement Workspace ${suffix}`
    ]);

    for (const [index, userId] of users.entries()) {
      await client.query(`
        INSERT INTO users (id, email, display_name, status)
        VALUES ($1, $2, $3, 'active')
      `, [
        userId,
        `agreement-${index}-${suffix}@example.test`,
        `Agreement Test User ${index}`
      ]);

      await client.query(`
        INSERT INTO organisation_memberships (
          id, organisation_id, user_id, role_key, status
        )
        VALUES ($1, $2, $3, 'org_member', 'active')
      `, [
        `it-agreement-om-${index}-${suffix}`,
        organisationId,
        userId
      ]);
    }

    for (const [index, userId] of users.entries()) {
      await client.query(`
        INSERT INTO workspace_memberships (
          id, organisation_id, workspace_id,
          user_id, role_key, status
        )
        VALUES ($1, $2, $3, $4, 'workspace_member', $5)
      `, [
        `it-agreement-wm-${index}-${suffix}`,
        organisationId,
        workspaceId,
        userId,
        userId === suspendedUserId ? 'suspended' : 'active'
      ]);
    }

    // 1. Create an agreement and verify its persisted fields.
    const agreement = await repository.createAgreement({
      organisationId,
      workspaceId,
      actorUserId: activeUserId,
      reference: `AGR-${suffix}`,
      title: 'Agreement Integration Test',
      status: 'active',
      effectiveFrom: '2027-01-01',
      effectiveTo: '2027-12-31'
    });

    assert.ok(agreement.id);
    assert.equal(agreement.organisationId, organisationId);
    assert.equal(agreement.workspaceId, workspaceId);
    assert.equal(agreement.title, 'Agreement Integration Test');
    assert.equal(agreement.status, 'active');
    assert.equal(agreement.effectiveFrom, '2027-01-01');
    assert.equal(agreement.effectiveTo, '2027-12-31');

    const createdAudit = await client.query(`
      SELECT action, entity_type, entity_id, actor_user_id
      FROM audit_events
      WHERE organisation_id = $1
        AND workspace_id = $2
        AND entity_id = $3
        AND action = 'agreement.created'
    `, [organisationId, workspaceId, agreement.id]);

    assert.equal(createdAudit.rowCount, 1);
    assert.equal(createdAudit.rows[0].entity_type, 'agreement');
    assert.equal(createdAudit.rows[0].actor_user_id, activeUserId);

    console.log('PASS: PostgreSQL agreement creation and audit event.');

    // 2. Retrieve and list within the workspace.
    const retrieved = await repository.getAgreement(
      organisationId,
      workspaceId,
      agreement.id
    );

    assert.equal(retrieved.id, agreement.id);
    assert.equal(retrieved.title, agreement.title);

    const listed = await repository.listAgreements(
      organisationId,
      workspaceId
    );

    assert.equal(listed.length, 1);
    assert.equal(listed[0].id, agreement.id);

    console.log('PASS: PostgreSQL agreement retrieval and listing.');

    // 3. Update the agreement and verify its audit event.
    const updated = await repository.updateAgreement({
      organisationId,
      workspaceId,
      actorUserId: secondUserId,
      id: agreement.id,
      title: 'Revised Agreement Integration Test',
      status: 'active',
      effectiveFrom: '2027-02-01',
      effectiveTo: '2028-01-31'
    });

    assert.equal(updated.id, agreement.id);
    assert.equal(updated.title, 'Revised Agreement Integration Test');
    assert.equal(updated.effectiveFrom, '2027-02-01');
    assert.equal(updated.effectiveTo, '2028-01-31');

    const updatedAudit = await client.query(`
      SELECT action, actor_user_id
      FROM audit_events
      WHERE organisation_id = $1
        AND workspace_id = $2
        AND entity_id = $3
        AND action = 'agreement.updated'
    `, [organisationId, workspaceId, agreement.id]);

    assert.equal(updatedAudit.rowCount, 1);
    assert.equal(updatedAudit.rows[0].actor_user_id, secondUserId);

    console.log('PASS: PostgreSQL agreement update and audit event.');

    // 4. Agreement reads must remain workspace-scoped.
    assert.equal(
      await repository.getAgreement(
        organisationId,
        `missing-workspace-${suffix}`,
        agreement.id
      ),
      null
    );

    assert.equal(
      (await repository.listAgreements(
        organisationId,
        `missing-workspace-${suffix}`
      )).length,
      0
    );

    console.log('PASS: PostgreSQL agreement workspace isolation.');

    // 5. A suspended workspace member cannot create an agreement.
    const rejectedReference = `AGR-REJECTED-${suffix}`;

    await assert.rejects(
      repository.createAgreement({
        organisationId,
        workspaceId,
        actorUserId: suspendedUserId,
        reference: rejectedReference,
        title: 'Must Not Be Created'
      }),
      /active organisation and workspace membership/
    );

    const rejectedAgreement = await client.query(`
      SELECT COUNT(*)::int AS count
      FROM agreements
      WHERE organisation_id = $1
        AND workspace_id = $2
        AND reference = $3
    `, [organisationId, workspaceId, rejectedReference]);

    assert.equal(rejectedAgreement.rows[0].count, 0);

    const rejectedAudit = await client.query(`
      SELECT COUNT(*)::int AS count
      FROM audit_events
      WHERE organisation_id = $1
        AND workspace_id = $2
        AND action = 'agreement.created'
        AND (metadata_json::jsonb)->>'title' = 'Must Not Be Created'
    `, [organisationId, workspaceId]);

    assert.equal(rejectedAudit.rows[0].count, 0);

    console.log('PASS: Suspended workspace member rejected without persistence.');

    // 6. Invalid status must not create an agreement or audit event.
    await assert.rejects(
      repository.createAgreement({
        organisationId,
        workspaceId,
        actorUserId: activeUserId,
        reference: `AGR-INVALID-${suffix}`,
        title: 'Invalid Status Agreement',
        status: 'pending'
      }),
      /Unsupported agreement status/
    );

    console.log('PASS: Invalid agreement status rejected.');

    console.log('PASS: PostgreSQL agreement repository integration completed.');
  } finally {
    if (client) {
      await client.query('ROLLBACK').catch(() => {});
      client.release();
    }
    await pool.end();
  }
});

