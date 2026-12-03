'use strict';

const fs = require('node:fs');
const path = require('node:path');

const {
  getMigrationFiles,
  checksum
} = require('./postgres-migration-runner');

async function verifyPostgresMigrations(database, options = {}) {
  if (!database || typeof database.query !== 'function') {
    throw new TypeError(
      'A PostgreSQL database instance is required.'
    );
  }

  const directory = options.directory ||
    path.join(__dirname, 'postgres-migrations');

  const files = getMigrationFiles(directory);

  if (files.length === 0) {
    throw new Error(
      'No PostgreSQL migration files were found.'
    );
  }

  const result = await database.query(
    'SELECT migration_name, checksum_sha256 FROM schema_migrations'
  );

  const applied = new Map(
    result.rows.map(row => [
      row.migration_name,
      row.checksum_sha256
    ])
  );

  const expectedNames = new Set(
    files.map(file => file.name)
  );

  for (const name of applied.keys()) {
    if (!expectedNames.has(name)) {
      throw new Error(
        `Applied PostgreSQL migration is missing from disk: ${name}`
      );
    }
  }

  for (const file of files) {
    const appliedChecksum = applied.get(file.name);

    if (!appliedChecksum) {
      throw new Error(
        `PostgreSQL migration has not been applied: ${file.name}`
      );
    }

    const expectedChecksum = checksum(
      fs.readFileSync(file.filename, 'utf8')
    );

    if (appliedChecksum !== expectedChecksum) {
      throw new Error(
        `PostgreSQL migration checksum mismatch: ${file.name}`
      );
    }
  }

  return files.length;
}

module.exports = { verifyPostgresMigrations };