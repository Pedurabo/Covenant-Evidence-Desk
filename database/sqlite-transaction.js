'use strict';

const states = new WeakMap();

function withTransaction(database, operation, options = {}) {
  if (!database || typeof database.exec !== 'function') {
    throw new TypeError('A synchronous SQLite database is required.');
  }

  if (typeof operation !== 'function') {
    throw new TypeError('A transaction callback is required.');
  }

  const mode = options.mode || 'IMMEDIATE';

  if (!['DEFERRED', 'IMMEDIATE', 'EXCLUSIVE'].includes(mode)) {
    throw new TypeError('Unsupported SQLite transaction mode.');
  }

  let state = states.get(database);

  if (!state) {
    state = { depth: 0, sequence: 0 };
    states.set(database, state);
  }

  const outermost = state.depth === 0;
  const savepoint = 'ced_sp_' + (++state.sequence);

  if (outermost) {
    database.exec('BEGIN ' + mode);
  } else {
    database.exec('SAVEPOINT ' + savepoint);
  }

  state.depth += 1;

  try {
    const result = operation(database);

    if (result && typeof result.then === 'function') {
      throw new TypeError(
        'SQLite transaction callbacks must be synchronous.'
      );
    }

    if (outermost) {
      database.exec('COMMIT');
    } else {
      database.exec('RELEASE SAVEPOINT ' + savepoint);
    }

    return result;
  } catch (error) {
    try {
      if (outermost) {
        database.exec('ROLLBACK');
      } else {
        database.exec('ROLLBACK TO SAVEPOINT ' + savepoint);
        database.exec('RELEASE SAVEPOINT ' + savepoint);
      }
    } catch {
      // Preserve the original operation or commit error.
    }

    throw error;
  } finally {
    state.depth -= 1;

    if (state.depth === 0) {
      states.delete(database);
    }
  }
}

module.exports = { withTransaction };
