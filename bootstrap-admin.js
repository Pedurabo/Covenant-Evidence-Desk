'use strict';


const { randomUUID } = require('node:crypto');
const { stdin, stdout } = require('node:process');

const { createPasswordCredential } =
  require('./identity-auth-service');
const { openDatabase } =
  require('./database/sqlite-database');
const { createPostgresDatabase } =
  require('./database/postgres-database');
const { verifyPostgresMigrations } =
  require('./database/postgres-migration-verifier');
const { withTransaction } =
  require('./database/sqlite-transaction');

function required(value, label, maxLength = 200) {
  const result = String(value || '').trim();

  if (!result || result.length > maxLength) {
    throw new Error(`${label} is required and must not exceed ${maxLength} characters.`);
  }

  return result;
}

function validateEmail(value) {
  const email = required(value, 'Administrator email', 320).toLowerCase();

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Enter a valid administrator email address.');
  }

  return email;
}

function readHidden(label) {
  return new Promise((resolve, reject) => {
    if (!stdin.isTTY || typeof stdin.setRawMode !== 'function') {
      reject(new Error('A real interactive terminal is required for hidden password entry.'));
      return;
    }

    let value = '';

    stdout.write(label);
    stdin.setEncoding('utf8');
    stdin.setRawMode(true);
    stdin.resume();

    function finish(error) {
      stdin.removeListener('data', onData);
      stdin.setRawMode(false);
      stdout.write('\n');

      if (error) reject(error);
      else resolve(value);
    }

    function onData(chunk) {
      for (const character of chunk) {
        if (character === '\u0003' || character === '\u0004') {
          finish(new Error('Password entry cancelled.'));
          return;
        }

        if (character === '\r' || character === '\n') {
          finish();
          return;
        }

        if (character === '\u007f' || character === '\b') {
          value = value.slice(0, -1);
          continue;
        }

        if (character >= ' ') value += character;
      }
    }

    stdin.on('data', onData);
  });
}

function promptForSetup() {
  return {
    organisationName: required(process.env.CED_BOOTSTRAP_ORGANISATION, 'Organisation name'),
    workspaceName: required(process.env.CED_BOOTSTRAP_WORKSPACE, 'Workspace name'),
    displayName: required(process.env.CED_BOOTSTRAP_DISPLAY_NAME, 'Administrator display name'),
    email: validateEmail(process.env.CED_BOOTSTRAP_EMAIL)
  };
}

async function createInitialAdministrator(database, driver, input) {
  const organisationId = randomUUID();
  const workspaceId = randomUUID();
  const userId = randomUUID();

  const organisationMembershipId = randomUUID();
  const workspaceMembershipId = randomUUID();

  const credential = await createPasswordCredential(input.password);

  const insertSql = {
    organisation: `
      INSERT INTO organisations (id, name, status)
      VALUES (?, ?, 'active')
    `,
    user: `
      INSERT INTO users (id, email, display_name, status)
      VALUES (?, ?, ?, 'active')
    `,
    workspace: `
      INSERT INTO workspaces (id, organisation_id, name, status)
      VALUES (?, ?, ?, 'active')
    `,
    organisationMembership: `
      INSERT INTO organisation_memberships
        (id, organisation_id, user_id, role_key, status)
      VALUES (?, ?, ?, 'organisation_admin', 'active')
    `,
    workspaceMembership: `
      INSERT INTO workspace_memberships
        (id, organisation_id, workspace_id, user_id, role_key, status)
      VALUES (?, ?, ?, ?, 'workspace_admin', 'active')
    `,
    credential: `
      INSERT INTO user_credentials (
        user_id,
        password_algorithm,
        password_salt,
        password_hash,
        scrypt_cost,
        scrypt_block_size,
        scrypt_parallelism,
        scrypt_key_length
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `
  };

  if (driver === 'sqlite') {
    withTransaction(database, () => {
      const existing = database.prepare(`
        SELECT
          (SELECT COUNT(*) FROM users) AS users,
          (SELECT COUNT(*) FROM organisations) AS organisations
      `).get();

      if (Number(existing.users) !== 0 ||
          Number(existing.organisations) !== 0) {
        throw new Error(
          'Bootstrap refused: users or organisations already exist. ' +
          'This operation is only for an empty installation.'
        );
      }

      database.prepare(insertSql.organisation).run(
        organisationId, input.organisationName
      );

      database.prepare(insertSql.user).run(
        userId, input.email, input.displayName
      );

      database.prepare(insertSql.workspace).run(
        workspaceId, organisationId, input.workspaceName
      );

      database.prepare(insertSql.organisationMembership).run(
        organisationMembershipId, organisationId, userId
      );

      database.prepare(insertSql.workspaceMembership).run(
        workspaceMembershipId, organisationId, workspaceId, userId
      );

      database.prepare(insertSql.credential).run(
        userId,
        credential.password_algorithm,
        credential.password_salt,
        credential.password_hash,
        credential.scrypt_cost,
        credential.scrypt_block_size,
        credential.scrypt_parallelism,
        credential.scrypt_key_length
      );
    });
  } else {
    await database.withTransaction(async client => {
      await client.query(
        'SELECT pg_advisory_xact_lock($1)',
        ['73190420261204']
      );

      const result = await client.query(`
        SELECT
          (SELECT COUNT(*) FROM users) AS users,
          (SELECT COUNT(*) FROM organisations) AS organisations
      `);

      const existing = result.rows[0];

      if (Number(existing.users) !== 0 ||
          Number(existing.organisations) !== 0) {
        throw new Error(
          'Bootstrap refused: users or organisations already exist. ' +
          'This operation is only for an empty installation.'
        );
      }

      const insert = async (sql, values) => {
        const pgSql = sql.replace(/\?/g, () => {
          insert.parameterIndex = (insert.parameterIndex || 0) + 1;
          return `$${insert.parameterIndex}`;
        });

        insert.parameterIndex = 0;
        await client.query(pgSql, values);
      };

      await insert(insertSql.organisation, [
        organisationId, input.organisationName
      ]);

      await insert(insertSql.user, [
        userId, input.email, input.displayName
      ]);

      await insert(insertSql.workspace, [
        workspaceId, organisationId, input.workspaceName
      ]);

      await insert(insertSql.organisationMembership, [
        organisationMembershipId, organisationId, userId
      ]);

      await insert(insertSql.workspaceMembership, [
        workspaceMembershipId, organisationId, workspaceId, userId
      ]);

      await insert(insertSql.credential, [
        userId,
        credential.password_algorithm,
        credential.password_salt,
        credential.password_hash,
        credential.scrypt_cost,
        credential.scrypt_block_size,
        credential.scrypt_parallelism,
        credential.scrypt_key_length
      ]);
    });
  }

  return { organisationId, workspaceId, userId };
}

async function main() {
  const driver = (process.env.CED_DATABASE_DRIVER || 'sqlite').toLowerCase();

  if (driver !== 'sqlite' && driver !== 'postgres') {
    throw new Error('CED_DATABASE_DRIVER must be sqlite or postgres.');
  }

  const input = promptForSetup();
  const password = process.env.CED_BOOTSTRAP_PASSWORD || '';

  if (Buffer.byteLength(password, 'utf8') < 12 ||
      Buffer.byteLength(password, 'utf8') > 1024) {
    throw new Error('Password must be at least 12 characters and no more than 1024 UTF-8 bytes.');
  }

  input.password = password;

  let database;

  try {
    if (driver === 'sqlite') {
      database = openDatabase();
    } else {
      database = createPostgresDatabase();
      await verifyPostgresMigrations(database);
    }

    const created = await createInitialAdministrator(
      database,
      driver,
      input
    );

    stdout.write('\nInitial administrator setup completed.\n');
    stdout.write(`Database driver: ${driver}\n`);
    stdout.write(`Administrator: ${input.email}\n`);
    stdout.write(`Organisation ID: ${created.organisationId}\n`);
    stdout.write(`Workspace ID: ${created.workspaceId}\n`);
    stdout.write('The password was not displayed or written to a file.\n');
  } finally {
    input.password = '';
    if (database) {
      if (driver === 'sqlite') database.close();
      else await database.close();
    }
  }
}

main().catch(error => {
  console.error(`Bootstrap failed: ${error.message}`);
  process.exitCode = 1;
});

