'use strict';

const { Pool } = require('pg');
const { withPostgresTransaction } = require('./postgres-transaction');

function createPostgresDatabase(options = {}) {
  const connectionString =
    options.connectionString ||
    (options.poolOptions && options.poolOptions.connectionString) ||
    process.env.CED_DATABASE_URL ||
    process.env.DATABASE_URL;

  let pool = options.pool;

  if (!pool) {
    if (!connectionString) {
      throw new Error(
        'PostgreSQL connection configuration is required. ' +
        'Set CED_DATABASE_URL or DATABASE_URL.'
      );
    }

    pool = new Pool({
      ...(options.poolOptions || {}),
      connectionString
    });
  }

  if (
    typeof pool.query !== 'function' ||
    typeof pool.connect !== 'function' ||
    typeof pool.end !== 'function'
  ) {
    throw new TypeError('Invalid PostgreSQL pool implementation.');
  }

  let closed = false;
  let closePromise;

  function assertOpen() {
    if (closed) {
      throw new Error('PostgreSQL database pool is closed.');
    }
  }

  return Object.freeze({
    query(sql, values = []) {
      assertOpen();
      return pool.query(sql, values);
    },

    withTransaction(operation, transactionOptions = {}) {
      assertOpen();
      return withPostgresTransaction(
        pool,
        operation,
        transactionOptions
      );
    },

    close() {
      if (!closePromise) {
        closed = true;
        closePromise = Promise.resolve().then(() => pool.end());
      }

      return closePromise;
    }
  });
}

module.exports = { createPostgresDatabase };