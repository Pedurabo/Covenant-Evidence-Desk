'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { openDatabase } = require('../database/sqlite-database');
const { SqliteWorkflowRepository } =
  require('../database/sqlite-workflow-repository');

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
    INSERT INTO organisations (id, name) VALUES ('org-1', 'Test Organisation')
  `).run();

  database.prepare(`
    INSERT INTO workspaces (organisation_id, id, name)
    VALUES ('org-1', 'workspace-1', 'Workspace One'),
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

  database.prepare(`
    INSERT INTO agreements
      (id, organisation_id, workspace_id, title, status)
    VALUES ('agreement-1', 'org-1', 'workspace-1', 'Test Agreement', 'active'),
           ('agreement-2', 'org-1', 'workspace-2', 'Other Agreement', 'active')
  `).run();

  return {
    database,
    repository: new SqliteWorkflowRepository(database),
    close() {
      database.close();
    }
  };
}

test('creates an obligation with assignment and an atomic audit event', () => {
  const context = setup();

  try {
    const obligation = context.repository.createObligation({
      organisationId: 'org-1',
      workspaceId: 'workspace-1',
      actorUserId: 'user-1',
      agreementId: 'agreement-1',
      reference: 'OBL-001',
      title: 'Submit quarterly report',
      description: 'Provide the required quarterly report.',
      dueDate: '2027-03-31',
      assignedToUserId: 'user-2',
      status: 'active'
    });

    assert.equal(obligation.reference, 'OBL-001');
    assert.equal(obligation.assignedToUserId, 'user-2');
    assert.equal(obligation.status, 'active');

    const audit = context.database.prepare(`
      SELECT action, entity_type, entity_id, actor_user_id
      FROM audit_events WHERE entity_id = ?
    `).get(obligation.id);

    assert.equal(audit.action, 'obligation.created');
    assert.equal(audit.entity_type, 'obligation');
    assert.equal(audit.actor_user_id, 'user-1');
  } finally {
    context.close();
  }
});

test('rejects an inactive assignee without persisting the obligation or audit', () => {
  const context = setup();

  try {
    assert.throws(() => context.repository.createObligation({
      organisationId: 'org-1',
      workspaceId: 'workspace-1',
      actorUserId: 'user-1',
      agreementId: 'agreement-1',
      reference: 'OBL-002',
      title: 'Inactive assignee test',
      assignedToUserId: 'user-3'
    }), /active organisation and workspace membership/);

    assert.equal(context.database.prepare(`
      SELECT COUNT(*) AS count FROM obligations WHERE reference = 'OBL-002'
    `).get().count, 0);

    assert.equal(context.database.prepare(`
      SELECT COUNT(*) AS count FROM audit_events
      WHERE action = 'obligation.created'
    `).get().count, 0);
  } finally {
    context.close();
  }
});

test('updates obligation fields and records an audit event', () => {
  const context = setup();

  try {
    const created = context.repository.createObligation({
      organisationId: 'org-1',
      workspaceId: 'workspace-1',
      actorUserId: 'user-1',
      agreementId: 'agreement-1',
      reference: 'OBL-003',
      title: 'Initial title'
    });

    const updated = context.repository.updateObligation({
      organisationId: 'org-1',
      workspaceId: 'workspace-1',
      actorUserId: 'user-1',
      id: created.id,
      title: 'Updated title',
      status: 'under_review',
      dueDate: '2027-04-30'
    });

    assert.equal(updated.title, 'Updated title');
    assert.equal(updated.status, 'under_review');
    assert.equal(updated.dueDate, '2027-04-30');

    assert.equal(context.database.prepare(`
      SELECT COUNT(*) AS count FROM audit_events
      WHERE action = 'obligation.updated' AND entity_id = ?
    `).get(created.id).count, 1);
  } finally {
    context.close();
  }
});

test('rejects impossible calendar dates', () => {
  const context = setup();

  try {
    assert.throws(() => context.repository.createObligation({
      organisationId: 'org-1',
      workspaceId: 'workspace-1',
      actorUserId: 'user-1',
      agreementId: 'agreement-1',
      reference: 'OBL-004',
      title: 'Invalid date',
      dueDate: '2027-02-30'
    }), /real calendar date/);
  } finally {
    context.close();
  }
});

test('submits evidence and records the submitting user', () => {
  const context = setup();

  try {
    const obligation = context.repository.createObligation({
      organisationId: 'org-1',
      workspaceId: 'workspace-1',
      actorUserId: 'user-1',
      agreementId: 'agreement-1',
      reference: 'OBL-005',
      title: 'Evidence obligation',
      status: 'active'
    });

    const evidence = context.repository.createEvidence({
      organisationId: 'org-1',
      workspaceId: 'workspace-1',
      actorUserId: 'user-1',
      obligationId: obligation.id,
      evidenceType: 'document',
      description: 'Supporting evidence submitted for review.'
    });

    assert.equal(evidence.status, 'submitted');
    assert.equal(evidence.submittedBy, 'user-1');
    assert.equal(evidence.obligationId, obligation.id);

    assert.equal(context.database.prepare(`
      SELECT COUNT(*) AS count FROM audit_events
      WHERE action = 'evidence.submitted' AND entity_id = ?
    `).get(evidence.id).count, 1);
  } finally {
    context.close();
  }
});

test('reviewing evidence records reviewer and note without fulfilling obligation', () => {
  const context = setup();

  try {
    const obligation = context.repository.createObligation({
      organisationId: 'org-1',
      workspaceId: 'workspace-1',
      actorUserId: 'user-1',
      agreementId: 'agreement-1',
      reference: 'OBL-006',
      title: 'Review separation test',
      status: 'active'
    });

    const evidence = context.repository.createEvidence({
      organisationId: 'org-1',
      workspaceId: 'workspace-1',
      actorUserId: 'user-1',
      obligationId: obligation.id,
      description: 'Evidence for independent review.'
    });

    assert.throws(
      () => context.repository.reviewEvidence({
        organisationId: 'org-1',
        workspaceId: 'workspace-1',
        reviewerUserId: 'user-1',
        id: evidence.id,
        status: 'verified'
      }),
      error => error.statusCode === 403
    );
    assert.equal(
      context.repository.getEvidence('org-1', 'workspace-1', evidence.id).status,
      'submitted'
    );
    assert.equal(context.database.prepare(`
      SELECT COUNT(*) AS count FROM audit_events
      WHERE action = 'evidence.reviewed' AND entity_id = ?
    `).get(evidence.id).count, 0);

    const reviewed = context.repository.reviewEvidence({      organisationId: 'org-1',
      workspaceId: 'workspace-1',
      reviewerUserId: 'user-2',
      id: evidence.id,
      status: 'verified',
      reviewNote: 'Evidence checked and verified.'
    });

    assert.equal(reviewed.status, 'verified');
    assert.equal(reviewed.reviewedByUserId, 'user-2');
    assert.equal(reviewed.reviewNote, 'Evidence checked and verified.');

    const unchangedObligation = context.repository.getObligation(
      'org-1', 'workspace-1', obligation.id
    );

    assert.equal(unchangedObligation.status, 'active');

    assert.equal(context.database.prepare(`
      SELECT COUNT(*) AS count FROM audit_events
      WHERE action = 'evidence.reviewed' AND entity_id = ?
    `).get(evidence.id).count, 1);
  } finally {
    context.close();
  }
});

test('workspace scoping prevents retrieval of another workspace obligation', () => {
  const context = setup();

  try {
    const obligation = context.repository.createObligation({
      organisationId: 'org-1',
      workspaceId: 'workspace-1',
      actorUserId: 'user-1',
      agreementId: 'agreement-1',
      reference: 'OBL-007',
      title: 'Workspace isolation test'
    });

    assert.equal(
      context.repository.getObligation('org-1', 'workspace-2', obligation.id),
      null
    );
  } finally {
    context.close();
  }
});

test('rejects evidence review by an inactive user', () => {
  const context = setup();

  try {
    const obligation = context.repository.createObligation({
      organisationId: 'org-1',
      workspaceId: 'workspace-1',
      actorUserId: 'user-1',
      agreementId: 'agreement-1',
      reference: 'OBL-008',
      title: 'Inactive reviewer test'
    });

    const evidence = context.repository.createEvidence({
      organisationId: 'org-1',
      workspaceId: 'workspace-1',
      actorUserId: 'user-1',
      obligationId: obligation.id,
      description: 'Evidence for inactive reviewer test.'
    });

    assert.throws(() => context.repository.reviewEvidence({
      organisationId: 'org-1',
      workspaceId: 'workspace-1',
      reviewerUserId: 'user-3',
      id: evidence.id,
      status: 'verified'
    }), /active organisation and workspace membership/);

    assert.equal(
      context.repository.getEvidence('org-1', 'workspace-1', evidence.id).status,
      'submitted'
    );
  } finally {
    context.close();
  }
});
