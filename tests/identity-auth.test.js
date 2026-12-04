'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { openDatabase } = require('../database/sqlite-database');
const { IdentityAuthRepository } =
  require('../database/identity-auth-repository');
const {
  IdentityAuthService,
  createPasswordCredential,
  verifyPassword,
  hashSessionToken
} = require('../identity-auth-service');

const PASSWORD = 'CovenantDesk-Test-Password-2026';

function setup() {
  const database = openDatabase({ filename: ':memory:' });

  database.prepare(`
    INSERT INTO users (id, email, display_name)
    VALUES (?, ?, ?)
  `).run('test-user-1', 'test@example.test', 'Test User');

  const repository = new IdentityAuthRepository({
    driver: 'sqlite',
    database
  });

  let currentTime = new Date('2026-12-03T10:00:00.000Z');

  const service = new IdentityAuthService(repository, {
    clock: () => new Date(currentTime),
    sessionTtlMs: 60 * 60 * 1000
  });

  return {
    database,
    repository,
    service,
    setTime(value) {
      currentTime = new Date(value);
    },
    close() {
      database.close();
    }
  };
}

test('password credentials use salted scrypt hashes', async () => {
  const first = await createPasswordCredential(PASSWORD);
  const second = await createPasswordCredential(PASSWORD);

  assert.equal(first.password_algorithm, 'scrypt');
  assert.notEqual(first.password_salt, second.password_salt);
  assert.notEqual(first.password_hash, second.password_hash);

  assert.equal(await verifyPassword(PASSWORD, first), true);
  assert.equal(await verifyPassword('Wrong-password-2026', first), false);
});

test('password policy rejects short passwords', async () => {
  await assert.rejects(
    createPasswordCredential('short'),
    /at least 12 characters/
  );
});

test('authentication creates a session without storing its raw token', async () => {
  const context = setup();

  try {
    await context.service.setPassword('test-user-1', PASSWORD);

    const session = await context.service.authenticate(
      'TEST@example.test',
      PASSWORD
    );

    assert.ok(session);
    assert.match(session.token, /^[A-Za-z0-9_-]{40,60}$/);

    const stored = context.database.prepare(`
      SELECT token_hash
      FROM user_sessions
      LIMIT 1
    `).get();

    assert.ok(stored);
    assert.equal(stored.token_hash, hashSessionToken(session.token));
    assert.notEqual(stored.token_hash, session.token);

    const user = await context.service.validateSession(session.token);

    assert.equal(user.id, 'test-user-1');
    assert.equal(user.email, 'test@example.test');
  } finally {
    context.close();
  }
});

test('invalid passwords and inactive accounts cannot authenticate', async () => {
  const context = setup();

  try {
    await context.service.setPassword('test-user-1', PASSWORD);

    assert.equal(
      await context.service.authenticate('test@example.test', 'Incorrect-password'),
      null
    );

    context.database.prepare(`
      UPDATE users SET status = 'suspended' WHERE id = ?
    `).run('test-user-1');

    assert.equal(
      await context.service.authenticate('test@example.test', PASSWORD),
      null
    );
  } finally {
    context.close();
  }
});

test('sessions expire and cannot be validated after expiry', async () => {
  const context = setup();

  try {
    await context.service.setPassword('test-user-1', PASSWORD);

    const session = await context.service.createSession('test-user-1');

    assert.ok(await context.service.validateSession(session.token));

    context.setTime('2026-12-03T11:00:01.000Z');

    assert.equal(
      await context.service.validateSession(session.token),
      null
    );
  } finally {
    context.close();
  }
});

test('revoked sessions cannot be reused', async () => {
  const context = setup();

  try {
    await context.service.setPassword('test-user-1', PASSWORD);

    const session = await context.service.createSession('test-user-1');

    assert.equal(await context.service.revokeSession(session.token), true);
    assert.equal(await context.service.revokeSession(session.token), false);
    assert.equal(await context.service.validateSession(session.token), null);
  } finally {
    context.close();
  }
});

test('changing a password revokes existing sessions', async () => {
  const context = setup();

  try {
    await context.service.setPassword('test-user-1', PASSWORD);

    const session = await context.service.createSession('test-user-1');

    await context.service.setPassword(
      'test-user-1',
      'CovenantDesk-New-Password-2026'
    );

    assert.equal(await context.service.validateSession(session.token), null);

    assert.equal(
      await context.service.authenticate('test@example.test', PASSWORD),
      null
    );

    assert.ok(
      await context.service.authenticate(
        'test@example.test',
        'CovenantDesk-New-Password-2026'
      )
    );
  } finally {
    context.close();
  }
});

test('password change rolls back when session revocation fails', async () => {
  const context = setup();

  try {
    await context.service.setPassword('test-user-1', PASSWORD);

    const session = await context.service.createSession('test-user-1');

    context.database.exec(`
      CREATE TRIGGER reject_session_revocation
      BEFORE UPDATE OF revoked_at ON user_sessions
      WHEN NEW.revoked_at IS NOT NULL
      BEGIN
        SELECT RAISE(ABORT, 'simulated session revocation failure');
      END;
    `);

    await assert.rejects(
      context.service.setPassword(
        'test-user-1',
        'CovenantDesk-New-Password-2026'
      ),
      /simulated session revocation failure/
    );

    assert.ok(
      await context.service.authenticate('test@example.test', PASSWORD),
      'The previous password should remain valid after rollback.'
    );

    assert.equal(
      await context.service.authenticate(
        'test@example.test',
        'CovenantDesk-New-Password-2026'
      ),
      null,
      'The replacement password must not persist after rollback.'
    );

    assert.ok(
      await context.service.validateSession(session.token),
      'The existing session should remain valid after rollback.'
    );
  } finally {
    context.close();
  }
});
