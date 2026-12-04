'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { openDatabase } = require('../database/sqlite-database');
const { SqliteAgreementRepository } =
  require('../database/sqlite-agreement-repository');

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
    repository: new SqliteAgreementRepository(database),
    close() {
      database.close();
    }
  };
}

test('creates, retrieves and lists an agreement with an audit event', () => {
  const context = setup();

  try {
    const agreement = context.repository.createAgreement({
      organisationId: 'org-1',
      workspaceId: 'workspace-1',
      actorUserId: 'user-1',
      reference: 'AGR-001',
      title: 'Service Agreement',
      status: 'active',
      effectiveFrom: '2027-01-01',
      effectiveTo: '2027-12-31'
    });

    assert.ok(agreement.id);
    assert.equal(agreement.reference, 'AGR-001');
    assert.equal(agreement.title, 'Service Agreement');
    assert.equal(agreement.status, 'active');
    assert.equal(agreement.effectiveFrom, '2027-01-01');
    assert.equal(agreement.effectiveTo, '2027-12-31');

    const retrieved = context.repository.getAgreement(
      'org-1',
      'workspace-1',
      agreement.id
    );

    assert.equal(retrieved.id, agreement.id);
    assert.equal(retrieved.title, 'Service Agreement');

    const listed = context.repository.listAgreements(
      'org-1',
      'workspace-1'
    );

    assert.equal(listed.length, 1);
    assert.equal(listed[0].id, agreement.id);

    const audit = context.database.prepare(`
      SELECT action, entity_type, entity_id, actor_user_id
      FROM audit_events
      WHERE entity_id = ?
    `).get(agreement.id);

    assert.equal(audit.action, 'agreement.created');
    assert.equal(audit.entity_type, 'agreement');
    assert.equal(audit.actor_user_id, 'user-1');
  } finally {
    context.close();
  }
});

test('updates an agreement and records the update audit event', () => {
  const context = setup();

  try {
    const agreement = context.repository.createAgreement({
      organisationId: 'org-1',
      workspaceId: 'workspace-1',
      actorUserId: 'user-1',
      reference: 'AGR-002',
      title: 'Original Agreement'
    });

    const updated = context.repository.updateAgreement({
      organisationId: 'org-1',
      workspaceId: 'workspace-1',
      actorUserId: 'user-1',
      id: agreement.id,
      title: 'Revised Agreement',
      status: 'active',
      effectiveFrom: '2027-02-01',
      effectiveTo: '2028-01-31'
    });

    assert.equal(updated.id, agreement.id);
    assert.equal(updated.title, 'Revised Agreement');
    assert.equal(updated.status, 'active');
    assert.equal(updated.effectiveFrom, '2027-02-01');
    assert.equal(updated.effectiveTo, '2028-01-31');

    const audit = context.database.prepare(`
      SELECT COUNT(*) AS count
      FROM audit_events
      WHERE entity_id = ?
        AND action = 'agreement.updated'
    `).get(agreement.id);

    assert.equal(audit.count, 1);
  } finally {
    context.close();
  }
});

test('agreement retrieval and listing remain workspace-scoped', () => {
  const context = setup();

  try {
    const agreement = context.repository.createAgreement({
      organisationId: 'org-1',
      workspaceId: 'workspace-1',
      actorUserId: 'user-1',
      reference: 'AGR-003',
      title: 'Workspace One Agreement'
    });

    assert.equal(
      context.repository.getAgreement(
        'org-1',
        'workspace-2',
        agreement.id
      ),
      null
    );

    assert.equal(
      context.repository.listAgreements('org-1', 'workspace-2').length,
      0
    );
  } finally {
    context.close();
  }
});

test('rejects a suspended user without creating an agreement or audit event', () => {
  const context = setup();

  try {
    assert.throws(() => context.repository.createAgreement({
      organisationId: 'org-1',
      workspaceId: 'workspace-1',
      actorUserId: 'user-3',
      reference: 'AGR-004',
      title: 'Must Not Be Created'
    }));

    assert.equal(context.database.prepare(`
      SELECT COUNT(*) AS count
      FROM agreements
      WHERE reference = 'AGR-004'
    `).get().count, 0);

    assert.equal(context.database.prepare(`
      SELECT COUNT(*) AS count
      FROM audit_events
      WHERE action = 'agreement.created'
    `).get().count, 0);
  } finally {
    context.close();
  }
});

test('rejects invalid agreement status without persisting an agreement', () => {
  const context = setup();

  try {
    assert.throws(() => context.repository.createAgreement({
      organisationId: 'org-1',
      workspaceId: 'workspace-1',
      actorUserId: 'user-1',
      reference: 'AGR-005',
      title: 'Invalid Status Agreement',
      status: 'pending'
    }));

    assert.equal(context.database.prepare(`
      SELECT COUNT(*) AS count
      FROM agreements
      WHERE reference = 'AGR-005'
    `).get().count, 0);

    assert.equal(context.database.prepare(`
      SELECT COUNT(*) AS count
      FROM audit_events
      WHERE action = 'agreement.created'
    `).get().count, 0);
  } finally {
    context.close();
  }
});
