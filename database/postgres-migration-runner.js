'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Pool } = require('pg');

const LOCK_ID = '73190420261203';

function checksum(content) {
  return crypto.createHash('sha256').update(content).digest('hex');
}

function getMigrationFiles(directory) {
  return fs.readdirSync(directory)
    .filter(name => /^\d{3}_[a-z0-9_]+\.sql$/i.test(name))
    .sort()
    .map(name => ({
      name,
      filename: path.join(directory, name)
    }));
}

async function runPostgresMigrations(options = {}) {
  const directory = options.directory ||
    path.join(__dirname, 'postgres-migrations');

  const pool = options.pool || new Pool({
    connectionString:
      process.env.CED_DATABASE_URL || process.env.DATABASE_URL,
    host: process.env.PGHOST || 'localhost',
    port: Number(process.env.PGPORT || 5433),
    user: process.env.PGUSER || 'postgres',
    database: process.env.PGDATABASE || 'covenant_evidence_desk_dev',
    password: process.env.PGPASSWORD || undefined,
    max: 1
  });

  const ownsPool = !options.pool;
  let client;
  let locked = false;

  try {
    const files = getMigrationFiles(directory);

    if (files.length === 0) {
      throw new Error('No PostgreSQL migration files were found.');
    }

    client = await pool.connect();

    await client.query(
      `SELECT pg_advisory_lock(${LOCK_ID}::bigint)`
    );
    locked = true;

    await client.query(`
      CREATE TABLE IF NOT EXISTS schema_migrations (
        migration_name TEXT PRIMARY KEY,
        checksum_sha256 TEXT NOT NULL
          CHECK (
            length(checksum_sha256) = 64
            AND checksum_sha256 !~ '[^0-9a-f]'
          ),
        applied_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
      )
    `);

    const result = await client.query(
      'SELECT migration_name, checksum_sha256 FROM schema_migrations'
    );

    const applied = new Map(
      result.rows.map(row => [
        row.migration_name,
        row.checksum_sha256
      ])
    );

    const availableNames = new Set(files.map(file => file.name));

    for (const name of applied.keys()) {
      if (!availableNames.has(name)) {
        throw new Error(
          `Applied migration is missing from disk: ${name}`
        );
      }
    }

    const completed = [];

    for (const file of files) {
      const sql = fs.readFileSync(file.filename, 'utf8');
      const hash = checksum(sql);
      const previousHash = applied.get(file.name);

      if (previousHash) {
        if (previousHash !== hash) {
          throw new Error(
            `Checksum mismatch for applied migration: ${file.name}`
          );
        }

        completed.push({
          name: file.name,
          status: 'already applied'
        });

        continue;
      }

      await client.query('BEGIN');

      try {
        await client.query(sql);

        await client.query(
          `INSERT INTO schema_migrations
            (migration_name, checksum_sha256)
           VALUES ($1, $2)`,
          [file.name, hash]
        );

        await client.query('COMMIT');

        completed.push({
          name: file.name,
          status: 'applied'
        });
      } catch (error) {
        try {
          await client.query('ROLLBACK');
        } catch (rollbackError) {
          error.rollbackError = rollbackError;
        }

        throw new Error(
          `Migration failed: ${file.name}: ${error.message}`,
          { cause: error }
        );
      }
    }

    return completed;
  } finally {
    if (client) {
      if (locked) {
        try {
          await client.query(
            `SELECT pg_advisory_unlock(${LOCK_ID}::bigint)`
          );
        } catch {
          // Releasing the session also releases its advisory locks.
        }
      }

      client.release();
    }

    if (ownsPool) {
      await pool.end();
    }
  }
}

module.exports = {
  runPostgresMigrations,
  getMigrationFiles,
  checksum
};

if (require.main === module) {
  runPostgresMigrations()
    .then(results => {
      for (const result of results) {
        console.log(`${result.status}: ${result.name}`);
      }

      console.log('PostgreSQL migrations completed.');
    })
    .catch(error => {
      console.error('PostgreSQL migration failure:', error.message);
      process.exitCode = 1;
    });
}
