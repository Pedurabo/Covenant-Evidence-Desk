'use strict';

class OrganisationAccessRepository {
  constructor({ driver, database }) {
    if (!['sqlite', 'postgres'].includes(driver)) {
      throw new TypeError('Unsupported database driver.');
    }

    if (!database) {
      throw new Error('A database connection is required.');
    }

    this.driver = driver;
    this.database = database;
  }

  async listActiveWorkspaces(userId) {
    const placeholder = this.driver === 'sqlite' ? '?' : '$1';

    const sql = `
      SELECT
        o.id AS organisation_id,
        o.name AS organisation_name,
        om.role_key AS organisation_role,
        w.id AS workspace_id,
        w.name AS workspace_name,
        wm.role_key AS workspace_role
      FROM workspace_memberships wm
      INNER JOIN workspaces w
        ON w.organisation_id = wm.organisation_id
        AND w.id = wm.workspace_id
      INNER JOIN organisations o
        ON o.id = wm.organisation_id
      INNER JOIN organisation_memberships om
        ON om.organisation_id = wm.organisation_id
        AND om.user_id = wm.user_id
      INNER JOIN users u
        ON u.id = wm.user_id
      WHERE wm.user_id = ${placeholder}
        AND u.status = 'active'
        AND o.status = 'active'
        AND om.status = 'active'
        AND w.status = 'active'
        AND wm.status = 'active'
      ORDER BY ${this.driver === 'sqlite' ? 'o.name COLLATE NOCASE, w.name COLLATE NOCASE' : 'LOWER(o.name), LOWER(w.name)'}
    `;

    if (this.driver === 'sqlite') {
      return this.database.prepare(sql).all(userId);
    }

    const result = await this.database.query(sql, [userId]);
    return result.rows;
  }

  async getOrganisationMembership(userId, organisationId) {
    const sql = `
      SELECT
        o.id AS organisation_id,
        o.name AS organisation_name,
        o.status AS organisation_status,
        u.id AS user_id,
        u.status AS user_status,
        om.id AS membership_id,
        om.role_key AS organisation_role,
        om.status AS membership_status
      FROM organisation_memberships om
      INNER JOIN organisations o
        ON o.id = om.organisation_id
      INNER JOIN users u
        ON u.id = om.user_id
      WHERE om.user_id = ${this.driver === 'sqlite' ? '?' : '$1'}
        AND om.organisation_id = ${this.driver === 'sqlite' ? '?' : '$2'}
      LIMIT 1
    `;

    if (this.driver === 'sqlite') {
      return this.database.prepare(sql).get(
        userId,
        organisationId
      ) || null;
    }

    const result = await this.database.query(sql, [
      userId,
      organisationId
    ]);

    return result.rows[0] || null;
  }

  async getWorkspaceMembership(userId, organisationId, workspaceId) {
    const placeholders = this.driver === 'sqlite'
      ? ['?', '?', '?']
      : ['$1', '$2', '$3'];

    const sql = `
      SELECT
        o.id AS organisation_id,
        o.name AS organisation_name,
        o.status AS organisation_status,
        u.id AS user_id,
        u.status AS user_status,
        om.role_key AS organisation_role,
        om.status AS organisation_membership_status,
        w.id AS workspace_id,
        w.name AS workspace_name,
        w.status AS workspace_status,
        wm.id AS workspace_membership_id,
        wm.role_key AS workspace_role,
        wm.status AS workspace_membership_status
      FROM workspace_memberships wm
      INNER JOIN workspaces w
        ON w.organisation_id = wm.organisation_id
        AND w.id = wm.workspace_id
      INNER JOIN organisations o
        ON o.id = wm.organisation_id
      INNER JOIN organisation_memberships om
        ON om.organisation_id = wm.organisation_id
        AND om.user_id = wm.user_id
      INNER JOIN users u
        ON u.id = wm.user_id
      WHERE wm.user_id = ${placeholders[0]}
        AND wm.organisation_id = ${placeholders[1]}
        AND wm.workspace_id = ${placeholders[2]}
      LIMIT 1
    `;

    if (this.driver === 'sqlite') {
      return this.database.prepare(sql).get(
        userId,
        organisationId,
        workspaceId
      ) || null;
    }

    const result = await this.database.query(sql, [
      userId,
      organisationId,
      workspaceId
    ]);

    return result.rows[0] || null;
  }
}

module.exports = { OrganisationAccessRepository };