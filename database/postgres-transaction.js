'use strict';

const ISOLATION_LEVELS = new Set([
  'READ COMMITTED',
  'REPEATABLE READ',
  'SERIALIZABLE'
]);

async function withPostgresTransaction(pool, operation, options = {}) {
  if (!pool || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL connection pool is required.');
  }

  if (typeof operation !== 'function') {
    throw new TypeError('A transaction callback is required.');
  }

  const isolationLevel = options.isolationLevel || 'READ COMMITTED';

  if (!ISOLATION_LEVELS.has(isolationLevel)) {
    throw new TypeError('Unsupported PostgreSQL isolation level.');
  }

  const client = await pool.connect();
  let transactionStarted = false;
  let releaseError;

  try {
    await client.query('BEGIN ISOLATION LEVEL ' + isolationLevel);
    transactionStarted = true;

    const result = await operation(client);

    await client.query('COMMIT');
    transactionStarted = false;

    return result;
  } catch (error) {
    if (transactionStarted) {
      try {
        await client.query('ROLLBACK');
      } catch (rollbackError) {
        releaseError = rollbackError;
      }
    }

    throw error;
  } finally {
    client.release(releaseError);
  }
}

module.exports = { withPostgresTransaction };