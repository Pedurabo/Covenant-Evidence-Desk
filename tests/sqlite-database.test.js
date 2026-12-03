'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const {
  openDatabase,
  getAppliedMigrations
} = require('../database/sqlite-database');

function temporaryDirectory() {
  return fs.mkdtempSync(
    path.join(os.tmpdir(), 'ced-sqlite-test-')
  );
}

test('opens SQLite and applies the initial migration', () => {
  const directory = temporaryDirectory();
  const filename = path.join(directory, 'test.sqlite');
  const database = openDatabase({ filename });

  try {
    const migrations = getAppliedMigrations(database);
    assert.equal(migrations.length, 2);
    assert.equal(
      migrations[0].migration_name,
      '001_initial_schema.sql'
    );

    const tables = database.prepare(`
      SELECT name FROM sqlite_master
      WHERE type = 'table'
      ORDER BY name
    `).all().map(row => row.name);

    for (const table of [
      'organisations',
      'users',
      'workspaces',
      'organisation_memberships',
      'workspace_memberships',
      'documents',
      'document_versions',
      'agreements',
      'obligations',
      'amendments',
      'evidence_records',
      'audit_events'
    ]) {
      assert.ok(tables.includes(table), `Missing table: ${table}`);
    }

    assert.equal(
      database.prepare('PRAGMA foreign_keys').get().foreign_keys,
      1
    );
  } finally {
    database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('reopening a database does not reapply an existing migration', () => {
  const directory = temporaryDirectory();
  const filename = path.join(directory, 'test.sqlite');

  const first = openDatabase({ filename });
  const firstMigrations = getAppliedMigrations(first);
  first.close();

  const second = openDatabase({ filename });
  const secondMigrations = getAppliedMigrations(second);

  try {
    assert.equal(secondMigrations.length, firstMigrations.length);
    assert.deepEqual(
      secondMigrations.map(row => row.migration_name),
      firstMigrations.map(row => row.migration_name)
    );
  } finally {
    second.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('enforces organisation and workspace membership boundaries', () => {
  const directory = temporaryDirectory();
  const database = openDatabase({
    filename: path.join(directory, 'test.sqlite')
  });

  try {
    database.prepare(
      'INSERT INTO organisations (id, name) VALUES (?, ?)'
    ).run('org-a', 'Organisation A');

    database.prepare(
      'INSERT INTO organisations (id, name) VALUES (?, ?)'
    ).run('org-b', 'Organisation B');

    database.prepare(
      'INSERT INTO users (id, email, display_name) VALUES (?, ?, ?)'
    ).run('user-a', 'a@example.test', 'User A');

    database.prepare(`
      INSERT INTO workspaces (id, organisation_id, name)
      VALUES (?, ?, ?)
    `).run('workspace-a', 'org-a', 'Workspace A');

    database.prepare(`
      INSERT INTO organisation_memberships
        (id, organisation_id, user_id, role_key)
      VALUES (?, ?, ?, ?)
    `).run('membership-a', 'org-a', 'user-a', 'organisation_admin');

    database.prepare(`
      INSERT INTO workspace_memberships
        (id, organisation_id, workspace_id, user_id, role_key)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      'workspace-membership-a',
      'org-a',
      'workspace-a',
      'user-a',
      'workspace_admin'
    );

    assert.throws(() => {
      database.prepare(`
        INSERT INTO workspace_memberships
          (id, organisation_id, workspace_id, user_id, role_key)
        VALUES (?, ?, ?, ?, ?)
      `).run(
        'invalid-membership',
        'org-b',
        'workspace-a',
        'user-a',
        'workspace_admin'
      );
    }, /FOREIGN KEY constraint failed/);
  } finally {
    database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});

test('audit events cannot be updated or deleted', () => {
  const directory = temporaryDirectory();
  const database = openDatabase({
    filename: path.join(directory, 'test.sqlite')
  });

  try {
    database.prepare(
      'INSERT INTO organisations (id, name) VALUES (?, ?)'
    ).run('org-a', 'Organisation A');

    database.prepare(`
      INSERT INTO audit_events
        (id, organisation_id, action, entity_type, entity_id)
      VALUES (?, ?, ?, ?, ?)
    `).run('event-a', 'org-a', 'created', 'test', 'record-a');

    assert.throws(
      () => database.prepare(
        'UPDATE audit_events SET action = ? WHERE id = ?'
      ).run('changed', 'event-a'),
      /append-only/
    );

    assert.throws(
      () => database.prepare(
        'DELETE FROM audit_events WHERE id = ?'
      ).run('event-a'),
      /append-only/
    );
  } finally {
    database.close();
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
