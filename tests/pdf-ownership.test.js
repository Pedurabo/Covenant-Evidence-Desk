'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { openDatabase } = require('../database/sqlite-database');
const { SqlitePdfOwnershipRepository } =
  require('../database/sqlite-pdf-ownership-repository');
const { OrganisationAccessRepository } =
  require('../database/organisation-access-repository');
const {
  OrganisationAccessService,
  AuthorizationError
} = require('../organisation-access-service');
const { PdfOwnershipService } = require('../pdf-ownership-service');

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

function setup() {
  const database = openDatabase({ filename: ':memory:' });

  database.prepare(`
    INSERT INTO organisations (id, name, status)
    VALUES (?, ?, ?), (?, ?, ?)
  `).run(
    'org-1', 'Organisation One', 'active',
    'org-2', 'Organisation Two', 'active'
  );

  database.prepare(`
    INSERT INTO users (id, email, display_name, status)
    VALUES (?, ?, ?, ?), (?, ?, ?, ?)
  `).run(
    'user-1', 'admin@example.test', 'Workspace Admin', 'active',
    'user-2', 'reviewer@example.test', 'Workspace Reviewer', 'active'
  );

  database.prepare(`
    INSERT INTO workspaces (organisation_id, id, name, status)
    VALUES (?, ?, ?, ?), (?, ?, ?, ?), (?, ?, ?, ?)
  `).run(
    'org-1', 'workspace-1', 'Workspace One', 'active',
    'org-1', 'workspace-2', 'Workspace Two', 'active',
    'org-2', 'workspace-3', 'Workspace Three', 'active'
  );

  const insertOrganisationMembership = database.prepare(`
    INSERT INTO organisation_memberships (
      id, organisation_id, user_id, role_key, status
    )
    VALUES (?, ?, ?, ?, ?)
  `);

  insertOrganisationMembership.run(
    'membership-1', 'org-1', 'user-1', 'organisation_admin', 'active'
  );
  insertOrganisationMembership.run(
    'membership-2', 'org-1', 'user-2', 'organisation_member', 'active'
  );
  insertOrganisationMembership.run(
    'membership-3', 'org-2', 'user-1', 'organisation_admin', 'active'
  );

  const insertWorkspaceMembership = database.prepare(`
    INSERT INTO workspace_memberships (
      id, organisation_id, workspace_id, user_id, role_key, status
    )
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  insertWorkspaceMembership.run(
    'workspace-membership-1',
    'org-1',
    'workspace-1',
    'user-1',
    'workspace_admin',
    'active'
  );

  insertWorkspaceMembership.run(
    'workspace-membership-2',
    'org-1',
    'workspace-2',
    'user-2',
    'workspace_reviewer',
    'active'
  );

  insertWorkspaceMembership.run(
    'workspace-membership-3',
    'org-2',
    'workspace-3',
    'user-1',
    'workspace_admin',
    'active'
  );

  const insertPdf = database.prepare(`
    INSERT INTO pdf_content_objects (
      sha256,
      original_filename,
      filenames_json,
      media_type,
      byte_size,
      storage_key,
      imported_at
    )
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `);

  insertPdf.run(
    HASH_A,
    'agreement-a.pdf',
    JSON.stringify(['agreement-a.pdf']),
    'application/pdf',
    1024,
    `documents/${HASH_A}/original.pdf`,
    '2026-12-03T10:00:00.000Z'
  );

  insertPdf.run(
    HASH_B,
    'agreement-b.pdf',
    JSON.stringify(['agreement-b.pdf']),
    'application/pdf',
    2048,
    `documents/${HASH_B}/original.pdf`,
    '2026-12-03T11:00:00.000Z'
  );

  const repository = new SqlitePdfOwnershipRepository(database);

  const accessRepository = new OrganisationAccessRepository({
    driver: 'sqlite',
    database
  });

  const accessService = new OrganisationAccessService(accessRepository, {
    organisationPermissions: {
      organisation_admin: ['organisation:read']
    },
    workspacePermissions: {
      workspace_admin: ['pdf:read', 'pdf:assign'],
      workspace_reviewer: ['pdf:read']
    }
  });

  const service = new PdfOwnershipService({
    repository,
    accessService,
    clock: () => new Date('2026-12-03T12:00:00.000Z')
  });

  return {
    database,
    repository,
    accessService,
    service,
    close() {
      database.close();
    }
  };
}

test('assignment returns document metadata and workspace ownership', () => {
  const context = setup();

  try {
    const assigned = context.repository.assign(
      'org-1',
      'workspace-1',
      HASH_A,
      'user-1',
      '2026-12-03T12:00:00.000Z'
    );

    assert.equal(assigned.documentId, HASH_A);
    assert.equal(assigned.name, 'agreement-a.pdf');
    assert.equal(assigned.organisationId, 'org-1');
    assert.equal(assigned.workspaceId, 'workspace-1');
    assert.equal(assigned.assignedByUserId, 'user-1');
    assert.equal(assigned.sizeBytes, 1024);
  } finally {
    context.close();
  }
});

test('duplicate assignment is idempotent and preserves original assignment details', () => {
  const context = setup();

  try {
    const first = context.repository.assign(
      'org-1',
      'workspace-1',
      HASH_A,
      'user-1',
      '2026-12-03T12:00:00.000Z'
    );

    const second = context.repository.assign(
      'org-1',
      'workspace-1',
      HASH_A,
      'user-2',
      '2026-12-04T12:00:00.000Z'
    );

    assert.equal(second.assignedByUserId, first.assignedByUserId);
    assert.equal(second.assignedAt, first.assignedAt);
    assert.equal(context.repository.list('org-1', 'workspace-1').length, 1);
  } finally {
    context.close();
  }
});

test('the same PDF can be independently assigned to another workspace', () => {
  const context = setup();

  try {
    context.repository.assign(
      'org-1',
      'workspace-1',
      HASH_A,
      'user-1',
      '2026-12-03T12:00:00.000Z'
    );

    context.repository.assign(
      'org-1',
      'workspace-2',
      HASH_A,
      'user-2',
      '2026-12-03T12:30:00.000Z'
    );

    assert.equal(
      context.repository.list('org-1', 'workspace-1').length,
      1
    );

    assert.equal(
      context.repository.list('org-1', 'workspace-2').length,
      1
    );

    assert.equal(
      context.repository.get('org-1', 'workspace-2', HASH_A)
        .assignedByUserId,
      'user-2'
    );
  } finally {
    context.close();
  }
});

test('unassigned global PDF content is not visible through workspace ownership', () => {
  const context = setup();

  try {
    assert.equal(context.repository.get('org-1', 'workspace-1', HASH_A), null);
    assert.equal(context.repository.hasOwnership(
      'org-1',
      'workspace-1',
      HASH_A
    ), false);

    assert.deepEqual(
      context.repository.list('org-1', 'workspace-1'),
      []
    );
  } finally {
    context.close();
  }
});

test('ownership lookup cannot expose another organisation document', () => {
  const context = setup();

  try {
    context.repository.assign(
      'org-1',
      'workspace-1',
      HASH_A,
      'user-1',
      '2026-12-03T12:00:00.000Z'
    );

    assert.equal(
      context.repository.get('org-2', 'workspace-3', HASH_A),
      null
    );

    assert.deepEqual(
      context.repository.list('org-2', 'workspace-3'),
      []
    );
  } finally {
    context.close();
  }
});

test('ownership assignment rejects missing content and invalid foreign keys', () => {
  const context = setup();

  try {
    assert.throws(
      () => context.repository.assign(
        'org-1',
        'workspace-1',
        'c'.repeat(64),
        'user-1',
        '2026-12-03T12:00:00.000Z'
      ),
      /PDF content does not exist/
    );

    assert.throws(
      () => context.repository.assign(
        'org-1',
        'missing-workspace',
        HASH_A,
        'user-1',
        '2026-12-03T12:00:00.000Z'
      )
    );

    assert.throws(
      () => context.repository.assign(
        'org-1',
        'workspace-1',
        HASH_A,
        'missing-user',
        '2026-12-03T12:00:00.000Z'
      )
    );
  } finally {
    context.close();
  }
});

test('ownership operations reject invalid or incomplete scope', () => {
  const context = setup();

  try {
    assert.throws(
      () => context.repository.get('', 'workspace-1', HASH_A),
      /organisation ID/
    );

    assert.throws(
      () => context.repository.get('org-1', '', HASH_A),
      /workspace ID/
    );

    assert.throws(
      () => context.repository.get('org-1', 'workspace-1', 'invalid'),
      /SHA-256/
    );

    assert.throws(
      () => context.repository.list('org-1', ''),
      /workspace ID/
    );
  } finally {
    context.close();
  }
});

test('service requires explicit workspace permission before assignment', async () => {
  const context = setup();

  try {
    const assigned = await context.service.assign({
      userId: 'user-1',
      organisationId: 'org-1',
      workspaceId: 'workspace-1',
      sha256: HASH_A
    });

    assert.equal(assigned.assignedByUserId, 'user-1');
    assert.equal(assigned.assignedAt, '2026-12-03T12:00:00.000Z');

    await assert.rejects(
      context.service.assign({
        userId: 'user-2',
        organisationId: 'org-1',
        workspaceId: 'workspace-2',
        sha256: HASH_B
      }),
      AuthorizationError
    );

    assert.equal(
      context.repository.hasOwnership('org-1', 'workspace-2', HASH_B),
      false
    );
  } finally {
    context.close();
  }
});

test('reviewer can read assigned documents but cannot remove ownership', async () => {
  const context = setup();

  try {
    context.repository.assign(
      'org-1',
      'workspace-2',
      HASH_A,
      'user-1',
      '2026-12-03T12:00:00.000Z'
    );

    const document = await context.service.get({
      userId: 'user-2',
      organisationId: 'org-1',
      workspaceId: 'workspace-2',
      sha256: HASH_A
    });

    assert.equal(document.documentId, HASH_A);

    await assert.rejects(
      context.service.remove({
        userId: 'user-2',
        organisationId: 'org-1',
        workspaceId: 'workspace-2',
        sha256: HASH_A
      }),
      AuthorizationError
    );

    assert.equal(
      context.repository.hasOwnership('org-1', 'workspace-2', HASH_A),
      true
    );
  } finally {
    context.close();
  }
});

test('service denies access when workspace membership is absent', async () => {
  const context = setup();

  try {
    await assert.rejects(
      context.service.list({
        userId: 'user-2',
        organisationId: 'org-2',
        workspaceId: 'workspace-3'
      }),
      AuthorizationError
    );
  } finally {
    context.close();
  }
});