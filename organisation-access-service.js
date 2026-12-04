'use strict';

class AuthorizationError extends Error {
  constructor(message = 'Access denied.') {
    super(message);
    this.name = 'AuthorizationError';
    this.statusCode = 403;
  }
}

function validateIdentifier(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new TypeError(`A valid ${label} is required.`);
  }
}

function normalizePermissionMap(permissionMap) {
  if (
    !permissionMap ||
    typeof permissionMap !== 'object' ||
    Array.isArray(permissionMap)
  ) {
    throw new TypeError('An explicit role permission map is required.');
  }

  const normalized = new Map();

  for (const [role, permissions] of Object.entries(permissionMap)) {
    if (
      !role.trim() ||
      !Array.isArray(permissions) ||
      permissions.some(permission =>
        typeof permission !== 'string' || !permission.trim()
      )
    ) {
      throw new TypeError('Invalid role permission configuration.');
    }

    normalized.set(role, new Set(permissions));
  }

  return normalized;
}

class OrganisationAccessService {
  constructor(repository, options = {}) {
    if (!repository) {
      throw new TypeError(
        'An organisation access repository is required.'
      );
    }

    this.repository = repository;

    this.organisationPermissions = normalizePermissionMap(
      options.organisationPermissions || {}
    );

    this.workspacePermissions = normalizePermissionMap(
      options.workspacePermissions || {}
    );
  }

  hasPermission(role, permission, permissionMap) {
    return permissionMap.get(role)?.has(permission) === true;
  }

  assertActiveOrganisationMembership(record) {
    if (
      !record ||
      record.user_status !== 'active' ||
      record.organisation_status !== 'active' ||
      record.membership_status !== 'active'
    ) {
      throw new AuthorizationError();
    }
  }

  async listActiveWorkspaces(userId) {
    validateIdentifier(userId, 'user ID');

    if (typeof this.repository.listActiveWorkspaces !== 'function') {
      throw new TypeError(
        'The organisation access repository cannot list workspaces.'
      );
    }

    const records = await this.repository.listActiveWorkspaces(userId);

    return Object.freeze(records.map(record => Object.freeze({
      organisationId: record.organisation_id,
      organisationName: record.organisation_name,
      organisationRole: record.organisation_role,
      workspaceId: record.workspace_id,
      workspaceName: record.workspace_name,
      workspaceRole: record.workspace_role
    })));
  }
  async authorizeOrganisation(userId, organisationId, permission) {
    validateIdentifier(userId, 'user ID');
    validateIdentifier(organisationId, 'organisation ID');
    validateIdentifier(permission, 'permission');

    const record = await this.repository.getOrganisationMembership(
      userId,
      organisationId
    );

    this.assertActiveOrganisationMembership(record);

    if (!this.hasPermission(
      record.organisation_role,
      permission,
      this.organisationPermissions
    )) {
      throw new AuthorizationError();
    }

    return Object.freeze({
      userId: record.user_id,
      organisationId: record.organisation_id,
      organisationName: record.organisation_name,
      organisationRole: record.organisation_role,
      permission
    });
  }

  async authorizeWorkspace(
    userId,
    organisationId,
    workspaceId,
    permission
  ) {
    validateIdentifier(userId, 'user ID');
    validateIdentifier(organisationId, 'organisation ID');
    validateIdentifier(workspaceId, 'workspace ID');
    validateIdentifier(permission, 'permission');

    const record = await this.repository.getWorkspaceMembership(
      userId,
      organisationId,
      workspaceId
    );

    if (
      !record ||
      record.user_status !== 'active' ||
      record.organisation_status !== 'active' ||
      record.organisation_membership_status !== 'active' ||
      record.workspace_status !== 'active' ||
      record.workspace_membership_status !== 'active'
    ) {
      throw new AuthorizationError();
    }

    // Workspace access requires an explicit grant to the workspace role.
    // Organisation-level permissions do not override workspace boundaries.
    if (!this.hasPermission(
      record.workspace_role,
      permission,
      this.workspacePermissions
    )) {
      throw new AuthorizationError();
    }

    return Object.freeze({
      userId: record.user_id,
      organisationId: record.organisation_id,
      organisationName: record.organisation_name,
      organisationRole: record.organisation_role,
      workspaceId: record.workspace_id,
      workspaceName: record.workspace_name,
      workspaceRole: record.workspace_role,
      permission
    });
  }
}

module.exports = {
  OrganisationAccessService,
  AuthorizationError
};
