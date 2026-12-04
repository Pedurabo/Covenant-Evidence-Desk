'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { openDatabase } = require('../database/sqlite-database');
const {
  OrganisationAccessRepository
} = require('../database/organisation-access-repository');
const {
  OrganisationAccessService,
  AuthorizationError
} = require('../organisation-access-service');

function setup(options = {}) {
  const database = openDatabase({ filename: ':memory:' });

  database.prepare(`
    INSERT INTO users (id, email, display_name, status)
    VALUES (?, ?, ?, ?)
  `).run('user-1', 'access@example.test', 'Access Test User', 'active');

  database.prepare(`
    INSERT INTO organisations (id, name, status)
    VALUES (?, ?, ?)
  `).run('org-1', 'Test Organisation', 'active');

  database.prepare(`
    INSERT INTO workspaces (
      organisation_id, id, name, status
    )
    VALUES (?, ?, ?, ?)
  `).run('org-1', 'workspace-1', 'Test Workspace', 'active');

  database.prepare(`
    INSERT INTO organisation_memberships (
      id, organisation_id, user_id, role_key, status
    )
    VALUES (?, ?, ?, ?, ?)
  `).run(
    'org-member-1',
    'org-1',
    'user-1',
    options.organisationRole || 'org_admin',
    'active'
  );

  database.prepare(`
    INSERT INTO workspace_memberships (
      id, organisation_id, workspace_id, user_id, role_key, status
    )
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    'workspace-member-1',
    'org-1',
    'workspace-1',
    'user-1',
    options.workspaceRole || 'workspace_reviewer',
    'active'
  );

  const repository = new OrganisationAccessRepository({
    driver: 'sqlite',
    database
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
      ],
      workspace_reader: [
        'workspace:read'
      ]
    },
    ...options.permissionMaps
  });

  return {
    database,
    repository,
    service,
    close() {
      database.close();
    }
  };
}

test('active organisation membership with an explicit role grant is authorized', async () => {
  const context = setup();

  try {
    const result = await context.service.authorizeOrganisation(
      'user-1',
      'org-1',
      'organisation:read'
    );

    assert.equal(result.userId, 'user-1');
    assert.equal(result.organisationId, 'org-1');
    assert.equal(result.organisationRole, 'org_admin');
    assert.equal(Object.isFrozen(result), true);
  } finally {
    context.close();
  }
});

test('organisation access rejects an unconfigured permission', async () => {
  const context = setup();

  try {
    await assert.rejects(
      context.service.authorizeOrganisation(
        'user-1',
        'org-1',
        'organisation:delete'
      ),
      AuthorizationError
    );
  } finally {
    context.close();
  }
});

test('active workspace membership with an explicit workspace role grant is authorized', async () => {
  const context = setup();

  try {
    const result = await context.service.authorizeWorkspace(
      'user-1',
      'org-1',
      'workspace-1',
      'workspace:read'
    );

    assert.equal(result.userId, 'user-1');
    assert.equal(result.organisationId, 'org-1');
    assert.equal(result.workspaceId, 'workspace-1');
    assert.equal(result.workspaceRole, 'workspace_reviewer');
    assert.equal(Object.isFrozen(result), true);
  } finally {
    context.close();
  }
});

test('organisation-level permission alone cannot grant workspace access', async () => {
  const context = setup({
    workspaceRole: 'unconfigured_workspace_role'
  });

  try {
    await assert.rejects(
      context.service.authorizeWorkspace(
        'user-1',
        'org-1',
        'workspace-1',
        'workspace:read'
      ),
      AuthorizationError
    );
  } finally {
    context.close();
  }
});

test('workspace access is denied when workspace membership is missing', async () => {
  const context = setup();

  try {
    context.database.prepare(`
      DELETE FROM workspace_memberships
      WHERE id = ?
    `).run('workspace-member-1');

    await assert.rejects(
      context.service.authorizeWorkspace(
        'user-1',
        'org-1',
        'workspace-1',
        'workspace:read'
      ),
      AuthorizationError
    );
  } finally {
    context.close();
  }
});

test('suspended organisation membership denies organisation and workspace access', async () => {
  const context = setup();

  try {
    context.database.prepare(`
      UPDATE organisation_memberships
      SET status = 'suspended'
      WHERE id = ?
    `).run('org-member-1');

    await assert.rejects(
      context.service.authorizeOrganisation(
        'user-1',
        'org-1',
        'organisation:read'
      ),
      AuthorizationError
    );

    await assert.rejects(
      context.service.authorizeWorkspace(
        'user-1',
        'org-1',
        'workspace-1',
        'workspace:read'
      ),
      AuthorizationError
    );
  } finally {
    context.close();
  }
});

test('suspended workspace membership denies workspace access', async () => {
  const context = setup();

  try {
    context.database.prepare(`
      UPDATE workspace_memberships
      SET status = 'suspended'
      WHERE id = ?
    `).run('workspace-member-1');

    await assert.rejects(
      context.service.authorizeWorkspace(
        'user-1',
        'org-1',
        'workspace-1',
        'workspace:read'
      ),
      AuthorizationError
    );
  } finally {
    context.close();
  }
});

test('archived workspace denies workspace access', async () => {
  const context = setup();

  try {
    context.database.prepare(`
      UPDATE workspaces
      SET status = 'archived'
      WHERE organisation_id = ? AND id = ?
    `).run('org-1', 'workspace-1');

    await assert.rejects(
      context.service.authorizeWorkspace(
        'user-1',
        'org-1',
        'workspace-1',
        'workspace:read'
      ),
      AuthorizationError
    );
  } finally {
    context.close();
  }
});

test('suspended organisation denies organisation and workspace access', async () => {
  const context = setup();

  try {
    context.database.prepare(`
      UPDATE organisations
      SET status = 'suspended'
      WHERE id = ?
    `).run('org-1');

    await assert.rejects(
      context.service.authorizeOrganisation(
        'user-1',
        'org-1',
        'organisation:read'
      ),
      AuthorizationError
    );

    await assert.rejects(
      context.service.authorizeWorkspace(
        'user-1',
        'org-1',
        'workspace-1',
        'workspace:read'
      ),
      AuthorizationError
    );
  } finally {
    context.close();
  }
});

test('inactive user cannot access an organisation or workspace', async () => {
  const context = setup();

  try {
    context.database.prepare(`
      UPDATE users
      SET status = 'suspended'
      WHERE id = ?
    `).run('user-1');

    await assert.rejects(
      context.service.authorizeOrganisation(
        'user-1',
        'org-1',
        'organisation:read'
      ),
      AuthorizationError
    );

    await assert.rejects(
      context.service.authorizeWorkspace(
        'user-1',
        'org-1',
        'workspace-1',
        'workspace:read'
      ),
      AuthorizationError
    );
  } finally {
    context.close();
  }
});

test('cross-organisation lookup cannot reuse another organisation membership', async () => {
  const context = setup();

  try {
    await assert.rejects(
      context.service.authorizeOrganisation(
        'user-1',
        'different-org',
        'organisation:read'
      ),
      AuthorizationError
    );

    await assert.rejects(
      context.service.authorizeWorkspace(
        'user-1',
        'different-org',
        'workspace-1',
        'workspace:read'
      ),
      AuthorizationError
    );
  } finally {
    context.close();
  }
});

test('unknown workspace role and permission are denied by default', async () => {
  const context = setup({
    workspaceRole: 'unknown_role'
  });

  try {
    await assert.rejects(
      context.service.authorizeWorkspace(
        'user-1',
        'org-1',
        'workspace-1',
        'workspace:delete'
      ),
      AuthorizationError
    );
  } finally {
    context.close();
  }
});

test('invalid identifiers are rejected before repository access', async () => {
  const context = setup();

  try {
    await assert.rejects(
      context.service.authorizeOrganisation(
        '',
        'org-1',
        'organisation:read'
      ),
      /valid user ID/
    );

    await assert.rejects(
      context.service.authorizeWorkspace(
        'user-1',
        'org-1',
        ' ',
        'workspace:read'
      ),
      /valid workspace ID/
    );
  } finally {
    context.close();
  }
});
