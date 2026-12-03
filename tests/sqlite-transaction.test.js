'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { DatabaseSync } = require('node:sqlite');
const { withTransaction } = require('../database/sqlite-transaction');

function setup() {
  const database = new DatabaseSync(':memory:');

  database.exec(`
    CREATE TABLE transaction_checks (
      id INTEGER PRIMARY KEY,
      value TEXT NOT NULL
    ) STRICT;
  `);

  return database;
}

test('commits successful transactions', () => {
  const database = setup();

  try {
    const result = withTransaction(database, db => {
      db.prepare(
        'INSERT INTO transaction_checks(value) VALUES (?)'
      ).run('committed');

      return 'success';
    });

    assert.equal(result, 'success');
    assert.equal(
      database.prepare('SELECT COUNT(*) AS count FROM transaction_checks')
        .get().count,
      1
    );
  } finally {
    database.close();
  }
});

test('rolls back all changes when a transaction fails', () => {
  const database = setup();

  try {
    assert.throws(() => {
      withTransaction(database, db => {
        db.prepare(
          'INSERT INTO transaction_checks(value) VALUES (?)'
        ).run('temporary');

        throw new Error('deliberate failure');
      });
    }, /deliberate failure/);

    assert.equal(
      database.prepare('SELECT COUNT(*) AS count FROM transaction_checks')
        .get().count,
      0
    );
  } finally {
    database.close();
  }
});

test('nested transaction failure rolls back to its savepoint', () => {
  const database = setup();

  try {
    withTransaction(database, db => {
      db.prepare(
        'INSERT INTO transaction_checks(value) VALUES (?)'
      ).run('outer');

      assert.throws(() => {
        withTransaction(db, nested => {
          nested.prepare(
            'INSERT INTO transaction_checks(value) VALUES (?)'
          ).run('nested');

          throw new Error('nested failure');
        });
      }, /nested failure/);

      db.prepare(
        'INSERT INTO transaction_checks(value) VALUES (?)'
      ).run('outer-after-nested');
    });

    const rows = database.prepare(
      'SELECT value FROM transaction_checks ORDER BY id'
    ).all();

    assert.deepEqual(
      rows.map(row => row.value),
      ['outer', 'outer-after-nested']
    );
  } finally {
    database.close();
  }
});

test('rejects asynchronous callbacks and rolls back', () => {
  const database = setup();

  try {
    assert.throws(() => {
      withTransaction(database, async db => {
        db.prepare(
          'INSERT INTO transaction_checks(value) VALUES (?)'
        ).run('not-committed');
      });
    }, /must be synchronous/);

    assert.equal(
      database.prepare('SELECT COUNT(*) AS count FROM transaction_checks')
        .get().count,
      0
    );
  } finally {
    database.close();
  }
});

test('rejects unsupported transaction modes', () => {
  const database = setup();

  try {
    assert.throws(
      () => withTransaction(database, () => {}, { mode: 'INVALID' }),
      /Unsupported SQLite transaction mode/
    );
  } finally {
    database.close();
  }
});
