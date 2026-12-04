'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { Pool } = require('pg');

const {
  PostgresWorkflowRepository
} = require('../database/postgres-workflow-repository');

test('PostgreSQL obligation and evidence workflow integration', async () => {
  const pool = new Pool({
    host: process.env.PGHOST || 'localhost',
    port: Number(process.env.PGPORT || 5433),
    user: process.env.PGUSER || 'postgres',
    database: process.env.PGDATABASE || 'covenant_evidence_desk_dev',
    password: process.env.PGPASSWORD || undefined,
    max: 3,
    connectionTimeoutMillis: 5000
  });

  const client = await pool.connect();
  await client.query('BEGIN');

  const database = {
    query(sql, values = []) {
      return client.query(sql, values);
    },
    async withTransaction(operation) {
      const savepoint = 'workflow_repository_operation';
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

  const organisationId = `it-workflow-org-${suffix}`;
  const workspaceId = `it-workflow-workspace-${suffix}`;
  const agreementId = `it-workflow-agreement-${suffix}`;

  const submitterId = `it-workflow-submitter-${suffix}`;
  const reviewerId = `it-workflow-reviewer-${suffix}`;
  const assigneeId = `it-workflow-assignee-${suffix}`;
  const inactiveId = `it-workflow-inactive-${suffix}`;

  const userIds = [
    submitterId,
    reviewerId,
    assigneeId,
    inactiveId
  ];

  const repository = new PostgresWorkflowRepository(database);

  try {
    await client.query('SELECT 1');

    await client.query(`
      INSERT INTO organisations (id, name, status)
      VALUES ($1, $2, 'active')
    `, [organisationId, `Workflow Integration ${suffix}`]);

    await client.query(`
      INSERT INTO workspaces (
        organisation_id, id, name, status
      )
      VALUES ($1, $2, $3, 'active')
    `, [
      organisationId,
      workspaceId,
      `Workflow Workspace ${suffix}`
    ]);

    for (const [index, userId] of userIds.entries()) {
      await client.query(`
        INSERT INTO users (id, email, display_name, status)
        VALUES ($1, $2, $3, 'active')
      `, [
        userId,
        `workflow-${index}-${suffix}@example.test`,
        `Workflow Test User ${index}`
      ]);

      await client.query(`
        INSERT INTO organisation_memberships (
          id, organisation_id, user_id, role_key, status
        )
        VALUES ($1, $2, $3, 'org_member', 'active')
      `, [
        `it-org-membership-${index}-${suffix}`,
        organisationId,
        userId
      ]);
    }

    for (const [index, userId] of [
      submitterId,
      reviewerId,
      assigneeId
    ].entries()) {
      await client.query(`
        INSERT INTO workspace_memberships (
          id, organisation_id, workspace_id,
          user_id, role_key, status
        )
        VALUES ($1, $2, $3, $4, 'workspace_member', 'active')
      `, [
        `it-workspace-membership-${index}-${suffix}`,
        organisationId,
        workspaceId,
        userId
      ]);
    }

    await client.query(`
      INSERT INTO agreements (
        id, organisation_id, workspace_id, reference,
        title, status
      )
      VALUES ($1, $2, $3, $4, $5, 'active')
    `, [
      agreementId,
      organisationId,
      workspaceId,
      `AGR-${suffix}`,
      'Workflow Integration Agreement'
    ]);

    // 1. Create an assigned obligation and verify its audit event.
    const obligation = await repository.createObligation({
      organisationId,
      workspaceId,
      agreementId,
      reference: `OBL-${suffix}`,
      title: 'Submit the required compliance evidence',
      description: 'Integration test obligation',
      status: 'active',
      assignedToUserId: assigneeId,
      actorUserId: submitterId
    });

    assert.ok(obligation.id);
    assert.equal(obligation.status, 'active');

    const createdAudit = await client.query(`
      SELECT action, entity_type, entity_id
      FROM audit_events
      WHERE organisation_id = $1
        AND workspace_id = $2
        AND entity_id = $3
        AND action = 'obligation.created'
    `, [organisationId, workspaceId, obligation.id]);

    assert.equal(createdAudit.rowCount, 1);
    assert.equal(createdAudit.rows[0].entity_type, 'obligation');

    console.log('PASS: PostgreSQL obligation creation and audit event.');

    // 2. An organisation member without active workspace membership
    // cannot be assigned the obligation.
    const rejectedReference = `OBL-REJECTED-${suffix}`;

    const auditCountBeforeRejectedAssignment = await client.query(`
      SELECT COUNT(*)::int AS count
      FROM audit_events
      WHERE organisation_id = $1 AND workspace_id = $2
    `, [organisationId, workspaceId]);

    await assert.rejects(
      repository.createObligation({
        organisationId,
        workspaceId,
        agreementId,
        reference: rejectedReference,
        title: 'This assignment must be rejected',
        assignedToUserId: inactiveId,
        actorUserId: submitterId
      })
    );

    const rejectedObligation = await client.query(`
      SELECT id
      FROM obligations
      WHERE organisation_id = $1
        AND workspace_id = $2
        AND reference = $3
    `, [organisationId, workspaceId, rejectedReference]);

    assert.equal(rejectedObligation.rowCount, 0);

    const auditCountAfterRejectedAssignment = await client.query(`
      SELECT COUNT(*)::int AS count
      FROM audit_events
      WHERE organisation_id = $1 AND workspace_id = $2
    `, [organisationId, workspaceId]);

    assert.equal(
      auditCountAfterRejectedAssignment.rows[0].count,
      auditCountBeforeRejectedAssignment.rows[0].count
    );

    console.log('PASS: Inactive workspace assignee is rejected without persistence.');

    // 3. Update the obligation and verify its new state.
    const updatedObligation = await repository.updateObligation({
      organisationId,
      workspaceId,
      id: obligation.id,
      actorUserId: submitterId,
      title: 'Submit the updated compliance evidence',
      description: 'Updated integration test description',
      status: 'active',
      assignedToUserId: assigneeId
    });

    assert.equal(
      updatedObligation.title,
      'Submit the updated compliance evidence'
    );

    const updatedAudit = await client.query(`
      SELECT id
      FROM audit_events
      WHERE organisation_id = $1
        AND workspace_id = $2
        AND entity_id = $3
        AND action = 'obligation.updated'
    `, [organisationId, workspaceId, obligation.id]);

    assert.equal(updatedAudit.rowCount, 1);

    console.log('PASS: PostgreSQL obligation update and audit event.');

    // 4. Invalid calendar dates must be rejected.
    await assert.rejects(
      repository.updateObligation({
        organisationId,
        workspaceId,
        id: obligation.id,
        actorUserId: submitterId,
        dueDate: '2026-02-30'
      })
    );

    console.log('PASS: Invalid obligation date is rejected.');

    // 5. Submit evidence against the obligation.
    const evidence = await repository.createEvidence({
      organisationId,
      workspaceId,
      obligationId: obligation.id,
      evidenceType: 'document',
      description: 'Integration test evidence submission',
      actorUserId: submitterId
    });

    assert.ok(evidence.id);
    assert.equal(evidence.status, 'submitted');

    const submittedAudit = await client.query(`
      SELECT id
      FROM audit_events
      WHERE organisation_id = $1
        AND workspace_id = $2
        AND entity_id = $3
        AND action = 'evidence.submitted'
    `, [organisationId, workspaceId, evidence.id]);

    assert.equal(submittedAudit.rowCount, 1);

    console.log('PASS: PostgreSQL evidence submission and audit event.');

    // 6. Review evidence using a different workspace member.
    await assert.rejects(
      repository.reviewEvidence({
        organisationId,
        workspaceId,
        id: evidence.id,
        reviewerUserId: submitterId,
        status: 'verified',
        reviewNote: 'Self-review must be rejected'
      }),
      error => error.statusCode === 403
    );

    const unchangedEvidence = await repository.getEvidence(
      organisationId, workspaceId, evidence.id
    );
    assert.equal(unchangedEvidence.status, 'submitted');

    const selfReviewAudit = await client.query(`
      SELECT id FROM audit_events
      WHERE organisation_id = $1
        AND workspace_id = $2
        AND entity_id = $3
        AND action = 'evidence.reviewed'
    `, [organisationId, workspaceId, evidence.id]);

    assert.equal(selfReviewAudit.rowCount, 0);
    console.log('PASS: Evidence submitters cannot review their own submissions.');

    const reviewedEvidence = await repository.reviewEvidence({      organisationId,
      workspaceId,
      id: evidence.id,
      reviewerUserId: reviewerId,
      status: 'verified',
      reviewNote: 'Integration test verification'
    });

    assert.equal(reviewedEvidence.status, 'verified');
    assert.equal(reviewedEvidence.reviewedByUserId, reviewerId);
    assert.ok(reviewedEvidence.reviewedAt);

    const reviewedAudit = await client.query(`
      SELECT id
      FROM audit_events
      WHERE organisation_id = $1
        AND workspace_id = $2
        AND entity_id = $3
        AND action = 'evidence.reviewed'
    `, [organisationId, workspaceId, evidence.id]);

    assert.equal(reviewedAudit.rowCount, 1);

    console.log('PASS: PostgreSQL evidence review and audit event.');

    // 7. Verification must not automatically fulfil the obligation.
    const persistedObligation = await repository.getObligation(
      organisationId,
      workspaceId,
      obligation.id
    );

    assert.equal(persistedObligation.status, 'active');

    console.log('PASS: Evidence verification does not fulfil the obligation.');

    // 8. Reads must remain scoped to the requested workspace.
    const wrongWorkspaceObligation = await repository.getObligation(
      organisationId,
      `nonexistent-workspace-${suffix}`,
      obligation.id
    );

    assert.equal(wrongWorkspaceObligation, null);

    const wrongWorkspaceEvidence = await repository.getEvidence(
      organisationId,
      `nonexistent-workspace-${suffix}`,
      evidence.id
    );

    assert.equal(wrongWorkspaceEvidence, null);

    console.log('PASS: Obligation and evidence retrieval is workspace-scoped.');

    // 9. A suspended workspace member cannot review evidence.
    await client.query(`
      UPDATE workspace_memberships
      SET status = 'suspended'
      WHERE organisation_id = $1
        AND workspace_id = $2
        AND user_id = $3
    `, [organisationId, workspaceId, reviewerId]);

    await assert.rejects(
      repository.reviewEvidence({
        organisationId,
        workspaceId,
        id: evidence.id,
        reviewerUserId: reviewerId,
        status: 'verified',
        reviewNote: 'This review must be rejected'
      })
    );

    console.log('PASS: Suspended reviewer membership is rejected.');

    console.log('PASS: PostgreSQL workflow integration checks completed.');
  } finally {
    // Roll back fixtures, workflow records and append-only audit events together.
    await client.query('ROLLBACK').catch(() => {});
    client.release();
    await pool.end();
  }
});
