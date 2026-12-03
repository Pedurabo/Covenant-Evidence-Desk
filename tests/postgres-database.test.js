'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const {
  withPostgresTransaction
} = require('../database/postgres-transaction');

const {
  createPostgresDatabase
} = require('../database/postgres-database');

function createFakePool(options = {}) {
  const calls = [];
  let released = false;
  let releaseError = null;
  let ended = false;

  const client = {
    async query(sql, values) {
      calls.push({ sql, values });

      if (options.failOn === sql) {
        throw new Error('Simulated PostgreSQL query failure.');
      }

      return { rows: [{ result: 'ok' }], rowCount: 1 };
    },

    release(error) {
      released = true;
      releaseError = error || null;
    }
  };

  const pool = {
    async connect() {
      calls.push({ sql: 'CONNECT' });
      return client;
    },

    async query(sql, values) {
      calls.push({ sql, values });
      return { rows: [{ result: 'pool-query' }], rowCount: 1 };
    },

    async end() {
      ended = true;
    }
  };

  return {
    pool,
    client,
    calls,
    get released() { return released; },
    get releaseError() { return releaseError; },
    get ended() { return ended; }
  };
}

test('commits successful asynchronous transactions', async () => {
  const fake = createFakePool();

  const result = await withPostgresTransaction(
    fake.pool,
    async client => {
      await client.query(
        'INSERT INTO example(value) VALUES ($1)',
        ['saved']
      );

      return 'committed';
    }
  );

  assert.equal(result, 'committed');
  assert.deepEqual(
    fake.calls.map(call => call.sql),
    [
      'CONNECT',
      'BEGIN ISOLATION LEVEL READ COMMITTED',
      'INSERT INTO example(value) VALUES ($1)',
      'COMMIT'
    ]
  );
  assert.equal(fake.released, true);
});

test('rolls back failed transactions and preserves the original error', async () => {
  const fake = createFakePool();
  const expected = new Error('Operation failed.');

  await assert.rejects(
    withPostgresTransaction(fake.pool, async () => {
      throw expected;
    }),
    error => error === expected
  );

  assert.equal(
    fake.calls.some(call => call.sql === 'ROLLBACK'),
    true
  );
  assert.equal(fake.released, true);
});

test('releases a connection when BEGIN fails', async () => {
  const fake = createFakePool({
    failOn: 'BEGIN ISOLATION LEVEL READ COMMITTED'
  });

  await assert.rejects(
    withPostgresTransaction(fake.pool, async () => 'unused'),
    /Simulated PostgreSQL query failure/
  );

  assert.equal(fake.released, true);
  assert.equal(
    fake.calls.some(call => call.sql === 'ROLLBACK'),
    false
  );
});

test('destroys a connection when rollback fails', async () => {
  const calls = [];
  const originalError = new Error('Original operation failure.');
  const rollbackError = new Error('Rollback failure.');

  const client = {
    async query(sql) {
      calls.push(sql);

      if (sql === 'ROLLBACK') {
        throw rollbackError;
      }
    },

    release(error) {
      calls.push(error);
    }
  };

  const pool = {
    async connect() {
      return client;
    }
  };

  await assert.rejects(
    withPostgresTransaction(pool, async () => {
      throw originalError;
    }),
    error => error === originalError
  );

  assert.equal(calls.includes(rollbackError), true);
});

test('supports explicitly selected isolation levels', async () => {
  const fake = createFakePool();

  await withPostgresTransaction(
    fake.pool,
    async () => true,
    { isolationLevel: 'SERIALIZABLE' }
  );

  assert.equal(
    fake.calls[1].sql,
    'BEGIN ISOLATION LEVEL SERIALIZABLE'
  );
});

test('rejects unsupported isolation levels without connecting', async () => {
  const fake = createFakePool();

  await assert.rejects(
    withPostgresTransaction(
      fake.pool,
      async () => true,
      { isolationLevel: 'INVALID' }
    ),
    /Unsupported PostgreSQL isolation level/
  );

  assert.equal(fake.calls.length, 0);
});

test('database adapter executes parameterised pool queries', async () => {
  const fake = createFakePool();
  const database = createPostgresDatabase({ pool: fake.pool });

  const result = await database.query(
    'SELECT $1 AS value',
    ['test']
  );

  assert.equal(result.rows[0].result, 'pool-query');
  assert.deepEqual(fake.calls[0].values, ['test']);

  await database.close();
});

test('database adapter closes its pool once and rejects later queries', async () => {
  const fake = createFakePool();
  const database = createPostgresDatabase({ pool: fake.pool });

  await database.close();
  await database.close();

  assert.equal(fake.ended, true);
  assert.throws(
    () => database.query('SELECT 1'),
    /pool is closed/
  );
});

test('requires connection configuration when no pool is injected', () => {
  const previousCedUrl = process.env.CED_DATABASE_URL;
  const previousDatabaseUrl = process.env.DATABASE_URL;

  delete process.env.CED_DATABASE_URL;
  delete process.env.DATABASE_URL;

  try {
    assert.throws(
      () => createPostgresDatabase({
        connectionString: ''
      }),
      /PostgreSQL connection configuration is required/
    );
  } finally {
    if (previousCedUrl === undefined) {
      delete process.env.CED_DATABASE_URL;
    } else {
      process.env.CED_DATABASE_URL = previousCedUrl;
    }

    if (previousDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = previousDatabaseUrl;
    }
  }
});