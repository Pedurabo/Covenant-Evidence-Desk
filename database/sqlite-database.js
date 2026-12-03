'use strict';

const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { DatabaseSync } = require('node:sqlite');

function defaultDatabasePath() {
  const local = process.env.LOCALAPPDATA ||
    path.join(os.homedir(), 'AppData', 'Local');

  return path.join(
    local,
    'CovenantEvidenceDesk',
    'covenant-evidence-desk.sqlite'
  );
}

function listMigrationFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true })
    .filter(entry =>
      entry.isFile() &&
      /^\d{3,}_[a-z0-9_-]+\.sql$/i.test(entry.name)
    )
    .map(entry => entry.name)
    .sort();
}

function migrateDatabase(database, migrationsDirectory) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      migration_name TEXT PRIMARY KEY,
      checksum_sha256 TEXT NOT NULL
        CHECK (
          length(checksum_sha256) = 64 AND
          checksum_sha256 NOT GLOB '*[^0-9a-f]*'
        ),
      applied_at TEXT NOT NULL
    ) STRICT;
  `);

  const applied = database.prepare(
    'SELECT migration_name, checksum_sha256 FROM schema_migrations'
  ).all();

  const appliedByName = new Map(
    applied.map(row => [row.migration_name, row.checksum_sha256])
  );

  const files = listMigrationFiles(migrationsDirectory);

  for (const filename of files) {
    const fullPath = path.join(migrationsDirectory, filename);
    const sql = fs.readFileSync(fullPath, 'utf8').replace(/^\uFEFF/, '');
    const checksum = createHash('sha256').update(sql, 'utf8').digest('hex');
    const previousChecksum = appliedByName.get(filename);

    if (previousChecksum) {
      if (previousChecksum !== checksum) {
        throw new Error(
          `Applied migration has changed: ${filename}. ` +
          'Create a new migration instead of editing an applied migration.'
        );
      }
      continue;
    }

    database.exec('BEGIN IMMEDIATE');

    try {
      database.exec(sql);

      database.prepare(`
        INSERT INTO schema_migrations
          (migration_name, checksum_sha256, applied_at)
        VALUES (?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      `).run(filename, checksum);

      database.exec('COMMIT');
    } catch (error) {
      try {
        database.exec('ROLLBACK');
      } catch {
        // Preserve the original migration error.
      }
      throw new Error(
        `Database migration failed: ${filename}: ${error.message}`,
        { cause: error }
      );
    }
  }

  return database.prepare(`
    SELECT migration_name, checksum_sha256, applied_at
    FROM schema_migrations
    ORDER BY migration_name
  `).all();
}

function openDatabase(options = {}) {
  const requestedFilename = options.filename || defaultDatabasePath();
  const filename = requestedFilename === ':memory:'
    ? ':memory:'
    : path.resolve(requestedFilename);

  const migrationsDirectory = path.resolve(
    options.migrationsDirectory ||
    path.join(__dirname, 'migrations')
  );

  if (filename !== ':memory:') {
    fs.mkdirSync(path.dirname(filename), { recursive: true });
  }

  const database = new DatabaseSync(filename);

  try {
    database.exec('PRAGMA foreign_keys = ON');
    database.exec('PRAGMA busy_timeout = 5000');
    database.exec('PRAGMA synchronous = FULL');

    if (filename !== ':memory:') {
      database.exec('PRAGMA journal_mode = WAL');
    }

    migrateDatabase(database, migrationsDirectory);

    return database;
  } catch (error) {
    database.close();
    throw error;
  }
}

function getAppliedMigrations(database) {
  return database.prepare(`
    SELECT migration_name, checksum_sha256, applied_at
    FROM schema_migrations
    ORDER BY migration_name
  `).all();
}

module.exports = {
  defaultDatabasePath,
  getAppliedMigrations,
  migrateDatabase,
  openDatabase
};
